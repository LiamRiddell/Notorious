/**
 * @module
 * @notorious/plugin-drawings/model: the drawings plugin's model part, for every process that reads
 * a board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0368, ADR-0390). The app joins `DRAWINGS_MODEL` into each process's model from its
 * one list, `apps/desktop/plugins/model.ts`. The stroke's definition and its writers are here too,
 * for the plugin's page parts and for the app's tests.
 */
export {
  EXPORT_INK,
  STROKE,
  STROKE_SECTION,
  strokePath,
  strokeSvg,
} from "./src/strokeDefinition.ts";
export { DRAWINGS_MODEL } from "./src/drawingsModel.ts";
