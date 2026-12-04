/**
 * `parseSpec` for the tests that need a WRITE tool but are about something else — a request
 * body's shape, a hoist, the manifest's `hitl` list, the fetch helper's method set.
 *
 * Since the write-safety fields (`writeScope`, `mutates`, `recoverable`, `scopeTarget`) became
 * required on every write or delete tool, each such test would otherwise carry four fields that
 * have nothing to do with what it asserts — and `scopeTarget.arg` must name a declared STRING
 * arg, so satisfying it in place would change the very args and request bodies those tests pin.
 *
 * So this parses a copy with a synthetic scope arg and the four fields filled in, then removes
 * all of them from the result. What comes back is exactly what `parseSpec` returned before the
 * fields existed: same defaults, same args, no write-safety fields.
 *
 * **Not for a test of the write-safety fields themselves** — those call `parseSpec` and assert
 * on the refusal (`test/spec.test.ts`'s "write-safety fields"). And not a way to claim a spec is
 * valid: a spec that came through here may be one `parseSpec` refuses.
 */
import { type ConnectorSpec, parseSpec, WRITE_SAFETY_TOOL_FIELDS } from "../../src/spec.ts";

const SCOPE_ARG = "zzScopeArg";
const SCOPE_KIND = "zzkind";

type Loose = { tools?: unknown } & Record<string, unknown>;

export function parseSpecSansWriteSafety(input: unknown): ConnectorSpec {
  const raw = structuredClone(input) as Loose;
  const tools: unknown[] = Array.isArray(raw.tools) ? raw.tools : [];
  // `in` throws a bare TypeError on a primitive, naming neither the helper nor the entry.
  for (const [i, t] of tools.entries()) {
    if (typeof t !== "object" || t === null) {
      throw new Error(
        `parseSpecSansWriteSafety: tools[${String(i)}] is not an object (${JSON.stringify(t)})`,
      );
    }
  }
  // Refused rather than overwritten: a spec that already declares write safety is one the caller
  // means to parse with `parseSpec`, and silently replacing its values would test something else.
  const carried = [
    ...("writeScope" in raw ? ["writeScope"] : []),
    ...tools.flatMap((t) => WRITE_SAFETY_TOOL_FIELDS.filter((f) => f in (t as object))),
  ];
  if (carried.length > 0) {
    throw new Error(
      `parseSpecSansWriteSafety was given a spec that declares ${[...new Set(carried)].join(", ")} — use parseSpec`,
    );
  }
  let anyWrite = false;
  if (Array.isArray(raw.tools)) {
    raw.tools = raw.tools.map((t: unknown) => {
      const tool = t as Record<string, unknown>;
      if (tool.effect !== "write" && tool.effect !== "delete") return tool;
      anyWrite = true;
      return {
        ...tool,
        args: { ...(tool.args as object | undefined), [SCOPE_ARG]: { type: "string" } },
        mutates: "zz.mutate",
        recoverable: true,
        scopeTarget: { kind: SCOPE_KIND, arg: SCOPE_ARG },
      };
    });
  }
  if (anyWrite) raw.writeScope = { kinds: [SCOPE_KIND] };

  const parsed = parseSpec(raw);
  const { writeScope: _scope, ...rest } = parsed;
  return {
    ...rest,
    tools: parsed.tools.map((t) => {
      const { mutates: _m, recoverable: _r, scopeTarget: _s, preState: _p, ...tool } = t;
      if (t.effect === "read") return tool;
      const { [SCOPE_ARG]: _arg, ...args } = t.args;
      return { ...tool, args };
    }),
  };
}
