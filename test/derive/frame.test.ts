import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../src/derive/ast.ts";
import { createClaimSet } from "../../src/derive/claims.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { frameFailureKind, recognizeFrame } from "../../src/derive/server/index.ts";
import { initFormatter } from "../../src/format.ts";
import { emitted, rewrite } from "../support/standalone-server.ts";
import { FRAME, REFUSED_FRAMES } from "./frame/frame-sources.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

/** The spec `deriveSpec` recovers from a fixture's emitted output, `rewrite`n first when given. */
function derive(name: string, surgery?: (source: string) => string): Record<string, unknown> {
  const files = emitted(name);
  const server = surgery === undefined ? files.server : surgery(files.server);
  const result = deriveSpec({ ...files, server });
  if (!result.ok) {
    throw new Error(`${name} did not derive: ${result.blockers.map((b) => b.kind).join(", ")}`);
  }
  return result.spec;
}

/** `const <mcpVar>` -> the two-const split form, with `blankLine` between the McpServer const and it. */
function splitRegistrar(mcpVar: string, blankLine: boolean): (source: string) => string {
  return (source) =>
    rewrite(
      source,
      `const reg = createZodToolRegistrar(createRegisterSimpleTool(${mcpVar}));`,
      [
        ...(blankLine ? [""] : []),
        `const registerSimpleTool = createRegisterSimpleTool(${mcpVar});`,
        "const reg = createZodToolRegistrar(registerSimpleTool);",
      ].join("\n"),
    );
}

/** The two-statement transport tail -> the one-statement inlined one. */
function inlinedTransport(mcpVar: string): (source: string) => string {
  return (source) =>
    rewrite(
      source,
      `const transport = new StdioServerTransport();\nawait ${mcpVar}.connect(transport);`,
      `await ${mcpVar}.connect(new StdioServerTransport());`,
    );
}

/**
 * Condition (b) for the split-registrar and inlined-transport axes: every spec field recovered
 * from the near-miss shape is correct.
 *
 * Deep equality against the spec derived from the CANONICAL shape rather than a hand-listed set
 * of fields — the near miss recovers the same spec, field for field, with no opportunity to
 * forget one. Both axes are case 2 under docs/ROADMAP-LIMITATIONS.md's *Shape variance the emitter models
 * one way* ("Wiring and tail idiom"): they are shapes `wiring()` and `tail()` never write, so
 * the since-retired `diff:golden` could not check this widening and these assertions are the whole
 * of what stands between a correct one and a wrong one.
 *
 * The byte-diff's silence here is structural, not an oversight: because the emitter writes the
 * canonical form, a connector in either near-miss shape re-emits as the canonical one and reaches
 * `emits`, never `server-identical`.
 */
describe("recognizeFrame reads the split registrar and the inlined transport", () => {
  it("derives the same spec from a split registrar as from the inlined one (hand-rolled)", () => {
    expect(derive("zzscratch", splitRegistrar("mcp", true))).toEqual(derive("zzscratch"));
  });

  // obsidian writes the two consts with no blank line above them where the other 12 have one, so
  // the pair must not be pinned to a layout. Biome preserves line breaks (CLAUDE.md's emitter
  // conventions), so this is a real difference in the bytes, not one the formatter erases.
  it("derives the same spec with no blank line above the split pair, as obsidian writes it", () => {
    expect(derive("zzscratch", splitRegistrar("mcp", false))).toEqual(derive("zzscratch"));
  });

  it("derives the same spec from a split registrar as from the inlined one (rest-kit)", () => {
    expect(derive("zzstandalone", splitRegistrar("server", true))).toEqual(derive("zzstandalone"));
  });

  it("derives the same spec from an inlined transport tail as from the transport const", () => {
    expect(derive("zzscratch", inlinedTransport("mcp"))).toEqual(derive("zzscratch"));
  });

  // Both styles, same as the split registrar above, because this axis spans both.
  //
  // Measured 2026-08-07 against the pre-move `packages/mcp-connectors` tree `94fd3623` (Nimbus
  // commit `b3a6f159`), re-measurable in two greps over that directory — the recipe
  // `isInlinedTransportConnect`'s own docstring records, and the reason these figures are dated
  // here rather than deleted: which style this test has to run on is a CONCLUSION drawn from them,
  // so a reader who cannot check the premise cannot check the conclusion.
  //
  //   grep -rl "connect(new StdioServerTransport())" --include=server.ts   -> the TEN
  //   ... intersected with a `createZodToolRegistrar` grep                 -> the SIX
  //
  // Ten corpus connectors write the inlined tail; six of them reach this matcher at all (the other
  // four — `apple`, `fastmail`, `imap`, `protonmail` — are `frame:no-registrar`). Of the six, five
  // are rest-kit (`gmail`, `onedrive`, `outlook`, `google-meet`, `google-photos`) and
  // `google-drive` is hand-rolled. The hand-rolled case alone would have proved the axis only on
  // the MINORITY style — `isInlinedTransportConnect` takes the McpServer binding as a parameter
  // precisely because `wiring()` names it `mcp` for one style and `server` for the other, and a
  // parameter that is only ever exercised with one value is a parameter nothing has checked.
  it("derives the same spec from an inlined transport tail on the rest-kit style too", () => {
    expect(derive("zzstandalone", inlinedTransport("server"))).toEqual(derive("zzstandalone"));
  });

  // google-meet and google-photos write BOTH near misses. frameFailureKind checks the registrar
  // element before the transport one, so either axis alone leaves them blocked on the registrar
  // bucket — which is why the two land together, and why the combination is asserted rather than
  // inferred from the two single-axis cases above.
  it("derives the same spec when a module writes both near misses, as google-meet does", () => {
    const both = (source: string): string =>
      inlinedTransport("mcp")(splitRegistrar("mcp", true)(source));
    expect(derive("zzscratch", both)).toEqual(derive("zzscratch"));
  });
});

