/**
 * The servers target's two files: `src/server.ts`, the bootstrap, and `src/tools.ts`, the tool
 * surface — the inverse of src/emit/server/bootstrap.ts and `emitTools` (src/emit/server/index.ts).
 *
 * The bootstrap is read whole and claimed by nobody: it is all-or-nothing, a fixed statement list
 * this generator writes one way per entry shape, so it either matches statement for statement or
 * the module blocks. That IS the totality rule for `server.ts`, applied by construction rather
 * than through a claim set, because nothing in it is spec-shaped except the two names it carries
 * — the connector id and the register function's name, both returned.
 *
 * `tools.ts` is where every recognizer downstream reads, exactly as it used to read the
 * single-file `server.ts`: `recognizeServersFrame` builds the same `Frame` the single-file frame
 * recognizers build, so env, fetch-helper and tool recognition do not know which layout they are
 * reading. The register function is SPLICED, never claimed — the rule frame.ts states — so the
 * registrations inside it are walked by the totality rule like any module-scope statement.
 */
import type { AstNode } from "../ast.ts";
import type { ClaimSet } from "../claims.ts";
import {
  arrayElements,
  arrowFn,
  asExpression,
  awaited,
  bareKeyedProps,
  blockBody,
  callTo,
  constDecl,
  destructuredConstDecl,
  exportedDeclaration,
  expressionOf,
  functionBody,
  functionName,
  functionParams,
  identTypeAnnotation,
  importNames,
  importSource,
  isAsyncFunction,
  isBareType,
  isIdent,
  isTypeOnlyImport,
  stringLit,
  typeAnnotationName,
} from "../read.ts";
import { isConsentImport, isWriteRegistrarAttempt, writeRegistrarKinds } from "./consent.ts";
import type { Frame, FrameStyle } from "./frame.ts";
import { isRegistrarConst, namedRegistrarBody } from "./index.ts";

/** The emitter's exact specifiers (src/emit/server/bootstrap.ts and src/emit/server/index.ts). */
const RUN_READ_ONLY = "../../../shared/run-read-only-mcp-connector.ts";
const CONNECTOR_SERVER = "../../../shared/connector-server.ts";
const MCP_TOOL_KIT = "../../../shared/mcp-tool-kit.ts";
const REST_TOOL_KIT = "../../../shared/rest-tool-kit.ts";
const TOOLS = "./tools.ts";

/**
 * The server parameter's annotation, compared as whitespace-collapsed TEXT. It is a structural
 * type literal (`emitTools` writes exactly this one), and reading it node by node would pin the
 * same thing at five times the length; the text is what the emitter writes and what it re-emits.
 */
const SERVER_PARAM_TYPE = "{ tool: (...args: never) => unknown }";

/** The same parameter on a connector with a write tool, which hands the server to the consent registrar uncast. */
const CONSENT_SERVER_PARAM_TYPE = `ConsentServer & ${SERVER_PARAM_TYPE}`;

export type BootstrapEntry = "read-only" | "connector-server";

export type Bootstrap = {
  /** The connector id, from the `"nimbus-<name>"` literal. */
  readonly name: string;
  /** The register function's name, as `server.ts` imports and calls it. */
  readonly register: string;
  readonly entry: BootstrapEntry;
  /**
   * read-only-kit only: whether the runner's callback hands the server on as a second argument —
   * `(reg, server) => register(reg, server)`, which the emitter writes exactly when the connector
   * has a write tool to build a consent registrar for. Always false on the connector-server entry,
   * whose register function takes the server as its only argument either way.
   */
  readonly passesServer: boolean;
};

/** `import { <name> } from "<source>";` — one value specifier, not renamed, not type-only. */
function soleValueImport(node: AstNode | undefined, source: string): string | undefined {
  if (importSource(node) !== source || isTypeOnlyImport(node)) return undefined;
  const names = importNames(node);
  const only = names?.length === 1 ? names[0] : undefined;
  if (only === undefined || only.isType || only.imported !== only.local) return undefined;
  return only.local;
}

/** `"nimbus-<name>"` -> `<name>`. */
function connectorName(node: AstNode | undefined): string | undefined {
  const full = stringLit(node);
  if (!full?.startsWith("nimbus-")) return undefined;
  const name = full.slice("nimbus-".length);
  return name === "" ? undefined : name;
}

