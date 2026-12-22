/** The rest-kit registrar factories: which helper they are built over. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  bareKeyedProps,
  callTo,
  constDecl,
  identName,
  isIdent,
  isShorthandProperty,
  objectExpressionProperties,
  stringLit,
} from "../../read.ts";
import { WRITE_REGISTRAR } from "../consent.ts";

/**
 * The inverse of src/emit/server/tools-rest.ts's `renderRestKitTools` — recovers the
 * `makeRestToolRegistrar` factory's fields (`recognizeRestRegistrar`) and every
 * `<registrar>(...)` call's declared spec fields (`recognizeRestTools`), as two SEPARATE exports
 * rather than one. `ToolFields` is the same type tools-hand.ts's recognizer produces: `method`
 * and `body` are omitted for an arity-4 call (always a `GET`) and recovered from the arity-5
 * call's own 5th argument otherwise — see `recognizeOneCall` and `recognizeInitFn`.
 *
 * The split exists because the two halves have different claiming rules, and collapsing them
 * into one function's return value would hide that. The factory is WIRING, not a registration —
 * the rest-kit analogue of `createZodToolRegistrar(...)`, which `recognizeFrame` already claims
 * unconditionally as one of its five wiring elements, regardless of whether tool recognition
 * later succeeds (see server/index.ts). `recognizeRestRegistrar` claims the factory the moment
 * its own four-key shape is recognized, independent of what the calls do. `recognizeRestTools`
 * stays strictly all-or-nothing over the calls, matching `recognizeTools`: one unrecognized call
 * and it claims none of them.
 *
 * This is safe — it changes only which HISTOGRAM BUCKET an unrecognized module reports, never
 * the outcome — because the unrecognized calls still stay unclaimed either way, so the totality
 * rule still blocks the connector and no spec is ever produced from a partial call set. Without
 * the split, `circleci`, `github-actions` and `pagerduty` (each of which mixes bare `reg(...)`
 * calls and a query-branch call among their `register<X>Tool(...)` calls — both out of this
 * plan's scope) would keep reporting `const-call:makeRestToolRegistrar` as their blocker: a
 * false claim that the factory recognizer does not exist, pointed the other way — sending a
 * future maintainer to build one that is already here.
 */
type Factory = {
  readonly statement: AstNode;
  readonly registrar: string;
  readonly serviceLabel: string;
  readonly tokenEnv: string;
  readonly fetchLocal: string;
};

/**
 * `const <registrar> = makeRestToolRegistrar({ registrar: reg, tokenEnv: "...", serviceLabel:
 * "...", fetch: <local> });` — checked key-for-key against renderRestKitTools's factory
 * literal: exactly these four keys, in this order (the emitter never writes them any other
 * way), `registrar` bound to the literal identifier `reg` (wiring() in server/index.ts always
 * names it that, for both hand-rolled and rest-kit), and `fetch` an identifier — the read
 * helper's own name, recovered here as `fetchLocal`. A fifth key, a reordering, or a
 * `registrar` bound to anything but `reg` is a shape the emitter cannot produce and is
 * rejected wholesale, not merely ignored.
 *
 * Each key must also be written BARE, which is why the properties are read through
 * `bareKeyedProps`. `renderRestKitTools` writes all four as identifiers, and the underlying parse
 * resolves `{ "fetch": … }` to the same `key` as `{ fetch: … }` — so the quoted spelling recovered
 * the identical four fields and re-emitted the bare form: different bytes, an unchanged spec,
 * invisible to the since-retired `diff:golden`, to the round trip and to the totality rule alike.
 * See `Prop.bareKey` (src/derive/read.ts) for why formatting does not close this.
 */
