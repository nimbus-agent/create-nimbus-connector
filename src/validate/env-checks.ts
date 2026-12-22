/** Env accessors: that each one and each reference to one is real. */

import {
  type ConnectorSpec,
  type EnvSpec,
  emitsReadHelper,
  emitsWriteHelper,
  envRefNames,
  parsePathTemplate,
} from "../spec.ts";

/**
 * Whether the entry's accessor emits a `throw new Error(…)`, and so references BOTH `Error` and
 * `undefined` — the guard's own `=== undefined` test sits on the same line as the throw it gates.
 *
 * `renderBasic` and `renderTokenFunction` (src/emit/server/env.ts) always throw: the first guards
 * every var unconditionally, the second on a non-2xx token response and on a response carrying no
 * `access_token`, neither of which `default` suppresses. Every other branch throws exactly when
 * `guardLines` emits, and the second line below is that function's condition.
 */
function emitsThrow(e: EnvSpec): boolean {
  if (e.auth === "basic" || e.auth === "client-credentials") return true;
  return e.default === undefined && (e.required || e.auth !== undefined);
}

/**
 * The names an env entry's OWN accessor body references — which is exactly the set a `binding`
 * declared in that body can shadow.
 *
 * `readLines` (src/emit/server/env.ts) emits `const <binding> = …` INSIDE an accessor whose body
 * also names module-scope declarations and globals, and nothing checked the two against each
 * other. The same complaint `checkRowsIdentifier` (`tool-checks.ts`) answers, one field over.
 *
 * **Entry-scoped, and that is the whole design.** The obvious fix — checking `bindings` against
 * the `seen` map the way `rows` is checked — was measured and rejected: it refuses `grafana`,
 * `sentry`, `zzscratch` and `zzstandalonehand` (`bindings: ["u"]`, and `u` is reserved for the
 * conditional-query branch's URL const) and `zendesk` (`bindings: ["email", "token"]` on a
 * **basic** entry, where nothing named `token` is emitted at all). Two of those five are
 * byte-locked. A binding is function-scoped to one accessor, so the only names it can collide
 * with are the ones THAT accessor's own body mentions; every other module-scope name is merely
 * shadowed, harmlessly, in a body that never reads it.
 *
 * Derived from the emitter branch by branch, then measured: every name below was compiled as a
 * binding in every entry shape that reaches it, under `tsc --strict`. The failures, by branch —
 *
 *   process              TS7022 + TS2448, every branch (`const process = process.env[…]`)
 *   Error                TS2351 `new Error(…)` on a string
 *   undefined            compiles CLEAN and breaks at runtime: the guard becomes
 *                        `if (undefined === undefined || …)`, comparing the const with itself, so
 *                        the accessor throws "X is not set" even when X is set — confirmed by
 *                        running the emitted accessor, not by reading it
 *   trimTrailingSlash    TS2349, `return trimTrailingSlash(trimTrailingSlash)`
 *   encodeBasicAuthHeader TS2349
 *   cachedToken          TS2448 + TS2588 (read on the line above, then assigned)
 *   tokenExpiresAt       TS2448 + TS2588
 *   body res text parsed ttl   TS2451, a second `const` of a name the same block declares
 *   Date URLSearchParams fetch String JSON Math Number   TS2339/TS2349/TS2351 on a shadowed global
 *
 * `token` is deliberately ABSENT, against the finding that prompted this check. It is the name
 * `renderTokenFunction` gives the enclosing function, and that function's body never calls it —
 * only the wrapper accessor below it does, from a different scope. `bindings: ["token"]` on a
 * client-credentials entry compiles clean, so refusing it would need a reason that is not true.
 * The reproduction that named it, `["token", "cachedToken"]`, fails on the second name.
 */
