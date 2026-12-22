/** A spawned connector and the reading of its stdout. */

import { concatBytes, firstRawLine } from "./wire-bytes.ts";

/** A connector's stdout as bytes: raw lines on demand, and everything left at end of stream. */
class StdoutBytes {
  private buffered: Uint8Array = new Uint8Array(0);
  private readonly chunks: AsyncIterator<Uint8Array>;

  constructor(stream: ReadableStream<Uint8Array>) {
    // preventCancel, as in scripts/_lib/stdio-rpc.ts: leaving early must not tear stdout down.
    this.chunks = stream.values({ preventCancel: true })[Symbol.asyncIterator]();
  }

  private async more(): Promise<boolean> {
    const next = await this.chunks.next();
    if (next.done === true) return false;
    this.buffered = concatBytes(this.buffered, next.value);
    return true;
  }

  /** The next raw line, or undefined when stdout ended first. */
  async line(): Promise<string | undefined> {
    for (;;) {
      const got = firstRawLine(this.buffered);
      if (got !== undefined) {
        this.buffered = got.rest;
        return got.line;
      }
      if (!(await this.more())) return undefined;
    }
  }

  /** Every byte after what was read as lines, up to the end of the stream. */
  async rest(): Promise<Uint8Array> {
    let more = await this.more();
    while (more) more = await this.more(); // NOSONAR S9382: the stream is read to its end in order; each read resumes after the last
    return this.buffered;
  }
}

type Connector = {
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  out: StdoutBytes;
  write(bytes: Uint8Array): Promise<void>;
  timedOut(): boolean;
  /** Clear the timer, kill the process, and wait for it — the caller's rmSync races it otherwise. */
  end(): Promise<void>;
  /** Exit code (null when killed), stderr and whether the timeout fired, for a failure message. */
  describeExit(): Promise<string>;
};

/**
 * Spawn `bun <entry>` with a hard deadline. Every check here must FAIL on a hang rather than hang
 * the harness: a connector that refuses and never releases stdin is a real defect (the gateway's
 * spawn would never end), and only a deadline makes it reportable.
 */
export function spawnConnector(cwd: string, entry: string, timeoutMs: number): Connector {
  const proc = Bun.spawn(["bun", entry], { cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    proc.kill();
  }, timeoutMs);
  return {
    proc,
    out: new StdoutBytes(proc.stdout),
    // A write the pipe refuses (the connector already exited) ends the conversation by killing
    // the process, as scripts/_lib/mcp-driver.ts's sendFrame does; the caller reports what it saw.
    async write(bytes) {
      try {
        await proc.stdin.write(bytes);
        await proc.stdin.flush();
      } catch {
        proc.kill();
      }
    },
    timedOut: () => fired,
    async end() {
      clearTimeout(timer);
      proc.kill();
      await proc.exited;
    },
    async describeExit() {
      const code = await proc.exited;
      const stderr = (await new Response(proc.stderr).text()).trim();
      const why = fired ? `it did not finish within ${timeoutMs}ms and was killed` : `exit ${code}`;
      return stderr === "" ? why : `${why}\n${stderr}`;
    },
  };
}
