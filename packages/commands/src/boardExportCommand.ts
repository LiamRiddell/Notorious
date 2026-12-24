/**
 * @module
 * `board.export.files` (#3986): a board as Markdown, CSV or JSON Canvas files, answered to an agent.
 * A person's export writes the same files into a folder they confirm in the system's dialog; an
 * agent has no folder to confirm, and the core writes nowhere it was not shown, so an agent is
 * answered each file's name and text. Both are made by `boardFiles` in `@notorious/model/export`.
 *
 * It is a read of the board and nothing else, sent over the agent's own connection. So it holds what
 * the board holds when it is asked, with the edits of the run it is asked in; a board outside the
 * agent's scope is refused by the check every board read has; and its links are named from `vault`,
 * the boards the reader may use, so no format can name another (ADR-0072).
 *
 * ```mermaid
 * flowchart LR
 *   CALL["board_export_files: board, format, blocks, keepColors"] --> READ["A read of the board, or of the run's working copy"]
 *   READ --> WORKS["Its notes worked out by Solve"]
 *   WORKS --> FILES["boardFiles: the files the dialog writes"]
 *   VAULT["The boards the agent may use"] --> FILES
 *   FILES --> LIMIT{"within one answer?"}
 *   LIMIT -->|"yes"| ANSWER["files, pictures, renamed"]
 *   LIMIT -->|"no"| REFUSED["Refused: what to ask for instead"]
 * ```
 */
import type { Connector } from "@notorious/model";
import { type Block, NO_VAULT_BOARDS, type VaultBoards } from "@notorious/model/blocks";
import {
  blocksOffBoard,
  boardFiles,
  type ExportBoard,
  type ExportFile,
  exportLinks,
  notesToWorkOut,
  type NoteText,
  selectedForExport,
} from "@notorious/model/export";
import {
  type BlocksMessage,
  type BlockView,
  type ConnectorView,
  EXPORT_FORMATS,
  EXPORT_RENAME,
  MAX_EXPORT_FILES,
} from "@notorious/protocol";
import { FIELDS } from "./boardCommandInputs.ts";
import type { RequestAnswer, RequestCommand, WorkedNote } from "./registry.ts";
import { boolean, type Infer, list, number, object, oneOf, optional, text } from "./schema.ts";

/**
 * The most characters of file text one answer holds. A larger export is refused, saying what to ask
 * for instead, rather than cut: a file cut short would read as a whole one.
 */
export const MAX_AGENT_EXPORT_CHARACTERS = 4_000_000;

/**
 * The most blocks one export may name to write.
 */
const MAX_EXPORT_BLOCKS = 10_000;

/**
 * The input of `board.export.files`.
 */
export const BOARD_EXPORT_FILES_INPUT = object({
  format: oneOf(
    EXPORT_FORMATS,
    "markdown (a file for each card, named by its title or first words, and lists of the rest), " +
      "csv (a file for each kind of block) or canvas (one JSON Canvas file)",
  ),
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_EXPORT_BLOCKS,
    unique: true,
    description: "For markdown or csv, the blocks to write, with what their frames hold; the " +
      "whole board when left out. Refused with canvas, which is always the whole board",
  })),
  keepColors: optional(boolean(
    "For markdown, whether text colors are kept as HTML spans and highlights as <mark> with " +
      "their color; left out, colors are dropped and a highlight is a bare <mark>",
  )),
});

/**
 * What `board.export.files` is asked.
 */
export type BoardExportFilesInput = Infer<typeof BOARD_EXPORT_FILES_INPUT>;

/**
 * What `board.export.files` answers: the board's change the files were made at, each file as the
 * Export dialog writes it, how many picture files the dialog would write beside them (none is in the
 * answer), and the names changed so every system accepts them.
 */
