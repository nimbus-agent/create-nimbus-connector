/** One operation to one tool, or every reason it cannot be one. */

import { WRITE_SAFETY_PLACEHOLDER, WRITE_SAFETY_TOOL_FIELDS } from "../../spec.ts";
import { type Operation, ReferenceResolutionError, resolveOperationField } from "../document.ts";
import { type OpenApiDocument, OpenApiOperationDetailSchema } from "../schema.ts";
import { claimArgument } from "./arg-names.ts";
import { type Collected, issuesOf, type MappedOperation, note, refuse } from "./collected.ts";
import {
  isOverridden,
  mapParameters,
  mergeParameters,
  queryEntry,
  readOwnParameters,
} from "./parameters.ts";
import { checkPathParameterAgreement, readPathVariables, renderSpecPath } from "./path.ts";
import { mapBody } from "./request-body.ts";
import type { ArgDecl } from "./scalar-schema.ts";

/**
 * One operation, as a tool object plus the notes a human needs to finish it — or every reason it
 * could not be mapped.
 *
 * Resolve only this selected operation's parameters and body against the document root.
 * Responses are never read by the mapper, even when they contain references.
 */
export function mapOperation(op: Operation, doc: OpenApiDocument): MappedOperation {
  const c: Collected = { where: `${op.method} ${op.path}`, refusals: [], notes: [] };

  const detail = OpenApiOperationDetailSchema.safeParse(op.raw);
  if (!detail.success) {
    // listOperations cannot produce this — it parses every operation it lists — but `Operation`
    // is an exported type, so a hand-built one must refuse rather than throw a TypeError.
    refuse(c, "operation-shape", `the operation is not an object (${issuesOf(detail)}).`);
    return { ok: false, refusals: c.refusals };
  }

  const resolveField = (field: unknown, deep = true): unknown => {
    try {
      return resolveOperationField(field, doc, deep);
    } catch (error) {
      if (!(error instanceof ReferenceResolutionError)) throw error;
      return refuse(c, error.kind, `${op.operationId}: ${error.detail}`);
    }
  };
  const ownParameters = resolveField(detail.data.parameters);
  // An overridden entry is replaced in the merge below, so a bad reference inside it is no
  // reason to refuse the operation.
  const pathParameters = op.pathParameters.map((entry) => {
    const parameter = resolveField(entry, false);
    if (parameter === undefined || isOverridden(parameter, ownParameters)) return parameter;
    return resolveField(entry);
  });
  const requestBody = resolveField(detail.data.requestBody);
  if (c.refusals.length > 0) return { ok: false, refusals: c.refusals };

  const variables = readPathVariables(op.path, c);
  const merged = mergeParameters(pathParameters, readOwnParameters(ownParameters, c));
  const parameters = mapParameters(merged, c);
  const properties = mapBody(requestBody, op.method, c);
  // Skipped when the path could not be read: the agreement check compares against the set of
  // variables the template names, and an unreadable template has no such set — only an absence
  // that would be reported as "the template never names it" about parameters that are correct.
  if (variables !== undefined) checkPathParameterAgreement(variables, merged, c);

  const args: Record<string, ArgDecl> = {};
  const owners = new Map<string, string>();
  for (const p of parameters) {
    claimArgument(args, owners, p.slug, `${p.location} parameter "${p.documentName}"`, p.arg, c);
  }
  for (const p of properties) {
    claimArgument(args, owners, p.slug, `body property "${p.documentName}"`, p.arg, c);
  }

  if (c.refusals.length > 0) return { ok: false, refusals: c.refusals };

  if (op.method !== "GET") {
    note(
      c,
      `TODO: this ${op.method} is mapped with no "effect", which means "read" — so the manifest ` +
        'asks for no confirmation before it runs. Set "effect" to "write" or "delete" if it ' +
        "mutates; the document cannot say.",
    );
    const fields = WRITE_SAFETY_TOOL_FIELDS.map((f) => `"${f}"`).join(", ");
    note(
      c,
      `TODO: a write or delete tool must also declare ${fields} ` +
        '(and the connector a "writeScope"), and each is a placeholder here that parseSpec ' +
        'refuses until you replace it. Delete "preState" if the tool is recoverable. If the ' +
        'tool is a read, set no "effect", delete all four, and delete the "writeScope" ' +
        "once no write tool remains.",
    );
  }

  const description = op.summary?.trim() ?? "";
  const query = parameters.filter((p) => p.location === "query").map(queryEntry);
  // The body mapping is emitted whenever the operation has one, even where every argument name
  // already matches its field: it is the only thing that keeps the API's own spelling once a
  // name has been slugified, and one shape is easier to read than two. `renderBodyExpr` emits
  // identical bytes either way for the matching case — an explicit mapping and the default both
  // produce one pair per property, in this order.
  const body = Object.fromEntries(properties.map((p) => [p.slug, p.documentName]));

  const tool: Record<string, unknown> = {
    name: op.operationId,
    ...(description === "" ? {} : { description }),
    path: renderSpecPath(op.path, new Map(parameters.map((p) => [p.documentName, p.slug]))),
    ...(op.method === "GET" ? {} : { method: op.method }),
    ...(op.method === "GET"
      ? {}
      : {
          mutates: WRITE_SAFETY_PLACEHOLDER.mutates,
          recoverable: WRITE_SAFETY_PLACEHOLDER.recoverable,
          scopeTarget: {
            kind: WRITE_SAFETY_PLACEHOLDER.scopeKind,
            arg: WRITE_SAFETY_PLACEHOLDER.scopeArg,
          },
          preState: { path: WRITE_SAFETY_PLACEHOLDER.preStatePath },
        }),
    args,
    ...(query.length === 0 ? {} : { query }),
    ...(properties.length === 0 ? {} : { body }),
  };
  return { ok: true, mapped: { tool, notes: c.notes } };
}
