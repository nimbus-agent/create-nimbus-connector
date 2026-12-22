import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  installChecks,
  manifestCheck,
  packageChecks,
} from "../../scripts/_lib/standalone-steps.ts";
import { tempDirs } from "../support/tmp.ts";

const tmp = tempDirs();
afterAll(tmp.cleanup);

type Call = { cmd: string[]; cwd: string };

/** A recording runner that answers every command with `result`. */
function runner(result: { ok: boolean; output: string }) {
  const calls: Call[] = [];
  const log: string[] = [];
  return {
    calls,
    log,
    io: {
      run: (cmd: string[], cwd: string) => {
        calls.push({ cmd, cwd });
        return result;
      },
      log: (l: string) => log.push(l),
    },
  };
}

function pkgDir(deps: Record<string, string> = { "@nimbus-dev/sdk": "^1.2.0" }): string {
  const dir = tmp.make("cnc-steps-");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "p", dependencies: deps }));
  return dir;
}

describe("installChecks", () => {
  it("with a local SDK, points the dependency at it and installs with --force", () => {
    const dir = pkgDir();
    const r = runner({ ok: true, output: "installed" });
    const checks = installChecks("zz", dir, "/sdk/pkg", "^1.2.0", r.io);
    expect(r.calls).toEqual([{ cmd: ["bun", "install", "--force"], cwd: dir }]);
    expect(checks).toEqual([{ name: "bun install", ok: true, output: "installed" }]);
    const pkg: unknown = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    expect(pkg).toEqual({ name: "p", dependencies: { "@nimbus-dev/sdk": "file:/sdk/pkg" } });
    expect(r.log).toEqual([]);
  });

  it("in registry mode, installs what was emitted and says which range", () => {
    const r = runner({ ok: true, output: "ok" });
    const checks = installChecks("zz", "/out", undefined, "^1.2.0", r.io);
    expect(r.calls).toEqual([{ cmd: ["bun", "install"], cwd: "/out" }]);
    expect(r.log).toEqual(["  zz: installing @nimbus-dev/sdk ^1.2.0 as emitted"]);
    expect(checks[0]?.ok).toBe(true);
    expect(checks[0]?.skipped).toBeUndefined();
  });

  it("reports an unpublished floor as one named SKIP rather than a failure", () => {
    const r = runner({
      ok: false,
      output: 'error: No version matching "^1.2.0" found for specifier "@nimbus-dev/sdk"',
    });
    const [only, ...rest] = installChecks("zz", "/out", undefined, "^1.2.0", r.io);
    expect(rest).toEqual([]);
    expect(only?.name).toBe("bun install (@nimbus-dev/sdk ^1.2.0)");
    expect(only?.ok).toBe(true);
    expect(only?.skipped).toBe(true);
    expect(only?.output).toContain("is not on the registry yet");
  });

  it("reports any other install failure as a failure", () => {
    const r = runner({ ok: false, output: "error: network unreachable" });
    expect(installChecks("zz", "/out", undefined, "^1.2.0", r.io)).toEqual([
      { name: "bun install", ok: false, output: "error: network unreachable" },
    ]);
  });
});

describe("packageChecks", () => {
  const KIT = ["node_modules", "@nimbus-dev", "sdk", "dist", "connector-kit"];

  function builtPackage(source: string, withKit: boolean): string {
    const dir = pkgDir();
    mkdirSync(join(dir, "src"), { recursive: true });
    writeFileSync(join(dir, "src", "server.ts"), source);
    if (withKit) {
      mkdirSync(join(dir, ...KIT), { recursive: true });
      writeFileSync(join(dir, ...KIT, "index.js"), "");
    }
    return dir;
  }

  it("runs tsc, then the package's own scripts, and passes a self-contained package", () => {
    const dir = builtPackage('import "./other.ts";\n', true);
    const r = runner({ ok: true, output: "" });
    const checks = packageChecks(dir, r.io);
    expect(r.calls.map((c) => c.cmd)).toEqual([
      ["bunx", "tsc", "--noEmit"],
      ["bun", "run", "typecheck"],
      ["bun", "run", "lint"],
    ]);
    expect(r.calls.every((c) => c.cwd === dir)).toBe(true);
    expect(checks.map((c) => [c.name, c.ok])).toEqual([
      ["connector-kit present in node_modules", true],
      ["tsc --noEmit", true],
      ["bun run typecheck", true],
      ["bun run lint", true],
      ["no relative import escapes the package", true],
    ]);
  });

  it("fails a missing kit build and an import that climbs out of src/", () => {
    const dir = builtPackage('import "../../shared/kit.ts";\n', false);
    const checks = packageChecks(dir, runner({ ok: false, output: "boom" }).io);
    expect(checks.map((c) => c.ok)).toEqual([false, false, false, false, false]);
    expect(checks[0]?.output).toContain("is missing");
    expect(checks.at(-1)?.output).toContain("server.ts:1:");
  });
});

describe("manifestCheck", () => {
  function installedSdk(version: string | undefined): string {
    const dir = tmp.make("cnc-manifest-");
    mkdirSync(join(dir, "node_modules", "@nimbus-dev", "sdk"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", "@nimbus-dev", "sdk", "package.json"),
      JSON.stringify(version === undefined ? {} : { version }),
    );
    writeFileSync(join(dir, "nimbus.extension.json"), "{}");
    return dir;
  }

  it("passes when the installed SDK's validator finds no violations", () => {
    const check = manifestCheck(installedSdk("99.0.0"), "/local/sdk", () => []);
    expect(check).toEqual({
      name: "validateManifest(nimbus.extension.json) returns []",
      ok: true,
      output: "[]",
    });
  });

  it("fails, listing the violations, when the validator finds any", () => {
    const check = manifestCheck(installedSdk("99.0.0"), "/local/sdk", () => ["bad entrypoint"]);
    expect(check.ok).toBe(false);
    expect(check.output).toContain("bad entrypoint");
  });

  it("turns an unreadable installed version into this fixture's FAIL row, not a throw", () => {
    const check = manifestCheck(installedSdk(undefined), undefined, () => []);
    expect(check.name).toBe("validateManifest(nimbus.extension.json) returns []");
    expect(check.ok).toBe(false);
    expect(check.output).toContain("declares no version");
  });
});