describe("recognizeFrame", () => {
  it("recovers the connector name and claims every frame statement", () => {
    const statements = parseModule(FRAME);
    const claims = createClaimSet();

    const frame = recognizeFrame(statements, claims);
    expect(frame?.name).toBe("newrelic");
    expect(frame?.style).toBe("hand-rolled");
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("verifies and hands tools the top-level list for a hand-rolled module", () => {
    const statements = parseModule(FRAME);
    const frame = recognizeFrame(statements, createClaimSet());

    // Hand-rolled nests nothing, so both lists ARE the module's own statements. Asserted
    // rather than assumed: read-only-kit is the style where they differ, and a regression
    // that made them differ here would silently change what the totality rule walks.
    expect(frame?.toolStatements).toEqual(statements);
    expect(frame?.verifyStatements).toEqual(statements);
  });

  it("leaves a non-frame statement unclaimed", () => {
    const source = `${FRAME}\nfunction extra() {}`;
    const statements = parseModule(source);
    const claims = createClaimSet();

    recognizeFrame(statements, claims);
    expect(claims.unclaimed(statements).map((s) => s.type)).toEqual(["FunctionDeclaration"]);
  });

  // Every REFUSED_FRAMES row: no frame recognized, and nothing claimed. See that table for each
  // case's own rationale.
  it.each(REFUSED_FRAMES)("%s", (_name, source) => {
    const statements = parseModule(source);
    const claims = createClaimSet();

    expect(recognizeFrame(statements, claims)).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  // Task 5: rest-kit is the hand-rolled five elements plus makeRestToolRegistrar in the kit import —
  // wiring() emits the same prologue/epilogue for both styles (only the McpServer binding's own
  // name differs, "mcp" vs "server", and this recognizer already reads that off the node), so
  // the discriminator is exactly this one extra import.
  it('recognizes "rest-kit" when makeRestToolRegistrar is among the kit import names', () => {
    const source = [
      'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
      'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
      'import { z } from "zod";',
      'import { createRegisterSimpleTool, createZodToolRegistrar, makeRestToolRegistrar } from "@nimbus-dev/sdk/connector-kit";',
      'const server = new McpServer({ name: "nimbus-zzstandalone", version: "0.1.0" });',
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
      "const transport = new StdioServerTransport();",
      "await server.connect(transport);",
    ].join("\n");
    const statements = parseModule(source);
    const claims = createClaimSet();

    const frame = recognizeFrame(statements, claims);
    expect(frame?.name).toBe("zzstandalone");
    expect(frame?.style).toBe("rest-kit");
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it('recognizes "hand-rolled", not "rest-kit", when makeRestToolRegistrar is not imported', () => {
    // FRAME itself imports no such name — re-asserted here (rather than only inferred from the
    // very first test above) so a future change to FRAME that accidentally added one would fail
    // this test rather than silently making the two styles indistinguishable.
    const frame = recognizeFrame(parseModule(FRAME), createClaimSet());
    expect(frame?.style).toBe("hand-rolled");
  });
});

describe("frameFailureKind", () => {
  // `frame:registrar-not-inlined` is retired: element 3 accepts the split form now, so this
  // diagnostic must walk PAST it to whatever actually broke. A module writing the split registrar
  // AND breaking element 5 used to stop at the registrar bucket and blame a construct that is no
  // longer a fault at all.
  it("walks past a split registrar to the element that actually broke", () => {
    const source = FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      [
        "const registerSimpleTool = createRegisterSimpleTool(mcp);",
        "const reg = createZodToolRegistrar(registerSimpleTool);",
      ].join("\n"),
    ).replace("await mcp.connect(transport);", "await mcp.connect(other);");
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-connect");
  });

  // `frame:tail-inlined-transport` is retired for the same reason: the inlined tail is recognized
  // now, so what remains on this axis is a tail that is inlined but not a StdioServerTransport —
  // no transport of any recognizable kind, which is the plain bucket.
  it("names a missing transport when an inlined tail constructs something else", () => {
    const source = FRAME.replace(
      "const transport = new StdioServerTransport();\nawait mcp.connect(transport);",
      "await mcp.connect(new SomethingElse());",
    );
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-transport");
  });

  it("names a missing kit import", () => {
    expect(frameFailureKind(parseModule("const x = 1;"))).toBe("frame:no-kit-import");
  });

  it("names a missing McpServer const when the kit import is present but no server const is", () => {
    const source = FRAME.split("\n")
      .filter((line) => !line.startsWith("const mcp = new McpServer"))
      .join("\n");
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-mcp-server");
  });

  // apple, fastmail, imap and protonmail: no createZodToolRegistrar call anywhere — each
  // registers its tools through a single hand-authored `registerXTools(server, ...)` call
  // instead. Not a near miss (no bare-identifier createZodToolRegistrar call exists to spot),
  // so this is the plain "no registrar recognized at all" bucket, not "not inlined".
  it("names a missing registrar when no createZodToolRegistrar call exists at all", () => {
    const source = FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      "registerNewrelicTools(mcp);",
    );
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-registrar");
  });

  it("names a missing transport when neither a transport const nor an inlined one exists", () => {
    const source = FRAME.replace(
      "const transport = new StdioServerTransport();\nawait mcp.connect(transport);",
      "await mcp.connect(somethingElse);",
    );
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-transport");
  });

  it("names a missing connect call when the transport const exists but nothing connects it", () => {
    const source = FRAME.replace("await mcp.connect(transport);", "doSomethingElse();");
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-connect");
  });

  // `frame:readonly-callback-not-inline` is retired, and unlike the two axes above it was never
  // firing in the first place: upstream commit `b3a6f159` refactored those ten connectors into the
  // shape `recognizeReadOnlyFrame` now READS (see test/derive/frame-readonly.test.ts), and the two
  // functions behind the bucket — `isNamedReadOnlyCallback` and `withTopLevelIfBodies` — were dead
  // against the whole corpus, so that diagnostic never once printed. What is asserted instead is
  // the fallback for a module in the recognized shape that still misses part of it.
  //
  // The absence was measured, on 2026-08-07, with the since-retired `reach --verbose` histogram
  // against the pre-move `packages/mcp-connectors` tree `94fd3623`, which no longer exists to
  // re-measure against. This comment names the bucket so that a reader who finds it *present* in a
  // blocker report can tell that this sentence went stale rather than that the test is wrong.
  it("faults a partial named-callback read-only module on the element it actually lacks", () => {
    const source = [
      'import { mcpJsonResult as jsonResult } from "@nimbus-dev/sdk/connector-kit";',
      'import { runReadOnlyMcpConnector } from "./run-read-only-mcp-connector.ts";',
      "export async function startConnector(): Promise<void> {",
      '  await runReadOnlyMcpConnector("nimbus-zzreadonly", registerZzTools);',
      "}",
      "if (import.meta.main) await startConnector();",
    ].join("\n");
    // `registerZzTools` is never declared, so the named read-only form is refused and the
    // hand-rolled branch takes over: the kit import is present, a top-level McpServer const is
    // not. That is the bucket the ten corpus connectors reported before this recognizer existed.
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-mcp-server");
  });

  // frameFailureKind is only ever called by deriveSpec once recognizeFrame has already
  // returned undefined for the same statements, so a module that satisfies every element this
  // function checks can never reach it through that path — recognizeFrame would have recognized
  // it first. Calling it directly on a fully valid frame is synthetic, not a corpus shape, but
  // it is what proves the function is total (always returns a string, never falls off the end)
  // rather than merely "total for the shapes seen so far".
  it("falls back to frame:unrecognized for a module its own checks cannot fault", () => {
    expect(frameFailureKind(parseModule(FRAME))).toBe("frame:unrecognized");
  });
});
