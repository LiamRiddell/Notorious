/**
 * @module
 * @notorious/plugin-layers: the layers plugin (#135, #140, ADR-0134), sheets stacked one over
 * another that a person or an agent adds, renames, restacks, hides, locks and removes, and puts
 * blocks on. Its code lives here and reaches the app only through the interfaces the app owns
 * (`@notorious/app/plugin`, `@notorious/commands`, `@notorious/plugins`); the app's composition
 * hands `LAYERS_PAGE` to the page and `LAYERS_COMMANDS` to the core and the board worker
 * (ADR-0364). The layers a board stores are the core's (the protocol's shapes, the model's list,
 * the scene's drawing order), kept, drawn and exported whether the plugin is on or off (ADR-0377).
 * See README.md.
 */

/**
 * The package name, used in diagnostics.
 */
export const PACKAGE_NAME = "@notorious/plugin-layers";

export { LAYERS_PAGE } from "./src/layersPage.ts";
export { LAYERS_COMMANDS } from "./src/layerCommands.ts";
export { LAYER_ROW_TYPE } from "./src/layersPanel.tsx";
export {
  dropCall as layerDropCall,
  shownLine as layerShownLine,
  stepCall as layerStepCall,
} from "./src/layerDrop.ts";
