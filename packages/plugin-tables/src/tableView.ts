/**
 * @module
 * The table's view (#1250, ADR-0331): rows and typed columns on the board. Its add tool is the
 * rail's Table slot (Y), ninth in the reference whiteboard's order; a click adds a table of three
 * columns (Name, Status and Due) and three empty rows through `board.table.add`, and an agent adds
 * one with the same command, its columns and rows named. Its card shows its rows as its view does,
 * sorted, filtered and grouped, as a grid or as cards. Its name is renamed in its title bar
 * (Enter, a double click, or straight after it is added). Its toolbar (#1410) sorts, filters,
 * groups and lays it out, adds a row or a column, and while one of its cells is selected offers
 * that cell's column's menu and row's menu (tableToolbar.tsx); then its fill, its alignment and
 * Lock, or Unlock alone on a table locked in place. Every change to its columns, rows, cells and
 * view is a registered command (`board.table.*`), so an agent can do all of it through MCP.
 */
import { TABLE } from "./tableDefinition.ts";
import {
  type AddTool,
  ALIGN_SECTION,
  type BlockKindView,
  COLLAPSE_SECTION,
  type EditRequest,
  lazyEditing,
  LOCK_SECTION,
  plainInstance,
  styleSections,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./tablesWords.ts";
import { TableBody } from "./tableCard.tsx";
import { TABLE_ADD_SECTION, TABLE_CELL_SECTION, TABLE_VIEW_SECTION } from "./tableToolbar.tsx";

/**
 * The table's name editor, loaded on first use (ADR-0122).
 */
const EDITOR = lazyEditing(
  "table",
  () => import("./tableTitleEditor.tsx").then((module) => module.TableTitleEditor),
  TableBody,
);

/**
 * Renaming opens on the name, all of it selected, so typing replaces it.
 */
const NAME_SELECTED: EditRequest = Object.freeze({ field: "title", entry: "select-all" });

/**
 * Where the Table slot sits on the rail: after the reference whiteboard's core tools, the note and
 * the stamp (fiveStars 02).
 */
export const TABLE_RAIL_PLACE = 11;

/**
 * The table's toolbar: its selected cell's column and row, how it is shown and adding to it
 * (#1410), its fill from its style declaration, folding it to its header (#1507), its alignment,
 * then Lock, or Unlock alone on a table locked in place (#136), as every kind's. A folded table
 * offers Expand, its fill, Lock and the rest, but none of the tools that read its rows.
 */
const TABLE_TOOLBAR = Object.freeze([
  TABLE_CELL_SECTION,
  TABLE_VIEW_SECTION,
  TABLE_ADD_SECTION,
  ...styleSections(TABLE.style),
  COLLAPSE_SECTION,
  ALIGN_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The table's view.
 */
export const TABLE_VIEW: BlockKindView<"table"> = Object.freeze({
  kind: "table",
  definition: TABLE,
  tool: worded<AddTool>("table.name", {
    get description() {
      return translate("table.toolDescription");
    },
    group: "formats",
    key: "Y",
    railPlace: TABLE_RAIL_PLACE,
    icon: "table",
  }),
  // Its stored height is a minimum its rows can pass, as a note's is (ADR-0087).
  // Its one frame holds every row, so the layer watches its size once (#1409).
  card: Object.freeze({
    Body: TableBody,
    offsetTop: 0,
    measuresHeight: true,
    heightIsMinimum: true,
    steadyParts: true,
  }),
  // Its name is edited in its title bar, after it is added and on Enter or a double click; its
  // cells are set through `board.table.cells.set`.
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title"] as const),
    onEnter: NAME_SELECTED,
    onPointer: () => NAME_SELECTED,
    textSize: () => 15,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: TABLE_TOOLBAR,
  mount: () => plainInstance([], TABLE_TOOLBAR),
});
