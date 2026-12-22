/**
 * @module
 * @notorious/model/plugin: the model's side of the plugin interface (#1590, ADR-0368). A plugin
 * package that owns a block kind hands its kind's definition and its own migration steps to the
 * model as a `ModelPart`; the app joins every part with `joinModelParts` in each process that
 * reads a board, before anything reads a block. Nothing here loads the CRDT, so the page and a
 * plugin's model part import it freely.
 */
export {
  type CheckedPart,
  checkModelPart,
  declarationOfPart,
  joinModelParts,
  MAX_PART_CHOICES,
  MAX_PART_COLUMNS,
  MAX_PART_KINDS,
  MAX_PART_STEPS,
  MAX_PART_TYPES,
  MAX_PART_WORD,
  MAX_STEP_DESCRIPTION,
  type ModelPart,
  type ModelRefusal,
} from "./src/modelParts.ts";
export { type PluginStep, pluginSteps } from "./src/migrations/pluginStepTable.ts";
export type { DocumentView } from "./src/migrations/documentView.ts";
export {
  contentTypeOf,
  contentTypeProblem,
  contentTypes,
  joinContentType,
  type JoinedContentType,
} from "./src/content/contentTypeTable.ts";
