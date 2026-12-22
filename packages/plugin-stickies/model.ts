/**
 * @module
 * @notorious/plugin-stickies/model: the stickies plugin's model part, for every process that reads
 * a board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0384). The app joins `STICKIES_MODEL` into each process's model from its one list,
 * `apps/desktop/plugins/model.ts`. The sticky's text rule and JSON Canvas color are here too, for
 * the plugin's page parts and for the app's tests; its shapes and sizes are the core's
 * (`@notorious/model/blocks`), since the board's paste takes them.
 */
export { STICKY, STICKY_CANVAS_COLOR, STICKY_TEXT } from "./src/stickyDefinition.ts";
export { STICKIES_MODEL } from "./src/stickiesModel.ts";
