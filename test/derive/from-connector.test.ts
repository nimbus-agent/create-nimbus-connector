import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFiles } from "../../src/cli.ts";
import { initParser } from "../../src/derive/ast.ts";
import {
  ambiguityNote,
  deriveFromDirectory,
  PARTIAL_MARKER,
  renderBlockers,
  STANDALONE_WRITE_SAFETY,
  titleNote,
} from "../../src/derive/from-connector.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec, WRITE_SAFETY_PLACEHOLDER } from "../../src/spec.ts";
import { tempDirs } from "../support/tmp.ts";

/** A fixture spec as JSON: the shape these tests read fields off, never a validated spec. */
type SpecJson = Record<string, unknown> & {
  tools: (Record<string, unknown> & { name: string; effect?: string })[];
};

const tmp = tempDirs();
afterAll(tmp.cleanup);

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

async function emitInto(fixture: string, dir: string): Promise<void> {
  const raw = JSON.parse(
    await Bun.file(join(import.meta.dir, "..", "..", "fixtures", `${fixture}.spec.json`)).text(),
  );
  await writeFiles(formatAll(generate(parseSpec(raw))), dir);
}

describe("deriveFromDirectory", () => {
  it("round-trips a connector this repo generated", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec.name).toBe("zzscratch");
  });

  it("reads src/search-filter.ts alongside src/server.ts for a connector with a search tool", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzsearch", dir);
    // writeFiles wrote src/search-filter.ts into the directory too — deriveFromDirectory must
    // read it, or the search tools inside would derive as a blocker instead of round-tripping.
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec.name).toBe("zzsearch");
  });

  it("reports blockers by name rather than throwing", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    // Append a statement no recognizer models to src/tools.ts, the module every recognizer reads.
    // The totality rule must surface it.
    const tools = join(dir, "src", "tools.ts");
    await Bun.write(tools, `${await Bun.file(tools).text()}\nconst leftover = compute();\n`);

    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.blockers.length).toBeGreaterThan(0);
      const text = renderBlockers(dir, result.blockers);
      expect(text).toContain("cannot read");
      expect(text).toMatch(/statement:|call:/);
    }
  });

  it("names a missing src/tools.ts beside a servers-target bootstrap", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    await Bun.file(join(dir, "src", "tools.ts")).delete();

    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["missing-file:src/tools.ts"]);
    expect(result.blockers[0]?.detail).toBe("src/tools.ts was not found");
  });

  it("recovers a write connector's write-safety fields from src/tools.ts", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzwrite", dir);
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.writeScope).toEqual({ kinds: ["item"] });
    const tools = result.spec.tools as Record<string, unknown>[];
    expect(tools.find((t) => t.name === "zzwrite_item_delete")).toMatchObject({
      effect: "delete",
      mutates: "item.delete",
      recoverable: false,
      scopeTarget: { kind: "item", arg: "itemId" },
      preState: { path: "/v1/items/${arg.itemId|enc}" },
    });
  });

  it("blocks on a scopeTargetOf that is not the emitted form rather than guessing its arg", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzwrite", dir);
    const tools = join(dir, "src", "tools.ts");
    const text = await Bun.file(tools).text();
    // A target computed from the arg rather than read from it: the arg is still plainly there,
    // which is exactly why reading it out would be a guess.
    const edited = text.replace("value: args.itemId }", "value: args.itemId.trim() }");
    expect(edited).not.toBe(text);
    await Bun.write(tools, edited);

    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual([
      "call:reg",
      "call:registerWriteTool",
      "call:registerWriteTool",
    ]);
    expect(result.blockers.every((b) => b.file === "src/tools.ts")).toBe(true);
  });

  it("decides the target from the imports, not from the text: a comment naming the kit is not one", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    const server = join(dir, "src", "server.ts");
    await Bun.write(
      server,
      `// not "@nimbus-dev/sdk/connector-kit"\n${await Bun.file(server).text()}`,
    );
    const tools = join(dir, "src", "tools.ts");
    const toolsText = await Bun.file(tools).text();
    await Bun.file(tools).delete();

    const missing = await deriveFromDirectory(dir);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.blockers.map((b) => b.kind)).toEqual(["missing-file:src/tools.ts"]);
    }

    await Bun.write(tools, toolsText);
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.target).toBe("servers");
  });

  it("reports an unparseable src/server.ts as a parse error rather than throwing", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    await Bun.write(join(dir, "src", "server.ts"), "const = ;\n");
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.blockers.map((b) => b.kind)).toEqual(["parse-error"]);
  });

  it("needs no src/tools.ts for a standalone connector, which is one file", async () => {
    const dir = tmp.make("from-connector-");
    const raw = JSON.parse(
      await Bun.file(join(import.meta.dir, "..", "..", "fixtures", "zzscratch.spec.json")).text(),
    );
    await writeFiles(formatAll(generate(parseSpec(raw), { target: "standalone" })), dir);
    expect(await Bun.file(join(dir, "src", "tools.ts")).exists()).toBe(false);

    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.target).toBe("standalone");
  });

  // Standalone output carries no write-safety fields (validated but not emitted), so a standalone
  // write connector reads back into a spec parseSpec refuses. The report must name the fields, not
  // only a label.
  async function emitStandalone(fixture: string): Promise<{ dir: string; raw: SpecJson }> {
    const dir = tmp.make("from-connector-");
    const raw = JSON.parse(
      await Bun.file(join(import.meta.dir, "..", "..", "fixtures", `${fixture}.spec.json`)).text(),
    ) as SpecJson;
    await writeFiles(formatAll(generate(parseSpec(raw), { target: "standalone" })), dir);
    return { dir, raw };
  }

  it("blocks on a standalone write connector and names every write-safety field to state", async () => {
    const { dir } = await emitStandalone("zzwrite");
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual([STANDALONE_WRITE_SAFETY]);
    const detail = result.blockers[0]?.detail ?? "";
    expect(detail).toContain("writeScope.kinds");
    for (const tool of ["zzwrite_item_create", "zzwrite_item_delete"]) {
      expect(detail).toContain(`${tool}: mutates, recoverable, scopeTarget, preState`);
    }
    // The CLI prints renderBlockers, so the fields must reach it, not only the result object.
    expect(renderBlockers(dir, result.blockers)).toContain(detail);
  });

  it("drafts a standalone write connector under --partial with TODO placeholders that refuse", async () => {
    const { dir, raw } = await emitStandalone("zzwrite");
    const result = await deriveFromDirectory(dir, { partial: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target).toBe("standalone");
    const marker = (result.spec as Record<string, { blockers: string[] }>)[PARTIAL_MARKER];
    expect(marker?.blockers).toEqual([STANDALONE_WRITE_SAFETY]);
    // The derived tools are carried, not dropped: the draft is the spec plus placeholders.
    const tools = result.spec.tools as SpecJson[];
    expect(tools.map((t) => t.name)).toEqual(raw.tools.map((t) => t.name));
    expect(result.spec.writeScope).toEqual({ kinds: [WRITE_SAFETY_PLACEHOLDER.writeScopeKind] });
    const writes = tools.filter((t) => t.effect !== undefined && t.effect !== "read");
    expect(writes.length).toBeGreaterThan(0);
    for (const tool of writes) {
      expect(tool).toMatchObject({
        mutates: WRITE_SAFETY_PLACEHOLDER.mutates,
        recoverable: WRITE_SAFETY_PLACEHOLDER.recoverable,
        scopeTarget: {
          kind: WRITE_SAFETY_PLACEHOLDER.scopeKind,
          arg: WRITE_SAFETY_PLACEHOLDER.scopeArg,
        },
        preState: { path: WRITE_SAFETY_PLACEHOLDER.preStatePath },
      });
    }
    // Refused twice over: by the marker, and by the placeholders once the marker is deleted.
    expect(() => parseSpec(result.spec)).toThrow();
    const { [PARTIAL_MARKER]: _marker, ...unmarked } = result.spec;
    expect(() => parseSpec(unmarked)).toThrow(/mutates/);
    // The note lists the fields to fill, in the same words as the blocker detail.
    expect(result.notes).toHaveLength(2);
    expect(result.notes[1]).toContain("writeScope.kinds");
    expect(result.notes[1]).toContain("zzwrite_item_delete: mutates");

    // Filling each placeholder with what the spec declared makes the draft a spec again — the
    // placeholders sit exactly where the missing facts go, and nothing else was lost.
    const filled = {
      ...unmarked,
      writeScope: raw.writeScope,
      tools: tools.map((t) => {
        const declared = raw.tools.find((r) => r.name === t.name);
        if (declared === undefined || t.effect === undefined || t.effect === "read") return t;
        const { preState: _p, ...rest } = t;
        return {
          ...rest,
          mutates: declared.mutates,
          recoverable: declared.recoverable,
          scopeTarget: declared.scopeTarget,
          ...(declared.preState === undefined ? {} : { preState: declared.preState }),
        };
      }),
    };
    expect(() => parseSpec(filled)).not.toThrow();
  });

  it("leaves a standalone read-only connector alone: no write-safety blocker", async () => {
    const { dir } = await emitStandalone("zzscratch");
    const result = await deriveFromDirectory(dir, { partial: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec).not.toHaveProperty(PARTIAL_MARKER);
  });

  it("names the missing file rather than throwing a raw ENOENT", async () => {
    const result = await deriveFromDirectory(tmp.make("from-connector-"));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(renderBlockers("x", result.blockers)).toContain("src/server.ts");
  });

  it("names a missing file under --partial too: there is no source to draft from", async () => {
    // Deliberate, not an oversight: every OTHER blocker downgrades to a draft under --partial,
    // because the draft carries what was recovered. With an input absent nothing was, and an
    // exit-0 draft that is only the marker key would read as progress.
    const result = await deriveFromDirectory(tmp.make("from-connector-"), { partial: true });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.blockers.map((b) => b.kind)).toEqual([
        "missing-file:src/server.ts",
        "missing-file:nimbus.extension.json",
      ]);
    }
  });

  describe("a path that exists but is not a readable file", () => {
    // A directory where the file should be is the hermetic reproduction: no permission
    // fiddling, and it behaves alike on every platform CI runs on. It used to throw Bun's own
    // EISDIR straight through main's top-level catch, with none of renderBlockers' formatting.
    async function withDirectoryAt(relative: string): Promise<string> {
      const dir = tmp.make("from-connector-");
      await emitInto("zzwriterest", dir);
      rmSync(join(dir, relative), { force: true });
      mkdirSync(join(dir, relative), { recursive: true });
      return dir;
    }

    for (const relative of ["src/server.ts", "nimbus.extension.json", "src/tools.ts"]) {
      it(`reports an unreadable ${relative} as a blocker rather than throwing`, async () => {
        const result = await deriveFromDirectory(await withDirectoryAt(relative));
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.blockers.map((b) => b.kind)).toEqual([`unreadable-file:${relative}`]);
        expect(renderBlockers("x", result.blockers)).toContain(`unreadable-file:${relative}`);
      });
    }

    it("reports an unreadable optional src/search-filter.ts too: present is not absent", async () => {
      const result = await deriveFromDirectory(await withDirectoryAt("src/search-filter.ts"));
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.blockers.map((b) => b.kind)).toEqual([
          "unreadable-file:src/search-filter.ts",
        ]);
      }
    });

    it("refuses under --partial as well, like a missing file", async () => {
      const result = await deriveFromDirectory(await withDirectoryAt("src/server.ts"), {
        partial: true,
      });
      expect(result.ok).toBe(false);
    });
  });

  // I2 (final whole-branch review): `deriveSpec`'s `ok: true` only means every AST construct was
  // recognized, not that the recovered spec passes `validateSpec` — `token` is one of the
  // RESERVED_IDENTIFIERS (alongside `path`, `res`, `text`, `url`, `u`, `server`), and a
  // hand-authored connector is free to name its fetch helper that. Built by taking THIS repo's
  // own emitted output and renaming the fetch helper post-hoc (never hand-writing
  // connector-shaped source): `generate()` itself calls `validateSpec` internally, so a spec
  // naming the helper "token" could never reach `generate()` in the first place — the rejection
  // this test pins can only be produced this way.
  it("rejects a derived spec that RESERVED_IDENTIFIERS would refuse, rather than reporting success", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    const tools = join(dir, "src", "tools.ts");
    const renamed = (await Bun.file(tools).text()).replaceAll("zzGet", "token");
    await Bun.write(tools, renamed);

    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers).toHaveLength(1);
    expect(result.blockers[0]?.kind).toBe("rejected-by-validate");
    expect(result.blockers[0]?.detail).toContain('"token"');
  });

  it("the same reserved-identifier rejection becomes a partial draft under --partial", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    const tools = join(dir, "src", "tools.ts");
    const renamed = (await Bun.file(tools).text()).replaceAll("zzGet", "token");
    await Bun.write(tools, renamed);

    const result = await deriveFromDirectory(dir, { partial: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec).toHaveProperty(PARTIAL_MARKER);
    expect(() => parseSpec(result.spec)).toThrow();
    const marker = (result.spec as Record<string, { blockers: string[] }>)[PARTIAL_MARKER];
    expect(marker?.blockers).toEqual(["rejected-by-validate"]);
  });

  it("emits a partial spec the schema REFUSES", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    // Same unrecognized-construct trigger as "reports blockers by name" above, but this time
    // asking for a draft instead of only a blocker report.
    const tools = join(dir, "src", "tools.ts");
    await Bun.write(tools, `${await Bun.file(tools).text()}\nconst leftover = compute();\n`);

    const result = await deriveFromDirectory(dir, { partial: true });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec).toHaveProperty(PARTIAL_MARKER);
    // The whole point: a draft must not be generatable until a human has resolved it. (This
    // spec is missing every other required field too, so on its own this only proves SOME
    // issue rejects it — test/spec.test.ts pins the marker key itself as sufficient cause.)
    expect(() => parseSpec(result.spec)).toThrow();
    // src/cli.ts prints every entry in `notes` to the user — this is the ONLY on-screen
    // signal that what was just printed is a draft rather than a real spec. A `notes: []`
    // here would pass every assertion above while silently dropping that warning, so the
    // count and the wording are both pinned rather than just checking non-empty.
    expect(result.notes).toHaveLength(1);
    expect(result.notes[0]).toMatch(/partial/i);
    expect(result.notes[0]).toMatch(/marker/i);
  });
});

