/**
 * @module
 * @notorious/plugin-images/model: the images plugin's model part, for every process that reads a
 * board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0368, ADR-0388). The app joins `IMAGES_MODEL` into each process's model from its one
 * list, `apps/desktop/plugins/model.ts`. The image's definition and its helpers are here too, for
 * the plugin's page parts and for the app's tests.
 */
export { IMAGE, IMAGE_SECTION, imageEdges, imageMarkdown } from "./src/imageDefinition.ts";
export { IMAGES_MODEL } from "./src/imagesModel.ts";
