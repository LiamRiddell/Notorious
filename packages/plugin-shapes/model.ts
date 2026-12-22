/**
 * @module
 * @notorious/plugin-shapes/model: the shapes plugin's model part, for every process that reads a
 * board (the core, the page and the board-reading workers), with no React and no page code
 * (#1544, ADR-0368). The app joins `SHAPES_MODEL` into each process's model from its one list,
 * `apps/desktop/plugins/model.ts`. The shape's outline, label and text limits are here too, for the
 * plugin's page parts and for the app's tests.
 */
export {
  DEFAULT_SHAPE,
  MAX_SHAPE_TEXT,
  SHAPE,
  SHAPE_RICH,
  shapeLabel,
  SHAPES_SECTION,
  shapeTypeOf,
} from "./src/shapeDefinition.ts";
export { SHAPES_MODEL } from "./src/shapesModel.ts";
