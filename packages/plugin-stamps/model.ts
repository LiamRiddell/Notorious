/**
 * @module
 * @notorious/plugin-stamps/model: the stamps plugin's model part, for every process that reads a
 * board (the core, the page and the board-reading workers), with no React and no page code
 * (#1590, ADR-0368). The app joins `STAMPS_MODEL` into each process's model from its one list,
 * `apps/desktop/plugins/model.ts`. The stamp's faces and helpers are here too, for the plugin's
 * page parts and for the app's tests.
 */
export {
  DEFAULT_STAMP,
  isStamp,
  STAMP,
  STAMP_FACES,
  STAMP_NOUN,
  STAMP_SIZE,
  type StampDrawn,
  type StampFace,
  stampFace,
  stampMarkdown,
  stampMarkShare,
  stampOf,
  STAMPS_SECTION,
} from "./src/stampDefinition.ts";
export { STAMPS_MODEL } from "./src/stampsModel.ts";
