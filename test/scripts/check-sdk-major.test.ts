import { describe, expect, it } from "bun:test";
import { main } from "../../scripts/check-sdk-major.ts";
import { STANDALONE_DEPENDENCIES } from "../../src/emit/package-json.ts";

const major = Number(/\d+/.exec(STANDALONE_DEPENDENCIES["@nimbus-dev/sdk"])?.[0]);

async function run(body: unknown, status = 200) {
  const lines: string[] = [];
  const urls: string[] = [];
  const code = await main(
    async (url) => {
      urls.push(url);
      return Response.json(body, { status });
    },
    (line) => lines.push(line),
  );
  return { code, output: lines.join("\n"), urls };
}

describe("check-sdk-major", () => {
  it("asks npm for the newest published SDK", async () => {
    const got = await run({ version: `${major}.0.0` });
    expect(got.urls).toEqual(["https://registry.npmjs.org/@nimbus-dev/sdk/latest"]);
  });

  it("passes while the newest major is the one the range declares", async () => {
    expect((await run({ version: `${major}.9.2` })).code).toBe(0);
  });

  it("reads a version with a prerelease and a build part", async () => {
    expect((await run({ version: `${major}.1.0-rc.1+build.5` })).code).toBe(0);
    expect((await run({ version: `${major + 1}.0.0-rc.1` })).code).toBe(1);
  });

  it("passes when the newest published major is older than the range", async () => {
    expect((await run({ version: `${major - 1}.0.0` })).code).toBe(0);
  });

  it("fails when a newer major is published, naming both", async () => {
    const got = await run({ version: `${major + 1}.0.0` });
    expect(got.code).toBe(1);
    expect(got.output).toContain(`@nimbus-dev/sdk ${major + 1} is published`);
    expect(got.output).toContain(STANDALONE_DEPENDENCIES["@nimbus-dev/sdk"]);
  });

  // A check that cannot read the answer must not report that the range is current.
  it("fails when the registry answers with an error", async () => {
    const got = await run({ version: `${major}.0.0` }, 503);
    expect(got.code).toBe(1);
    expect(got.output).toContain("503");
  });

  it("fails when the answer carries no readable version", async () => {
    const unreadable = [
      4,
      "latest\n::error::x",
      `${major}.0.0garbage`,
      `${major}.0`,
      `^${major}.0.0`,
    ];
    for (const body of [null, {}, ...unreadable.map((version) => ({ version }))]) {
      const got = await run(body);
      expect(got.code).toBe(1);
      expect(got.output).not.toContain("::error::");
    }
  });
});
