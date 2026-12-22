/** A tool argument's schema. */

import { z } from "zod";
import { identifierField } from "./identifiers.ts";

export const ArgSchema = z
  .strictObject({
    type: z.enum(["string", "number", "boolean"]),
    optional: z.boolean().default(false),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    /** Hoisted const name. Cosmetic; defaults to the arg's own key. */
    local: identifierField().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    int: z.boolean().default(false),
    /**
     * The closed set of values a `string` argument accepts, emitted as `z.enum([...])` in place
     * of `z.string()`. Order is the author's and is kept: it is the order the schema lists them
     * in. A `query` entry may translate each one through a `map` (`bitrise`'s build `status`,
     * sent as a number the API defines).
     */
    values: z.array(z.string().min(1, "an enum value cannot be empty")).min(1).optional(),
  })
  .refine((a) => a.values === undefined || a.type === "string", {
    message: '"values" is only valid on a "string" argument — it emits z.enum([...])',
  })
  .refine((a) => a.values === undefined || (a.min === undefined && a.max === undefined), {
    message: '"min"/"max" cannot combine with "values" — z.enum([...]) has no length bounds',
  })
  .refine((a) => a.values === undefined || new Set(a.values).size === a.values.length, {
    message: '"values" lists a value twice',
  })
  .refine(
    (a) =>
      a.values === undefined || a.default === undefined || a.values.includes(String(a.default)),
    {
      message:
        'a "default" must be one of "values" — z.enum([...]) would reject it, and the hoist ' +
        "would send a value the schema never accepts",
    },
  )
  .refine((a) => !(a.type === "boolean" && a.default !== undefined), {
    message: 'a boolean argument cannot declare "default" — the generated hoist ignores it',
  })
  .refine((a) => a.type !== "boolean" || (a.min === undefined && a.max === undefined), {
    message: '"min"/"max" are not valid on a boolean argument',
  })
  .refine((a) => a.type === "number" || !a.int, {
    message: '"int" is only valid on a number argument',
  })
  .refine((a) => a.default === undefined || a.optional, {
    message:
      'an argument declaring "default" must also declare "optional": true — a required ' +
      "argument's default can never be reached, since the schema demands a value",
  });
export type ArgSpec = z.infer<typeof ArgSchema>;