/**
 * `await runReadOnlyMcpConnector("nimbus-<name>", (reg) => <register>(reg));` -> `<name>`, or the
 * write-tool form `(reg, server) => <register>(reg, server)`, which hands the server on.
 *
 * Every part pinned: the await, arity 2, the literal, a non-async `(reg)` or `(reg, server)`
 * parameter list, and a body that is exactly one call to the imported register function passing
 * the same parameters in order — as the expression body the emitter writes, or as a block holding
 * that one call and nothing else, `(reg) => { <register>(reg); }`, which is how 45 of
 * nimbus-mcp-servers' connectors write it (measured 2026-12-08 at `24ae1f0`). The block form is a
 * case-2 read (docs/GLOSSARY.md): the call is the same call, so every field is recovered alike, and
 * re-emitting writes the expression body.
 */
function readOnlyStart(
  node: AstNode | undefined,
  register: string,
): { name: string; passesServer: boolean } | undefined {
  const args = callTo(awaited(expressionOf(node)), "runReadOnlyMcpConnector", 2);
  if (args === undefined) return undefined;
  const name = connectorName(args[0]);
  const arrow = arrowFn(args[1]);
  if (name === undefined || arrow === undefined) return undefined;
  if (arrow.isAsync) return undefined;
  const params = arrow.params.length === 1 ? ["reg"] : ["reg", "server"];
  if (arrow.params.length !== params.length) return undefined;
  if (!params.every((p, i) => isIdent(arrow.params[i], p))) return undefined;
  const block = arrow.isBlock ? blockBody(arrow.body) : undefined;
  if (arrow.isBlock && block?.length !== 1) return undefined;
  const call = block === undefined ? arrow.body : expressionOf(block[0]);
  const inner = callTo(call, register, params.length);
  if (inner === undefined || !params.every((p, i) => isIdent(inner[i], p))) return undefined;
  return { name, passesServer: params.length === 2 };
}

/**
 * `const { server, start } = createConnectorServer({ name: "nimbus-<name>", version: "0.1.0" });`
 * -> `<name>` and the local the server is bound to. The two properties, in that order and
 * bare-keyed, with the version literal pinned, for the reason the single-file `new McpServer({...})`
 * reader gives (server/index.ts).
 *
 * `server` may be renamed — `{ server: mcp, start }`, which 13 of nimbus-mcp-servers' connectors
 * write (measured 2026-12-08 at `24ae1f0`). That is a case-2 read (docs/GLOSSARY.md): the local is
 * only passed to the register call, which `isRegisterCall` holds to it, so no field depends on the
 * name, and re-emitting writes `server`. `start` is never renamed in the corpus and stays pinned.
 */
function connectorServerConst(
  node: AstNode | undefined,
): { name: string; server: string } | undefined {
  const decl = destructuredConstDecl(node);
  const [server, start] = decl?.bindings ?? [];
  if (decl?.bindings.length !== 2 || server?.key !== "server") return undefined;
  if (start?.key !== "start" || start.local !== "start") return undefined;
  const args = callTo(decl.init, "createConnectorServer", 1);
  const props = bareKeyedProps(args?.[0]);
  if (props?.length !== 2) return undefined;
  const [nameProp, versionProp] = props;
  if (nameProp?.key !== "name" || versionProp?.key !== "version") return undefined;
  if (stringLit(versionProp.value) !== "0.1.0") return undefined;
  const name = connectorName(nameProp.value);
  return name === undefined ? undefined : { name, server: server.local };
}

/** `<register>(<server>);` — not awaited, one argument, the local the server was bound to. */
function isRegisterCall(node: AstNode | undefined, register: string, server: string): boolean {
  const args = callTo(expressionOf(node), register, 1);
  return args !== undefined && isIdent(args[0], server);
}

/** `await start();` */
function isStart(node: AstNode | undefined): boolean {
  return callTo(awaited(expressionOf(node)), "start", 0) !== undefined;
}

/**
 * The bootstrap, statement for statement, or undefined. The statement COUNT is pinned with the
 * statements themselves: one more statement of any kind is a module this generator did not write,
 * and nothing here would otherwise notice it.
 */
