export type { Derivation, SourceFiles } from "./assembly/derivation.ts";
export { deriveSpec, targetOf } from "./assembly/entry.ts";
export {
  attributeEffects,
  type EffectAttribution,
  voteArgsSchemaStyle,
  voteStaticPathStyle,
} from "./assembly/finalize.ts";
export { freeLocal } from "./assembly/recognize-shared.ts";