function recognizeFactory(statement: AstNode, write = false): Factory | undefined {
  const decl = constDecl(statement);
  if (decl === undefined) return undefined;
  const args = callTo(decl.init, write ? "makeRestWriteToolRegistrar" : "makeRestToolRegistrar", 1);
  if (args === undefined) return undefined;

  const props = bareKeyedProps(args[0]);
  if (props?.length !== 4) return undefined;

  const registrarProp = props[0];
  const tokenEnvProp = props[1];
  const serviceLabelProp = props[2];
  const fetchProp = props[3];
  if (
    registrarProp === undefined ||
    tokenEnvProp === undefined ||
    serviceLabelProp === undefined ||
    fetchProp === undefined
  ) {
    return undefined;
  }
  if (write) {
    // `registerWriteTool,` — the SHORTHAND `renderRestKitTools` writes, which Babel parses to the
    // same key and value as the longhand `registerWriteTool: registerWriteTool`.
    const first = objectExpressionProperties(args[0])?.[0];
    if (registrarProp.key !== WRITE_REGISTRAR || !isShorthandProperty(first)) return undefined;
  } else if (registrarProp.key !== "registrar" || !isIdent(registrarProp.value, "reg")) {
    return undefined;
  }

  if (tokenEnvProp.key !== "tokenEnv") return undefined;
  const tokenEnv = stringLit(tokenEnvProp.value);
  if (tokenEnv === undefined) return undefined;

  if (serviceLabelProp.key !== "serviceLabel") return undefined;
  const serviceLabel = stringLit(serviceLabelProp.value);
  if (serviceLabel === undefined) return undefined;

  if (fetchProp.key !== "fetch") return undefined;
  const fetchLocal = identName(fetchProp.value);
  if (fetchLocal === undefined) return undefined;

  return { statement, registrar: decl.name, serviceLabel, tokenEnv, fetchLocal };
}

export type RestRegistrarFields = {
  readonly registrar: string;
  readonly serviceLabel: string;
  readonly tokenEnv: string;
  readonly fetchLocal: string;
};

/**
 * The `makeRestToolRegistrar` factory const — WIRING, claimed the moment its own four-key shape
 * is recognized (see `recognizeFactory`), independent of whether any `<registrar>(...)` call
 * later recognizes. See this module's header for why that independence is deliberate.
 *
 * Two factories is not a shape the emitter writes (`renderRestKitTools` emits exactly one), so
 * the first match is taken; a module with two would leave the second one's own statement
 * unclaimed and reported by the totality rule, same as any other unmodeled statement.
 */
export function recognizeRestRegistrar(
  statements: readonly AstNode[],
  claims: ClaimSet,
): RestRegistrarFields | undefined {
  const factory = statements
    .map((statement) => recognizeFactory(statement))
    .find((f): f is Factory => f !== undefined);
  if (factory === undefined) return undefined;

  claims.claim(factory.statement, "rest-factory");
  return {
    registrar: factory.registrar,
    serviceLabel: factory.serviceLabel,
    tokenEnv: factory.tokenEnv,
    fetchLocal: factory.fetchLocal,
  };
}

/**
 * The servers target's second factory, `const register<Title>WriteTool =
 * makeRestWriteToolRegistrar({ registerWriteTool, tokenEnv, serviceLabel, fetch })` — the write
 * twin `renderRestKitTools` builds over the consent registrar. Wiring like the read factory, and
 * claimed on the same terms; the caller holds its three fields against the read factory's, since
 * the emitter writes both from the same spec fields.
 */
export function recognizeRestWriteRegistrar(
  statements: readonly AstNode[],
  claims: ClaimSet,
): RestRegistrarFields | undefined {
  const factory = statements
    .map((statement) => recognizeFactory(statement, true))
    .find((f): f is Factory => f !== undefined);
  if (factory === undefined) return undefined;

  claims.claim(factory.statement, "rest-write-factory");
  return {
    registrar: factory.registrar,
    serviceLabel: factory.serviceLabel,
    tokenEnv: factory.tokenEnv,
    fetchLocal: factory.fetchLocal,
  };
}