export function recognizeBootstrap(statements: readonly AstNode[]): Bootstrap | undefined {
  const register = soleValueImport(statements[1], TOOLS);
  if (register === undefined) return undefined;

  if (statements.length === 3 && soleValueImport(statements[0], RUN_READ_ONLY) !== undefined) {
    if (soleValueImport(statements[0], RUN_READ_ONLY) !== "runReadOnlyMcpConnector") {
      return undefined;
    }
    const start = readOnlyStart(statements[2], register);
    return start === undefined ? undefined : { ...start, register, entry: "read-only" };
  }

  if (statements.length !== 5) return undefined;
  if (soleValueImport(statements[0], CONNECTOR_SERVER) !== "createConnectorServer") {
    return undefined;
  }
  const server = connectorServerConst(statements[2]);
  if (server === undefined || !isRegisterCall(statements[3], register, server.server)) {
    return undefined;
  }
  if (!isStart(statements[4])) return undefined;
  return { name: server.name, register, entry: "connector-server", passesServer: false };
}

/** The histogram label for a `server.ts` that is not a bootstrap. Never used to claim. */
export function bootstrapFailureKind(statements: readonly AstNode[]): string {
  const entryImport = statements.some(
    (s) => importSource(s) === RUN_READ_ONLY || importSource(s) === CONNECTOR_SERVER,
  );
  return entryImport ? "bootstrap:unrecognized" : "bootstrap:no-entry-import";
}

/** `<ID>_TOOL_NAMES`, mirroring `toolNamesConst` (src/emit/server/bootstrap.ts) from the id. */
export function toolNamesConstFor(name: string): string {
  return `${name.toUpperCase().replaceAll("-", "_")}_TOOL_NAMES`;
}

/**
 * `export const <ID>_TOOL_NAMES = ["a", "b"] as const;` -> the names, in order. The `as const`
 * and every element being a plain string literal are pinned; the caller cross-checks the list
 * against the tools actually recognized, so a list that drifted from the registrations blocks.
 */
function toolNamesList(node: AstNode | undefined, constName: string): string[] | undefined {
  const decl = constDecl(exportedDeclaration(node));
  if (decl?.name !== constName) return undefined;
  const as = asExpression(decl.init);
  if (as === undefined || typeAnnotationName(as.typeAnnotation) !== "const") return undefined;
  const elements = arrayElements(as.expression);
  if (elements === undefined) return undefined;
  const names: string[] = [];
  for (const element of elements) {
    const name = stringLit(element);
    if (name === undefined) return undefined;
    names.push(name);
  }
  return names;
}

/**
 * What a register function's opening yields: the statements the frame claims (the registrar
 * consts), the body it splices, the consent registrar's scope kinds when there is one, and whether
 * the plain registrar is built at all. A refusal names the element that refused.
 */
type RegisterFn =
  | {
      readonly claims: readonly AstNode[];
      readonly body: readonly AstNode[];
      readonly kinds: readonly string[] | undefined;
      readonly readRegistrar: boolean;
    }
  | { readonly refused: string };

const SIGNATURE = { refused: "frame:register-signature" } as const;
const WRITE_REGISTRAR = { refused: "frame:write-registrar" } as const;

/**
 * The consent registrar at `node`, or the refusal for its absence. A const that IS a
 * `createWriteToolRegistrar(...)` call in another form is `frame:write-registrar`; no such const at
 * all is the signature's fault — the parameter promised one.
 */
function consentRegistrar(
  node: AstNode | undefined,
  name: string,
  cast: boolean,
): { kinds: string[] } | { refused: string } {
  const kinds = writeRegistrarKinds(node, name, cast);
  if (kinds !== undefined) return { kinds };
  return isWriteRegistrarAttempt(node) ? WRITE_REGISTRAR : SIGNATURE;
}

/**
 * `export function <register>(server: [ConsentServer & ]{ tool: (...args: never) => unknown }):
 * void { [const reg = createZodToolRegistrar(createRegisterSimpleTool(server));] [const
 * registerWriteTool = createWriteToolRegistrar(server, {…});] … }`.
 *
 * The `ConsentServer & ` prefix and the consent registrar come together or not at all — the emitter
 * writes the intersection exactly when it builds the registrar (src/emit/server/index.ts's
 * `renderToolSurface`). `reg` is optional only beside a consent registrar: a connector whose every
 * tool is a write builds none, and a connector with neither registers nothing.
 */