describe("the title, confirmed by README.md's heading", () => {
  // google-meet is the one fixture whose title ("Google Meet") does not survive into an
  // identifier: register<X>Tools and friends strip the space, so only the README tells them apart.
  async function googleMeet(readme?: string | null): Promise<string> {
    const dir = tmp.make("from-connector-");
    await emitInto("google-meet", dir);
    if (readme === null) rmSync(join(dir, "README.md"));
    else if (readme !== undefined) await Bun.write(join(dir, "README.md"), readme);
    return dir;
  }

  it("recovers the exact title from the heading, with nothing to confirm", async () => {
    const result = await deriveFromDirectory(await googleMeet());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["title"]).toBe("Google Meet");
    expect(result.notes).toEqual([]);
  });

  it("keeps the identifier-recovered title and says so when there is no README", async () => {
    const result = await deriveFromDirectory(await googleMeet(null));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["title"]).toBe("GoogleMeet");
    expect(result.notes).toEqual([titleNote("GoogleMeet")]);
  });

  it("never adopts a heading that would change an identifier", async () => {
    // A hand-written heading is not evidence: "Meet" is not "GoogleMeet" once stripped, so taking
    // it would regenerate a different register<X>Tools.
    const result = await deriveFromDirectory(await googleMeet("# Meet Connector\n\nProse.\n"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["title"]).toBe("GoogleMeet");
    expect(result.notes).toEqual([titleNote("GoogleMeet")]);
  });

  it("notes nothing for a default title the README confirms, and states none", async () => {
    const dir = tmp.make("from-connector-");
    await emitInto("zzscratch", dir);
    const result = await deriveFromDirectory(dir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.notes).toEqual([]);
  });
});

