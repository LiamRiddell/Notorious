/**
 * @module
 * The files of one board's export as they are asked for: a format, the part of the board to write
 * and whether Markdown keeps its colors. The Export dialog writes them into a folder and an agent is
 * answered them (`board.export.files`), and both come from here, so a person and an agent get the
 * same names and the same text. The caller brings the board as its reader may see it: the results of
 * its notes, and `links` made from the boards the reader may know of.
 *
 * ```mermaid
 * flowchart LR
 *   PERSON["The dialog: the person's view, every board"] --> BOARD["ExportBoard"]
 *   AGENT["An agent: its own read, the boards it may use"] --> BOARD
 *   BOARD --> FILES["boardFiles: format, blocks, keepColors"]
 *   FILES -->|"dialog"| FOLDER["The chosen folder"]
 *   FILES -->|"agent"| ANSWER["The answer"]
 * ```
 */
import type { ExportFormat } from "@notorious/protocol";
import { NotFoundError } from "@notorious/validation/errors";
import type { Block } from "./blocks/block.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { exportBoard } from "./exportCollection.ts";
import type { ExportBoard, ExportFile, ExportRename } from "./exportFiles.ts";
import { blocksOffBoard, selectedForExport } from "./exportSelection.ts";

/**
 * What a board's export is asked for: the format; for Markdown and CSV the blocks to write with what
 * their frames hold, the whole board when left out (JSON Canvas is always the whole board); and for
 * Markdown whether text colors are kept.
 */
export interface BoardFilesAsked {
  readonly format: ExportFormat;
  readonly blocks?: readonly string[] | null | undefined;
  readonly keepColors?: boolean | undefined;
}

/**
 * The files of a board's export, and the names changed so every system accepts them.
 */
export interface BoardFiles {
  readonly files: readonly ExportFile[];
  readonly renamed: readonly ExportRename[];
}

/**
 * The part of `board` that `asked` writes: the blocks named and what their frames hold, or the whole
 * board. Throws a NotFoundError, `item.not-found`, naming the first block the board does not hold by
 * up to 64 characters, before anything is written.
 */
function partOf(board: ExportBoard, { format, blocks }: BoardFilesAsked): ExportBoard {
  if (format === "canvas" || blocks === undefined || blocks === null) return board;
  const missing = blocksOffBoard(board, blocks);
  if (missing.length > 0) {
    throw new NotFoundError({
      code: "item.not-found",
      message: `no block ${(missing[0] ?? "").slice(0, 64)} on the board`,
      context: { what: "block", count: missing.length },
    });
  }
  return selectedForExport(board, blocks);
}

/**
 * The files of `board`'s export as `asked`. Throws a NotFoundError for a block named that the board
 * does not hold.
 */
export function boardFiles(board: ExportBoard, asked: BoardFilesAsked): BoardFiles {
  const renamed: ExportRename[] = [];
  const files = exportBoard(partOf(board, asked), asked.format, renamed, {
    keepColors: asked.keepColors === true,
  });
  return { files, renamed };
}

/**
 * A note's text, by the note's id, to be worked out by Solve.
 */
export interface NoteText {
  readonly id: string;
  readonly text: string;
}

/**
 * The texts among `blocks` whose results an export writes beside them: each block of a kind Solve
 * works out that has any text. An export whose results are not worked out yet would leave them out
 * without a word, so whoever makes one works these out first.
 */
export function notesToWorkOut(blocks: readonly Block[]): NoteText[] {
  return blocks.flatMap(({ id, kind, text, foreign }) =>
    foreign !== true && text.trim() !== "" && blockDefinition(kind)?.solve === true
      ? [{ id, text }]
      : []
  );
}