export function accessorReferences(e: EnvSpec): string[] {
  // readLines emits `process.env[…]` in every branch there is.
  const names = ["process"];
  if (emitsThrow(e)) names.push("Error", "undefined");
  // `transformed()` is reached only from the plain return path, and EnvSchema already refuses
  // `transform` beside any `auth` — so this field alone implies the branch that calls it.
  if (e.transform === "trimTrailingSlashFn") names.push("trimTrailingSlash");
  if (e.auth === "basic" || (e.auth === "client-credentials" && e.credentialsIn === "basic")) {
    names.push("encodeBasicAuthHeader");
  }
  if (e.auth === "client-credentials") {
    // renderTokenFunction's body, in emission order: the cache check, the form body, the
    // request, the response, the parse, the ttl computation.
    names.push(
      "cachedToken",
      "tokenExpiresAt",
      "Date",
      "URLSearchParams",
      "body",
      "fetch",
      "res",
      "text",
      "String",
      "JSON",
      "parsed",
      "Math",
      "ttl",
      "Number",
    );
  }
  return names;
}

/** A binding may shadow anything except what the accessor it is declared in already reads. */
export function checkEnvBindings(spec: ConnectorSpec): void {
  for (const e of spec.env) {
    if (e.bindings === undefined) continue;
    const referenced = new Set(accessorReferences(e));
    for (const b of e.bindings) {
      if (!referenced.has(b)) continue;
      throw new Error(
        `Identifier collision: env accessor "${e.local}" declares "const ${b}" for ` +
          `${e.vars.join(", ")}, and its own body already references "${b}" — the declaration ` +
          `shadows it for the rest of the accessor. Rename the "bindings" entry. (This is scoped ` +
          `to THIS entry's shape: another entry, or this one with different "auth"/"transform", ` +
          `may use "${b}" freely, because each accessor is its own function scope.)`,
      );
    }
  }
}

/**
 * Every env accessor must be called by something the spec declares.
 *
 * The emitter declares one module-scope function per env entry, whether or not anything calls it,
 * and nimbus-mcp-servers' `bun run check` refuses an uncalled one twice over — Biome's
 * `noUnusedVariables` and `tsc`'s `noUnusedLocals` (TS6133). Found by `bun run acceptance` on
 * 2026-12-03: the zzauth fixture declared three accessors and its fetch helper called one. So it is
 * refused here, naming the accessor, rather than in the author's lint output.
 *
 * The callers are exactly the places the emitter rewrites into a call: `fetchHelper.headers`, a
 * `${env.X}` in the fetch helper's base or an inline header (when a fetch helper is emitted at
 * all), and a `${env.X}` in a tool's path, guard path or before-state path. rest-kit is exempt:
 * it emits no env accessors at all — the registrar resolves its one credential itself.
 */
export function validateEnvAccessorsUsed(spec: ConnectorSpec): void {
  if (spec.style === "rest-kit") return;
  const used = new Set([...fetchHelperEnvCalls(spec), ...toolPathEnvCalls(spec)]);
  for (const e of spec.env) {
    if (used.has(e.local)) continue;
    throw new Error(
      `Env accessor "${e.local}" (for ${e.vars.join(", ")}) is never called: no fetchHelper.headers, ` +
        `\${env.${e.local}} in the fetch helper's base or inline headers, or tool path names it. ` +
        "The generated connector would declare an unused function, which nimbus-mcp-servers' lint " +
        "and typecheck refuse. Reference it, or remove the env entry.",
    );
  }
}

/**
 * The env accessors the fetch helper calls. Its references count only when a helper is emitted —
 * asked of the two spec-language predicates renderReadHelper and renderWriteHelper themselves
 * decide by. An all-stub spec emits none, so its headers accessor and any ${env.X} in its base or
 * inline headers would call nothing. `consent` is left false: the one helper it adds (a
 * before-state read) implies a write tool, and a write tool already emits the write helper.
 */