describe("renderBlockers", () => {
  it("prints each blocker's detail under its label, every line of it", () => {
    const rendered = renderBlockers("/x", [
      {
        kind: "rejected-by-validate",
        detail: "Invalid connector spec:\n  writeScope: required",
        line: 0,
      },
    ]);
    expect(rendered).toContain(
      "  rejected-by-validate\n      Invalid connector spec:\n        writeScope: required",
    );
  });

  it("names the file when a blocker did not come from src/server.ts", () => {
    const rendered = renderBlockers("/x", [
      { kind: "function:shorten", detail: "function shorten…", line: 3, file: "src/tools.ts" },
      { kind: "call:reg", detail: "reg(…)", line: 9 },
    ]);
    expect(rendered).toContain("src/tools.ts line 3");
    // The file-less form is unchanged, so every blocker that existed before reads exactly as before.
    expect(rendered).toContain("(line 9)");
    expect(rendered).not.toContain("src/server.ts line 9");
  });
});

describe("ambiguityNote", () => {
  // Unit-tested on its text. zzcliwrite is the fixture whose derivation prints it: its two `cli`
  // writes carry no method, and test/derive/cli.test.ts pins the attribution and the ambiguity.
  it("names the effect and flags it as unverified", () => {
    const note = ambiguityNote("write");
    expect(note).toContain('effect "write"');
    expect(note).toMatch(/without evidence/);
    expect(note).toMatch(/confirm each tool's effect before generating/);
  });
});