function connectorServerRegistrar(node: AstNode, bootstrap: Bootstrap, source: string): RegisterFn {
  const decl = exportedDeclaration(node);
  if (functionName(decl) !== bootstrap.register || isAsyncFunction(decl)) return SIGNATURE;
  const params = functionParams(decl);
  if (params?.length !== 1 || !isIdent(params[0], "server")) return SIGNATURE;
  const type = identTypeAnnotation(params[0]);
  if (type?.start === null || type?.end === null || type === undefined) return SIGNATURE;
  const text = source.slice(type.start, type.end).replaceAll(/\s+/g, " ");
  if (text !== SERVER_PARAM_TYPE && text !== CONSENT_SERVER_PARAM_TYPE) return SIGNATURE;
  const body = functionBody(decl);
  if (body === undefined) return SIGNATURE;

  const first = body[0];
  const readRegistrar =
    first !== undefined && constDecl(first)?.name === "reg" && isRegistrarConst(first, "server");
  const claims: AstNode[] = readRegistrar ? [first] : [];
  const next = body[claims.length];
  if (text === SERVER_PARAM_TYPE) {
    // A write registrar under the plain type is a signature this emitter never pairs with one.
    if (!readRegistrar || isWriteRegistrarAttempt(next)) return SIGNATURE;
    return { claims, body, kinds: undefined, readRegistrar };
  }
  const consent = consentRegistrar(next, bootstrap.name, false);
  if ("refused" in consent) return consent;
  return { claims: [...claims, next!], body, kinds: consent.kinds, readRegistrar };
}

/**
 * read-only-kit's register function: `(reg: ZodToolRegistrar)` (namedRegistrarBody), or — when the
 * bootstrap hands the server on — `(reg | _reg: ZodToolRegistrar, server: unknown)` opening with
 * the consent registrar, the server cast because the runner types it `unknown`. `_reg` is the
 * emitter's name for a registrar no tool uses, which it writes for a connector whose every tool is
 * a write.
 */
function readOnlyRegistrar(node: AstNode, bootstrap: Bootstrap): RegisterFn {
  if (!bootstrap.passesServer) {
    const body = namedRegistrarBody(node, bootstrap.register);
    return body === undefined
      ? SIGNATURE
      : { claims: [], body, kinds: undefined, readRegistrar: true };
  }
  const decl = exportedDeclaration(node);
  if (functionName(decl) !== bootstrap.register || isAsyncFunction(decl)) return SIGNATURE;
  const params = functionParams(decl);
  if (params?.length !== 2) return SIGNATURE;
  const readRegistrar = isIdent(params[0], "reg");
  if (!readRegistrar && !isIdent(params[0], "_reg")) return SIGNATURE;
  if (!isBareType(identTypeAnnotation(params[0]), "ZodToolRegistrar")) return SIGNATURE;
  if (!isIdent(params[1], "server")) return SIGNATURE;
  if (!isBareType(identTypeAnnotation(params[1]), "unknown")) return SIGNATURE;
  const body = functionBody(decl);
  if (body === undefined) return SIGNATURE;
  const consent = consentRegistrar(body[0], bootstrap.name, true);
  if ("refused" in consent) return consent;
  return { claims: [body[0]!], body, kinds: consent.kinds, readRegistrar };
}

/** `import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";` */
function isRegistrarTypeImport(node: AstNode): boolean {
  if (importSource(node) !== RUN_READ_ONLY || !isTypeOnlyImport(node)) return false;
  const names = importNames(node);
  return names?.length === 1 && names[0]?.imported === "ZodToolRegistrar";
}

/** The two package imports a `tools.ts` frame owns: zod, and the shared tool kit. */
function isToolsFrameImport(node: AstNode): boolean {
  const source = importSource(node);
  return source === "zod" || source === MCP_TOOL_KIT;
}

export type ServersFrame = Frame & {
  /** `<ID>_TOOL_NAMES`' own list, which `deriveSpec` holds against the recognized tools. */
  readonly toolNames: readonly string[];
};

/**
 * Whether `tools.ts` binds `name` as an exported const — used ONLY to tell two refusals apart:
 * an arrow-bound register function is a different fault from a missing one.
 */
function exportsConst(statements: readonly AstNode[], name: string): boolean {
  return statements.some((s) => constDecl(exportedDeclaration(s))?.name === name);
}

type FrameRefusal = { readonly refused: string };

/** The one exported `function <register>` declaration, or why there is none. */
function registerDeclaration(
  statements: readonly AstNode[],
  bootstrap: Bootstrap,
): AstNode | FrameRefusal {
  const declarations = statements.filter(
    (s) => functionName(exportedDeclaration(s)) === bootstrap.register,
  );
  const declaration = declarations.length === 1 ? declarations[0] : undefined;
  if (declaration !== undefined) return declaration;
  return {
    refused: exportsConst(statements, bootstrap.register)
      ? "frame:registrar-not-a-declaration"
      : "frame:no-register-export",
  };
}