function fetchHelperEnvCalls(spec: ConnectorSpec): string[] {
  if (spec.fetchHelper === undefined) return [];
  if (!emitsReadHelper(spec) && !emitsWriteHelper(spec)) return [];
  const names: string[] = [];
  if (spec.fetchHelper.headers !== undefined) names.push(spec.fetchHelper.headers);
  const templates = [spec.fetchHelper.base, ...Object.values(spec.fetchHelper.inlineHeaders ?? {})];
  for (const t of templates) names.push(...envRefNames(t));
  return names;
}

/** The env accessors a tool's path, guard paths or before-state path call. */
function toolPathEnvCalls(spec: ConnectorSpec): string[] {
  const names: string[] = [];
  for (const t of spec.tools) {
    const paths = [t.path, ...(t.pathWhen ?? []).map((g) => g.path), t.preState?.path];
    for (const path of paths) {
      if (path === undefined) continue;
      for (const seg of parsePathTemplate(path)) if (seg.kind === "env") names.push(seg.name);
    }
  }
  return names;
}

/**
 * A `${env.X}` in the fetch helper must name an env accessor the spec declares.
 *
 * The gap this closes: `resolveEnvRefs` (src/emit/server/fetch-helper.ts) rewrites `${env.X}` to
 * `${X()}` unconditionally — it resolves the SHAPE and never asks whether the name exists. A base
 * of `https://${env.nosuch}` therefore emits a call to an undeclared function, so the generated
 * package fails its own `tsc` with TS2304 and the spec author learns about it from a compiler
 * error in emitted code rather than from the validator. `validateEnvSegment` has asked exactly
 * this question of tool *paths* since Stage A; the fetch helper was simply never asked.
 *
 * **Here rather than in `FetchHelperSchema`, because the question spans two fields.** A zod
 * refinement on `fetchHelper` cannot see `spec.env`, which is why this is the validator's job and
 * not the schema's — the same division `validateEnvSegment` and the identifier-collision rules
 * already sit on.
 *
 * **Only the reference's TARGET is checked here.** Whether a value may mix text with a reference
 * at all is `FetchHelperSchema`'s `superRefine` (see `isEnvRefHeaderValue`), which rejects
 * `"Token ${env.org}"` at parse time — earlier than this, with a better message, and using the
 * emitter's own predicate. Restating that check here would produce two rejections for one mistake
 * and put a third copy of the pattern in the tree; `envRefNames` is imported for the same reason.
 *
 * rest-kit is exempt because it cannot reach here with a reference at all: `ConnectorSpecSchema`
 * already refuses `${env.` anywhere in a rest-kit `fetchHelper`, the registrar resolving the
 * single credential itself. The guard is a cheap statement of that, not a second rule.
 */
export function validateFetchHelperEnvRefs(spec: ConnectorSpec): void {
  if (spec.style === "rest-kit") return;

  const declared = new Set(spec.env.map((e) => e.local));
  // The tail that names what the author could have meant, since the fix is almost always one of
  // the locals already in the spec. Built once, outside the loop and outside the message, rather
  // than as a conditional nested inside the template — the two spellings read the same and only
  // one of them survives being edited.
  const known = spec.env.map((e) => `"${e.local}"`).join(", ");
  const declaredNote =
    known === "" ? " (the spec declares no env entries)" : ` — declared: ${known}`;

  const check = (where: string, template: string): void => {
    for (const name of envRefNames(template)) {
      if (declared.has(name)) continue;
      throw new Error(
        `${where} references "\${env.${name}}", but no env entry declares local "${name}"` +
          `${declaredNote}. ` +
          "The emitter rewrites it to a call, so the generated connector would not compile.",
      );
    }
  };

  if (spec.fetchHelper === undefined) return;
  check("The fetch helper's base", spec.fetchHelper.base);
  for (const [header, value] of Object.entries(spec.fetchHelper.inlineHeaders ?? {})) {
    check(`Inline header ${JSON.stringify(header)}`, value);
  }
}
