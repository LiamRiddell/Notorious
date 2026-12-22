/**
 * @module
 * @notorious/plugin-arranging/commands: the arranging plugin's commands and their plans, data
 * only, for the processes that keep a command registry and draw nothing: the core, its MCP
 * gateway and the board worker, which plans their edits. The page takes them with the rest of the
 * plugin from the main entry. See README.md (ADR-0364).
 */
export { ARRANGING_COMMAND_LIST, ARRANGING_COMMANDS } from "./src/arrangingCommands.ts";
export {
  ALIGN_EDGES,
  type AlignEdge,
  DISTRIBUTE_AXES,
  type DistributeAxis,
  layoutUnits,
  planAlign,
  planDistribute,
  planTidy,
  TIDY_GAP,
  tidyColumns,
} from "./src/alignPlans.ts";
export { planArrange } from "./src/arrangePlan.ts";
export {
  boardFlipSource,
  flipOperations,
  MAX_FLIPPED_BLOCKS,
  planFlipEdits,
} from "./src/flipPlans.ts";
export {
  boardLayoutSource,
  LAYOUT_DIRECTIONS,
  LAYOUT_ENGINES,
  type LayoutChoice,
  type LayoutSource,
  planLayout,
  planSeparate,
} from "./src/layoutPlans.ts";
export { MEASURE_INPUT, measureAnswer } from "./src/measurePlans.ts";
export { OVERLAPS_INPUT, overlapsAnswer } from "./src/overlapPlans.ts";
export { ALIGN_INPUT, ARRANGE_INPUT, DISTRIBUTE_INPUT, FLIP_INPUT } from "./src/arrangingViews.ts";
export { MATCH_DIMENSIONS, type MatchDimension, planMatchSize } from "./src/matchSizePlans.ts";