export const BOARD_EXPORT_FILES_ANSWER = object({
  seq: number({
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    whole: true,
    description: "The board's last change in the files",
  }),
  files: list(
    object({
      name: text({ min: 1, max: 200, description: "The file's name, as the dialog writes it" }),
      text: text({
        max: MAX_AGENT_EXPORT_CHARACTERS,
        description: "The file's whole text, as the dialog writes it. CSV starts with a byte " +
          "order mark (U+FEFF), which spreadsheets want: drop it before you parse the text yourself",
      }),
    }),
    { max: MAX_EXPORT_FILES },
  ),
  pictures: number({
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
    whole: true,
    description: "How many picture files the dialog writes beside these; none is in the answer",
  }),
  renamed: list(EXPORT_RENAME, { max: MAX_EXPORT_FILES }),
});

/**
 * A block of a read as the model's writers take it, with a list of points of its own.
 */
function blockOfRead({ points, ...block }: BlockView): Block {
  return points === undefined ? block : { ...block, points: [...points] };
}

/**
 * A connector of a read as the model's writers take it, with labels and waypoints of its own.
 */
function connectorOfRead({ labels, waypoints, ...connector }: ConnectorView): Connector {
  return {
    ...connector,
    ...(labels === undefined ? {} : { labels: [...labels] }),
    ...(waypoints === undefined ? {} : { waypoints: [...waypoints] }),
  };
}

/**
 * The board a read answered, as the export's writers take it: its notes with the results `worked`
 * gives them, and its links named from `vault`, the boards the reader may use.
 */
function boardOfRead(
  reply: BlocksMessage,
  vault: VaultBoards,
  worked: ReadonlyMap<string, WorkedNote>,
): ExportBoard {
  return {
    name: vault.board(reply.board)?.name ?? "",
    blocks: reply.blocks.map(blockOfRead),
    connectors: reply.connectors.map(connectorOfRead),
    results: new Map([...worked].map(([id, note]) => [id, note.lines])),
    links: exportLinks(vault),
    ...(reply.tags === undefined ? {} : { tags: reply.tags }),
    ...(reply.layers === undefined ? {} : { layers: reply.layers }),
    ...(reply.comments === undefined ? {} : { comments: reply.comments }),
  };
}

/**
 * The files an answer holds. A picture is only counted: its bytes are the vault's, and an answer is
 * text.
 */
function textFiles(files: readonly ExportFile[]): readonly ExportFile[] {
  return files.filter((file) => file.asset === undefined);
}

/**
 * The notes of a read whose results the export writes: those of the blocks asked for, so naming a
 * few blocks of a large board has only theirs worked out. None for an export that is
 * refused whatever the results are, as one of more files than an answer holds is: working out ten
 * thousand notes first would only keep the agent waiting for the refusal.
 */
function notesAsked(input: BoardExportFilesInput, reply: BlocksMessage): readonly NoteText[] {
  const board = boardOfRead(reply, NO_VAULT_BOARDS, new Map());
  if (blocksOffBoard(board, input.blocks ?? []).length > 0) return [];
  // Only a board of more blocks than that is worth writing twice to find out.
  if (
    board.blocks.length > MAX_EXPORT_FILES &&
    textFiles(boardFiles(board, input).files).length > MAX_EXPORT_FILES
  ) return [];
  const { blocks } = input.blocks === undefined ? board : selectedForExport(board, input.blocks);
  return notesToWorkOut(blocks);
}

/**
 * The refusal of a choice the format has no use for, or null. Taking it without a word would answer
 * something other than what was asked.
 */
function idleChoice({ format, blocks, keepColors }: BoardExportFilesInput): RequestAnswer | null {
  if (format === "canvas" && blocks !== undefined) {
    const message =
      "canvas is always the whole board: leave blocks out, or ask for markdown or csv";
    return { ok: false, code: "invalid", message };
  }
  if (format !== "markdown" && keepColors === true) {
    return { ok: false, code: "invalid", message: `keepColors is for markdown, not ${format}` };
  }
  return null;
}

