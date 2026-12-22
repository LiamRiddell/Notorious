/**
 * @module
 * The plans of a table row's files (#1411, ADR-0331): attaching files the vault already holds
 * (`vault.file.store` answers each), moving one to another place among the row's files, and
 * taking one away. Each is planned against the row as the board holds it when the command runs,
 * never as the asker last saw it, so two people attaching to one row at once both keep their
 * files, and a move or a removal never drops a file someone attached meanwhile. A row names its
 * files' blobs and never holds their bytes.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["vault.file.store: the blob"] --> ATTACH["board.table.row.attach: appended"]
 *   ATTACH --> ROW["The row's files, in order"]
 *   MOVE["board.table.row.file.move"] --> ROW
 *   REMOVE["board.table.row.file.remove"] --> ROW
 *   COVER["board.table.row.cover"] --> ROW
 * ```
 */
import {
  CommandError,
  type Infer,
  number,
  object,
  optional,
  type PlanBoard as Board,
  text,
} from "@notorious/commands";
import { rowFileNameProblem, tableOf } from "@notorious/model/blocks";
import {
  type BoardOperation,
  isPictureAsset,
  MAX_FILE_NAME,
  MAX_ROW_FILE_BYTES,
  MAX_ROW_FILES,
  ROW_FILE_ASSET_PATTERN,
  type RowFile,
} from "@notorious/protocol";
import { findRow, rowEdits, tableBlockOf, type TableChange } from "./tablePlans.ts";

/**
 * A row's file as a table edit carries it.
 */
type RowFileSpecification = Extract<TableChange, { change: "files" }>["files"][number];

/**
 * A row file's blob, as a command names it.
 */
export const ROW_FILE_ASSET = text({
  max: 69,
  pattern: ROW_FILE_ASSET_PATTERN,
  description: "The asset holding the file (`<id>.<ext>`), as vault.file.store answers it",
});

/**
 * A file a command attaches to a row, as `vault.file.store` answers it: its blob, its name, its
 * size in bytes and a picture's size in pixels. Whether it is the cover is `board.table.row.cover`'s.
 */
export const ATTACHED_FILE = object({
  asset: ROW_FILE_ASSET,
  name: text({ max: MAX_FILE_NAME, min: 1, description: "The file's name" }),
  bytes: number({ min: 0, max: MAX_ROW_FILE_BYTES, whole: true, description: "Its size in bytes" }),
  width: optional(number({ min: 1, max: 65_535, whole: true, description: "A picture's width" })),
  height: optional(number({ min: 1, max: 65_535, whole: true, description: "A picture's height" })),
});

/**
 * A file a command attaches to a row.
 */
export type AttachedFile = Infer<typeof ATTACHED_FILE>;

/**
 * A row's file as an edit carries it, the same fields in the same shape.
 */
function specified(file: RowFile): RowFileSpecification {
  return {
    asset: file.asset,
    name: file.name,
    bytes: file.bytes,
    ...(file.width === undefined ? {} : { width: file.width }),
    ...(file.height === undefined ? {} : { height: file.height }),
    ...(file.cover === true ? { cover: true } : {}),
  };
}

/**
 * Refuses a list of files a command gives a row by name: a file's name with a hidden character,
 * a slash or nothing but dots, a size in pixels on a file that is no picture, or one blob named
 * twice. `field` names the list in the refusal.
 */
export function checkGivenFiles(
  files: readonly Pick<RowFile, "asset" | "name" | "width" | "height">[],
  field: string,
): void {
  const seen = new Set<string>();
  files.forEach((file, at) => {
    const problem = rowFileNameProblem(file.name);
    if (problem !== undefined) {
      throw new CommandError("invalid", `${field}.${at}.name: ${problem}`);
    }
    if (!isPictureAsset(file.asset) && (file.width !== undefined || file.height !== undefined)) {
      throw new CommandError("invalid", `${field}.${at}: only a picture has a size in pixels`);
    }
    if (seen.has(file.asset)) {
      throw new CommandError("invalid", `${field}.${at}.asset: names a file twice`);
    }
    seen.add(file.asset);
  });
}

/**
 * Attaches `files` to the end of a row's files, in order, leaving out any it holds already: one
 * change, refused by name past MAX_ROW_FILES. A row that holds every one of them already is left
 * as it is.
 */
export function planRowAttach(
  board: Board,
  input: { readonly id: string; readonly row: string; readonly files: readonly AttachedFile[] },
): BoardOperation[] {
  checkGivenFiles(input.files, "files");
  const block = tableBlockOf(board, input.id);
  const row = findRow(tableOf(block), input.row);
  const held = row.files ?? [];
  const holds = new Set(held.map((file) => file.asset));
  const added = input.files.filter((file) => !holds.has(file.asset));
  if (added.length === 0) return [];
  if (held.length + added.length > MAX_ROW_FILES) {
    throw new CommandError(
      "bad_block",
      `files: a row holds at most ${MAX_ROW_FILES} files, and row ${row.id} holds ${held.length}`,
    );
  }
  const files = [...held.map(specified), ...added.map((file) => specified(file))];
  return rowEdits(block, [{ change: "files", row: row.id, files }]);
}

/**
 * The row's file `asset` names and where it stands, refused with `missing` for none.
 */
function heldFile(
  files: readonly RowFile[],
  asset: string,
  row: string,
): { readonly file: RowFile; readonly at: number } {
  const at = files.findIndex((file) => file.asset === asset);
  const file = files[at];
  if (file === undefined) {
    throw new CommandError("missing", `asset: row ${row} holds no file ${asset}`);
  }
  return { file, at };
}

/**
 * Moves one of a row's files to place `to` among them (0 first; past the last is the end), the
 * others keeping their order. A file already there is left as it is.
 */
export function planFileMove(
  board: Board,
  input: { readonly id: string; readonly row: string; readonly asset: string; readonly to: number },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const row = findRow(tableOf(block), input.row);
  const files = row.files ?? [];
  const { file, at } = heldFile(files, input.asset, row.id);
  const to = Math.min(input.to, files.length - 1);
  if (to === at) return [];
  const rest = files.filter((_, index) => index !== at);
  const moved = [...rest.slice(0, to), file, ...rest.slice(to)];
  return rowEdits(block, [{ change: "files", row: row.id, files: moved.map(specified) }]);
}

/**
 * Takes one of a row's files away, the cover with it when it was the cover. Its blob stays in the
 * vault, so an undo shows it again.
 */
export function planFileRemove(
  board: Board,
  input: { readonly id: string; readonly row: string; readonly asset: string },
): BoardOperation[] {
  const block = tableBlockOf(board, input.id);
  const row = findRow(tableOf(block), input.row);
  const files = row.files ?? [];
  const { at } = heldFile(files, input.asset, row.id);
  const kept = files.filter((_, index) => index !== at).map(specified);
  return rowEdits(block, [{ change: "files", row: row.id, files: kept }]);
}
