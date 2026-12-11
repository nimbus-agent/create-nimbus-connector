import { afterAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import {
  printChangelogVerdict,
  UNRELEASED_PLACEHOLDER,
} from "../../scripts/_lib/changelog-gate.ts";
import { main } from "../../scripts/check-changelog.ts";
import { tempDirs } from "../support/tmp.ts";

/**
 * The driver half of the changelog gate: that it reads the file it is given, prints the verdict's
 * lines in order, and hands back the exit code the verdict chose — the part
 * test/scripts/changelog-gate.test.ts cannot reach, since it never reads a file.
 */

const tmp = tempDirs();
afterAll(tmp.cleanup);

async function changelog(unreleased: string): Promise<string> {
  const f = join(tmp.make("cnc-changelog-"), "CHANGELOG.md");
  await Bun.write(f, `# Changelog\n\n## Unreleased\n\n${unreleased}\n\n## 0.1.0\n\n- shipped\n`);
  return f;
}

describe("check-changelog main", () => {
  it("exits 0 and says why for a section holding only its placeholder", async () => {
    const f = await changelog(UNRELEASED_PLACEHOLDER);
    const lines: string[] = [];
    expect(main(f, (l) => lines.push(l))).toBe(0);
    expect(lines).toEqual([
      "changelog ok: the Unreleased section holds nothing but its placeholder",
    ]);
  });

  it("exits 1 and annotates the offending line for a note still filed as unreleased", async () => {
    const f = await changelog(`- a pending note\n\n${UNRELEASED_PLACEHOLDER}`);
    const lines: string[] = [];
    expect(main(f, (l) => lines.push(l))).toBe(1);
    expect(lines[0]).toBe(
      "::error file=CHANGELOG.md,line=5::a release note is still filed as unreleased: - a pending note",
    );
    expect(lines.at(-1)).toStartWith("::error::Move the notes under their version");
  });

  it("printChangelogVerdict prints every line of the verdict through the given sink", () => {
    const seen: string[] = [];
    expect(printChangelogVerdict("# x\n", (l) => seen.push(l))).toBe(1);
    expect(seen).toHaveLength(2);
  });
});