/**
 * The refusal of files that do not fit in one answer, naming what to ask for instead, or null when
 * they fit.
 */
function tooLarge(
  { format }: BoardExportFilesInput,
  files: number,
  characters: number,
): RequestAnswer | null {
  const count = (value: number) => String(value).replace(/\B(?=(\d{3})+$)/g, ",");
  if (files <= MAX_EXPORT_FILES && characters <= MAX_AGENT_EXPORT_CHARACTERS) return null;
  const size = files > MAX_EXPORT_FILES
    ? `${count(files)} files, and one answer holds ${count(MAX_EXPORT_FILES)}`
    : `${count(characters)} characters, and one answer holds ${count(MAX_AGENT_EXPORT_CHARACTERS)}`;
  const instead = format === "canvas"
    ? "canvas is always the whole board, so ask for markdown or csv and name a part of it in blocks"
    : "name fewer blocks, and ask for the rest in another call";
  return { ok: false, code: "too_large", message: `the export is ${size}: ${instead}` };
}

/**
 * What `board.export.files` answers for a read of the board.
 */
function exportAnswer(
  input: BoardExportFilesInput,
  reply: BlocksMessage,
  vault: VaultBoards,
  worked: ReadonlyMap<string, WorkedNote>,
): RequestAnswer {
  const idle = idleChoice(input);
  if (idle !== null) return idle;
  const board = boardOfRead(reply, vault, worked);
  const [missing] = blocksOffBoard(board, input.blocks ?? []);
  if (missing !== undefined) {
    return { ok: false, code: "missing", message: `no block ${missing} on the board` };
  }
  const { files, renamed } = boardFiles(board, input);
  const texts = textFiles(files);
  const characters = texts.reduce((total, file) => total + file.text.length, 0);
  return tooLarge(input, texts.length, characters) ?? {
    ok: true,
    value: {
      files: texts.map((file) => ({ name: file.name, text: file.text })),
      pictures: files.length - texts.length,
      renamed,
    },
  };
}

/**
 * `board.export.files`: a board's Markdown, CSV or JSON Canvas files as the answer. It changes
 * nothing, so an agent that may only read is offered it.
 */
export const BOARD_EXPORT_FILES: RequestCommand<BoardExportFilesInput> = {
  kind: "request",
  name: "board.export.files",
  title: "Export a board as Markdown, CSV or JSON Canvas",
  description: "Answers a board as files of an open format: each file's `name` and whole `text`, " +
    "the same ones the Export dialog writes for a person, with each note's worked results. " +
    "`blocks` narrows markdown and csv to some blocks and what their frames hold. `pictures` " +
    "counts the picture files the dialog would write too, and `renamed` lists the names changed so " +
    "every system accepts them. The board is read as it is " +
    "now, your own edits and those of the run you ask in included. A link to a board you may not " +
    "use says only that it is not available to you. An export past 10,000 files or 4,000,000 " +
    "characters is refused, never cut, and says what to ask for instead. A script's run hands back " +
    "far less than that, so call the board_export_files tool itself for whole files, and make the " +
    "call in a script to look at them or work on their text. Nothing on the board changes and " +
    "nothing is written to a folder: only a person chooses one, in the Export dialog.",
  effect: "read",
  input: BOARD_EXPORT_FILES_INPUT,
  output: BOARD_EXPORT_FILES_ANSWER,
  searchWords: [
    "export",
    "download",
    "save",
    "file",
    "files",
    "md",
    "json",
    "spreadsheet",
  ],
  example: { format: "markdown" },
  exampleReads: ".files.map((file) => [file.name, file.text.length])",
  request: () => ({ type: "read", blocks: null, comments: true }),
  works: notesAsked,
  answer: (input, reply, vault, _found, _features, worked) =>
    exportAnswer(input, reply, vault, worked ?? new Map()),
};
