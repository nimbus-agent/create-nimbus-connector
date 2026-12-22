/** Parses a raw env entry. */

import { EnvSchema } from "../../../../src/spec.ts";

export const env = (raw: unknown) => EnvSchema.parse(raw);
