/** The declarations a write or delete tool must carry. */

import type { z } from "zod";

/** The four per-tool write-safety field names; `writeScope` is the connector's. */
export const WRITE_SAFETY_TOOL_FIELDS = [
  "mutates",
  "recoverable",
  "scopeTarget",
  "preState",
] as const;

/**
 * What a spec draft cannot state about a write, as the placeholders it carries: `--from-openapi`
 * (an OpenAPI document never says) and `--from-connector` on a standalone package (which never
 * emits them) both print these.
 *
 * **Every one of these fails `parseSpec`, and that is the point.** Neither source says what a
 * request mutates, whether it can be undone, or which scope it touches, so the author has to say.
 * A placeholder that PARSED would let a draft be generated and shipped with a made-up mutation
 * id; these cannot. `mutates` fails its dotted-id pattern, `recoverable` is a string where a
 * boolean is required, `scopeTarget.kind` is in no `writeScope.kinds`, `scopeTarget.arg` is no
 * declared arg, and the `writeScope` kind fails the kind pattern.
 * `test/openapi/spec/placeholders.test.ts` pins each of those by parsing the printed spec with its
 * `effect` set, so a loosened schema field cannot quietly make a placeholder valid.
 *
 * `preState` is present on every one, including a write the author will mark `recoverable: true`,
 * which refuses it — so the note says to delete it then. Omitting it instead would let an author
 * who sets `recoverable: false` get a different error than the one naming the missing read.
 */
export const WRITE_SAFETY_PLACEHOLDER = {
  mutates: "TODO: name the mutation as <kind>.<verb>, e.g. item.create",
  recoverable: "TODO: true if the change can be undone, false if not",
  scopeKind: "TODO: a kind listed in writeScope.kinds",
  scopeArg: "TODO: the string argument that names the scope this write touches",
  preStatePath: "TODO: a GET path that reads the state this write changes",
  writeScopeKind: "TODO: name the kind of thing this connector writes, e.g. item",
} as const;

/** `item.create`: a kind, a dot, a verb — the gateway's mutation-id shape. */
export const MUTATION_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
/** A scope kind is one bare lowercase word-ish segment: `item`, `calendar_event`. */
export const SCOPE_KIND = /^[a-z][a-z0-9_]*$/;
export const SCOPE_KIND_MESSAGE =
  "a scope kind must start with a lowercase letter and use only a-z, 0-9 and _";

/** One tool as {@link checkWriteSafety} reads it. */
type WriteSafetyTool = {
  name: string;
  effect: "read" | "write" | "delete";
  args: Record<string, { type: string; optional?: boolean; default?: unknown }>;
  mutates?: string;
  recoverable?: boolean;
  scopeTarget?: { kind: string; arg: string };
  preState?: { path?: string; command?: string[] };
};

type AddWriteSafetyIssue = (path: (string | number)[], message: string) => void;

/**
 * The write-safety rules for ONE tool. A write tool (`effect` other than "read") declares what it
 * mutates, whether that is recoverable, and which argument names the scope it touches; a read
 * tool declares none of it. Both directions are enforced because a field a tool cannot use is one
 * an author will set and then believe — the same stance the `rows`/`maxLimit` check takes.
 *
 * The cross-tool half (kind membership in `writeScope`) lives on the connector schema, which is
 * the only place that sees both. The checks run in this order, each phase a step below.
 */
export function checkWriteSafety(t: WriteSafetyTool, ctx: z.RefinementCtx): void {
  const add: AddWriteSafetyIssue = (path, message) =>
    ctx.addIssue({ code: "custom", path, message });

  if (t.effect === "read") {
    refuseWriteFieldsOnRead(t, add);
    return;
  }
  requireWriteFields(t, add);
  checkPreStateAgainstRecoverable(t, add);
  if (t.scopeTarget !== undefined) checkScopeTargetArg(t, t.scopeTarget.arg, add);
  if (t.preState?.path !== undefined && !t.preState.path.startsWith("/")) {
    add(["preState", "path"], '"preState.path" must start with "/"');
  }
}

/** A read tool mutates nothing, so it may carry none of the write-safety fields. */
function refuseWriteFieldsOnRead(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  for (const field of WRITE_SAFETY_TOOL_FIELDS) {
    if (t[field] !== undefined) {
      add(
        [field],
        `"${field}" is only valid on a tool with "effect" "write" or "delete" — "${t.name}" ` +
          'is "read", so it mutates nothing for the field to describe',
      );
    }
  }
}

/** A write tool must declare its mutation id, its recoverability and its scope. */
function requireWriteFields(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  for (const field of ["mutates", "recoverable", "scopeTarget"] as const) {
    if (t[field] === undefined) {
      add(
        [field],
        `"${field}" is required on a tool with "effect" "${t.effect}" — every write registers ` +
          "through a consent registrar that needs a mutation id, recoverability and a scope",
      );
    }
  }
}

/** `preState` is required exactly when the write is not recoverable. */
function checkPreStateAgainstRecoverable(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  if (t.recoverable === false && t.preState === undefined) {
    add(
      ["preState"],
      '"preState" is required when "recoverable" is false — an unrecoverable write must say ' +
        "how its prior state is read",
    );
  }
  if (t.recoverable === true && t.preState !== undefined) {
    add(
      ["preState"],
      '"preState" is not valid when "recoverable" is true — a recoverable write needs no ' +
        "before-state read",
    );
  }
}

/**
 * `scopeTarget.arg` must be a declared string arg the caller cannot omit: required, or optional
 * with a default.
 */
function checkScopeTargetArg(t: WriteSafetyTool, arg: string, add: AddWriteSafetyIssue): void {
  const declared = Object.hasOwn(t.args, arg) ? t.args[arg] : undefined;
  if (declared === undefined) {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} is not a declared arg of "${t.name}"`,
    );
  } else if (declared.type !== "string") {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} must be a "string" arg, not ` +
        `"${declared.type}" — it names the scope the write touches`,
    );
  } else if (declared.optional === true && declared.default === undefined) {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} is optional with no default, so a ` +
        "caller could omit the very argument the scope check judges — make it required, or give " +
        "it a string default",
    );
  }
}
