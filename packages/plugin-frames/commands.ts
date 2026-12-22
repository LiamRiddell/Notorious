/**
 * @module
 * @notorious/plugin-frames/commands: the frames plugin's board commands and their plans, data only,
 * for the processes that keep a command registry and draw nothing: the core, its MCP gateway and
 * the board worker, which plans their edits. The page takes them with the rest of the plugin from
 * the main entry. A plugin that depends on frames (the presentations plugin, through its
 * manifest's `dependsOn`) plans with these too. See README.md (ADR-0364, ADR-0387).
 */
export { FRAMES_COMMANDS, MAX_FRAMED_BLOCKS } from "./src/frameCommands.ts";
export { FRAME_INPUT, FRAME_VIEW_COMMANDS, FRAMES_VIEW_INPUT } from "./src/frameViewCommands.ts";
export {
  boardWrapSource,
  planFit,
  planWrap,
  WRAP_PADDING,
  type WrapInput,
  type WrapSource,
} from "./src/framePlans.ts";
export {
  MAX_REORDERED_FRAMES,
  planOrganize,
  planReorder,
  REORDER_PLACES,
  type ReorderInput,
} from "./src/frameOrderPlans.ts";
