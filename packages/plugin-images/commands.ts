/**
 * @module
 * @notorious/plugin-images/commands: the images plugin's commands and their plans, data only, for
 * the processes that keep a command registry and draw nothing: the core, its MCP gateway and the
 * board worker, which plans their edits. The page takes them with the rest of the plugin from the
 * main entry. See README.md (ADR-0364, ADR-0388).
 */
export { IMAGES_COMMANDS } from "./src/imagesCommands.ts";
export {
  croppedPlace,
  type ImageAddInput,
  imagePlacedSize,
  type MatchSizeInput,
  type PlacedImage,
  planAltText,
  planCrop,
  planImageAdd,
  planMatchSize,
  planReplace,
  planSize,
  replacedHeight,
  type SizeInput,
} from "./src/imagePlans.ts";
