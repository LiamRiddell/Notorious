/**
 * @module
 * @notorious/plugin-layers/commands: the layers plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core, its MCP gateway and the board worker,
 * which plans their edits. The page takes them with the rest of the plugin from the main entry.
 * See README.md (ADR-0364).
 */
export { LAYER_COMMANDS, LAYER_INPUT, LAYERS_COMMANDS } from "./src/layerCommands.ts";
export {
  type LayerTarget,
  newLayer,
  planLayerArrange,
  planLayerHidden,
  planLayerLocked,
  planLayerRemove,
  planLayerRename,
  planMoveToLayer,
} from "./src/layerPlans.ts";