/** The one `<ID>_TOOL_NAMES` statement and the names it lists. */
function toolNamesStatement(
  statements: readonly AstNode[],
  bootstrap: Bootstrap,
): { node: AstNode; names: NonNullable<ReturnType<typeof toolNamesList>> } | FrameRefusal {
  const namesConst = toolNamesConstFor(bootstrap.name);
  const namesNodes = statements.filter((s) => toolNamesList(s, namesConst) !== undefined);
  const namesNode = namesNodes.length === 1 ? namesNodes[0] : undefined;
  const toolNames = toolNamesList(namesNode, namesConst);
  if (namesNode === undefined || toolNames === undefined) {
    return { refused: "frame:no-tool-names" };
  }
  return { node: namesNode, names: toolNames };
}

/**
 * The frame's style, from the import that sets it, and that import to claim: read-only-kit needs
 * its registrar type import; otherwise the rest-kit import, when present, makes it rest-kit.
 */
function frameStyleOf(
  statements: readonly AstNode[],
  readOnly: boolean,
): { style: FrameStyle; claims: AstNode[] } | FrameRefusal {
  if (readOnly) {
    const typeImport = statements.find(isRegistrarTypeImport);
    if (typeImport === undefined) return { refused: "frame:no-registrar-type-import" };
    return { style: "read-only-kit", claims: [typeImport] };
  }
  // Exact, as for the other frame imports: a different depth is a module this emitter never
  // writes, so it stays unclaimed and blocks rather than deriving.
  const restImport = statements.find((s) => importSource(s) === REST_TOOL_KIT);
  if (restImport === undefined) return { style: "hand-rolled", claims: [] };
  return { style: "rest-kit", claims: [restImport] };
}

/**
 * `tools.ts` as a `Frame`, or the frame element that refused it.
 *
 * Returns a refusal and claims NOTHING when any element is missing — the all-or-nothing rule the
 * single-file frame recognizers follow (server/index.ts), for the same reason: a partially claimed
 * module reports blockers that read as a spec-language gap when they are a wrong-frame gap.
 */
export function recognizeServersFrame(
  statements: readonly AstNode[],
  claims: ClaimSet,
  bootstrap: Bootstrap,
  source: string,
): ServersFrame | FrameRefusal {
  const declaration = registerDeclaration(statements, bootstrap);
  if ("refused" in declaration) return declaration;

  const toolNames = toolNamesStatement(statements, bootstrap);
  if ("refused" in toolNames) return toolNames;

  const frameClaims: AstNode[] = [toolNames.node, ...statements.filter(isToolsFrameImport)];
  const readOnly = bootstrap.entry === "read-only";
  const registerFn = readOnly
    ? readOnlyRegistrar(declaration, bootstrap)
    : connectorServerRegistrar(declaration, bootstrap, source);
  if ("refused" in registerFn) return registerFn;
  const frameStyle = frameStyleOf(statements, readOnly);
  if ("refused" in frameStyle) return frameStyle;
  const { style } = frameStyle;
  frameClaims.push(...frameStyle.claims);
  // The consent import comes with the consent registrar, in the one form `CONSENT_IMPORT` writes.
  // Required rather than merely claimed when present: a module missing it would derive, and
  // re-emit WITH it.
  if (registerFn.kinds !== undefined) {
    const consentImports = statements.filter(isConsentImport);
    if (consentImports.length !== 1) return { refused: "frame:consent-import" };
    frameClaims.push(...consentImports);
  }
  frameClaims.push(...registerFn.claims);
  const body = registerFn.body;

  claims.claim(frameClaims, "frame");
  // The declaration is replaced by its body, never claimed — see frame.ts.
  const verifyStatements = statements.flatMap((s) => (s === declaration ? body : [s]));
  return {
    name: bootstrap.name,
    style,
    // read-only-kit's recognizers scan only the registrations, as for the single-file wrapper;
    // hand-rolled and rest-kit scan the whole (spliced) module, as they always have.
    toolStatements: readOnly ? body : verifyStatements,
    verifyStatements,
    toolNames: toolNames.names,
    readRegistrar: registerFn.readRegistrar,
    ...(registerFn.kinds === undefined ? {} : { writeScope: { kinds: registerFn.kinds } }),
  };
}
