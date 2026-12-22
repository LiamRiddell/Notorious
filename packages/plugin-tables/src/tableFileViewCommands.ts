/**
 * @module
 * The tables plugin's view commands for a row's files (#1411, ADR-0400): Attach files, which opens
 * Windows' Open dialog for a row, and Download, which opens its Save dialog for one of the row's
 * files. Both are the person's own, run by the window that shows the board through the board
 * editor (`rowFiles.ts`); agents attach files with `vault.file.store` and `board.table.row.attach`,
 * and the core writes a file outside the vault with `app.table.file.save`, which stays the core's.
 * Data only, read by the core and the page alike.
 */
import { FIELDS, object, type Schema, text, type ViewCommand } from "@notorious/commands";
import { ROW_FILE_ASSET_PATTERN, TABLE_PART_ID } from "@notorious/protocol";

/**
 * The input of `app.table.row.attach` (#1411): the table and the row the files go on.
 */
export const TABLE_ROW_INPUT = object({ block: FIELDS.block, row: TABLE_PART_ID });

/**
 * The input of `app.table.file.download` (#1411): the table, the row and the file, by its blob.
 */
export const TABLE_FILE_INPUT = object({
  block: FIELDS.block,
  row: TABLE_PART_ID,
  asset: text({ max: 69, pattern: ROW_FILE_ASSET_PATTERN, description: "The file's blob" }),
});

/**
 * One row file view command, a view command that writes nothing to the board itself.
 */
function view<Input>(
  name: string,
  title: string,
  description: string,
  input: Schema<Input>,
): ViewCommand<Input> {
  return { kind: "view", name, title, description, effect: "write", input };
}

/**
 * The row file view commands, in the order the palette and the tool list show them.
 */
export const TABLE_FILE_VIEW_COMMANDS: readonly ViewCommand[] = Object.freeze([
  view(
    "app.table.row.attach",
    "Attach files",
    "Opens Windows' Open dialog to attach files from this computer to a table's row (#1411): " +
      "each is kept in the vault once by its content and attached to the end of the row's " +
      "files as one change, those the vault does not keep refused by name. Agents attach files " +
      "with vault.file.store and board.table.row.attach.",
    TABLE_ROW_INPUT,
  ),
  view(
    "app.table.file.download",
    "Download",
    "Opens Windows' save dialog to save one of a table row's files outside the vault, its " +
      "name filled in, then writes it there with app.table.file.save, never replacing a file.",
    TABLE_FILE_INPUT,
  ),
]);
