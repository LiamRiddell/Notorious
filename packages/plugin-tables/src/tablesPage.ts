/**
 * @module
 * Everything the tables plugin hands the page (ADR-0364 and its addendum, ADR-0368, ADR-0389): the
 * table block kind, as its drawing for the canvas and its view for the app, its model part, its
 * commands (`board.table.*`, the same the core's registry takes), the board's cell editor, which
 * also takes a row's dropped files, and the handlers of a row's Attach files and Download
 * (ADR-0400).
 */
import type { BlockKindPart, BoardEditorHost, PagePlugin } from "@notorious/app/plugin";
import { TableCells } from "./tableCells.ts";
import { TABLES_COMMANDS } from "./tableCommands.ts";
import { TABLE_FILE_HANDLERS } from "./tableFileHandlers.ts";
import { TABLE_DRAWING } from "./tableDrawing.ts";
import { TABLES_MODEL } from "./tablesModel.ts";
import { TABLE_VIEW } from "./tableView.ts";
import { TABLES_WORDS_PART } from "./tablesWords.ts";

export { TABLES_COMMANDS };

/**
 * The table kind as the page takes it.
 */
export const TABLE_KIND: BlockKindPart<"table"> = Object.freeze({
  kind: "table",
  drawing: TABLE_DRAWING,
  view: TABLE_VIEW,
});

/**
 * The tables plugin's page parts.
 */
export const TABLES_PAGE: PagePlugin = Object.freeze({
  plugin: "tables",
  commands: TABLES_COMMANDS,
  handlers: TABLE_FILE_HANDLERS,
  blockKinds: Object.freeze([TABLE_KIND]),
  model: TABLES_MODEL,
  // The board's cell editor, which takes the board's keys while a cell is held (ADR-0389).
  boardEditor: (host: BoardEditorHost) => new TableCells(host),
  words: TABLES_WORDS_PART,
});
