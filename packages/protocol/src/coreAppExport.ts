/**
 * @module
 *
 * The export formats, results and progress the core reports.
 */
import type { InferReadonly } from "@notorious/validation";
import { ITEM_ID_PATTERN, MAX_NAME } from "./collaboration.ts";
import { WINDOW_EXPORT_FORMATS } from "./pictureTypes.ts";
import { boolean, list, number, object, optional, text } from "./schema.ts";
import { MAX_BOARD_TAGS } from "./blockTag.ts";
import { MAX_LAYER_NAME } from "./boardLayer.ts";
import { FOLDER } from "./coreAppEntries.ts";
import { MAX_LEFT_OUT_PICTURES } from "./replay.ts";

/**
 * The most files one export writes.
 */
export const MAX_EXPORT_FILES = 10_000;

/**
 * The open formats a board, a project or a vault exports to: JSON Canvas, Markdown and CSV.
 */
export const EXPORT_FORMATS = ["canvas", "markdown", "csv"] as const;

/**
 * A board export format.
 */
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/**
 * The formats one board exports to: the open text formats, a PNG, JPEG or SVG picture (#563,
 * #1735), a PDF of its frames (#236), and its Mermaid diagrams' drawings and sources (#1263). A
 * project or a vault exports to the text formats alone: a window paints one board.
 */
export const BOARD_EXPORT_FORMATS = [...EXPORT_FORMATS, ...WINDOW_EXPORT_FORMATS] as const;

/**
 * The formats that write a board's Mermaid diagrams, one file each (#1263).
 */
export const DIAGRAM_EXPORT_FORMATS = ["svg", "mmd"] as const;

/**
 * The formats an agent is answered one Mermaid diagram in (#1263): its drawing as SVG, a PNG of
 * its card, or its source.
 */
export const DIAGRAM_ANSWER_FORMATS = ["svg", "png", "mmd"] as const;

/**
 * A format one board exports to.
 */
export type BoardExportFormat = (typeof BOARD_EXPORT_FORMATS)[number];

/**
 * The largest PNG file one export writes: 12 MB, the file inside the 16 MB of base64 a window
 * paints at most (`MAX_RENDERED_IMAGE`).
 */
export const MAX_EXPORT_PICTURE = 12 * 1024 * 1024;

/**
 * A name an export changed so every system accepts it (#1381): the board's, note's, project's or
 * template's name as it was, its hidden characters shown as U+FFFD, and the file or folder name
 * it was written under.
 */
export const EXPORT_RENAME = object({
  from: text({ max: 300 }),
  to: text({ min: 1, max: 200 }),
});

/**
 * What an export answers: the folder written into, the names of the files written there, and the
 * names it had to change.
 */
export const EXPORT_RESULT = object({
  folder: FOLDER,
  written: list(text({ max: 4_096 }), { max: MAX_EXPORT_FILES }),
  note: optional(text({ max: 500 })),
  // The names the export changed so every system accepts them, as each was and as it was
  // written (#1381); left out when none was.
  renamed: optional(list(EXPORT_RENAME, { max: MAX_EXPORT_FILES })),
});

/**
 * The fields of an export's progress: the files written so far, of all of them. The export
 * worker's report to the core and the core's `export.progress` event carry these two counts.
 */
export const EXPORT_PROGRESS_FIELDS = {
  written: number({ min: 0, max: 1_000_000, whole: true }),
  total: number({ min: 0, max: 1_000_000, whole: true }),
};

/**
 * The data of an `export.progress` event: how far the export under way has got.
 */
export const EXPORT_PROGRESS_COUNTS = object(EXPORT_PROGRESS_FIELDS);

/**
 * The data of a `folder.waiting` event: whether the core has Windows' folder window open to have
 * the person confirm a folder (ADR-0170). `true` as the window opens and `false` as it closes,
 * however it closes (a folder chosen, canceled or a failure), so the Export dialog can say it is
 * waiting only while a window is open. It carries no folder and no title.
 */
export const FOLDER_WAITING = object({ waiting: boolean() });

/**
 * Whether the folder window is open, typed from `FOLDER_WAITING`.
 */
export type FolderWaitingView = InferReadonly<typeof FOLDER_WAITING>;

/**
 * What `app.close.check` answers: whether closing now would lose changes that cannot be saved,
 * and the agents in the middle of a change, by name.
 */
export const CLOSE_CHECK = object({
  unsaved: boolean(),
  agents: list(text({ max: MAX_NAME }), { max: 10 }),
});

/**
 * The names of the tags or the layers a discard left out on one board (#834): each as the board
 * shows it, or the id of one whose name the history does not hold.
 */
export const LEFT_OUT_NAMES = list(text({ max: MAX_LAYER_NAME }), { max: MAX_BOARD_TAGS });

/**
 * The pictures a restore, an undo of a writer's changes or a discard left out on one board because
 * the vault doesn't have their files (#4352): how many blocks, the ids of the first of them, and
 * why, in a sentence a person can read.
 */
export const PICTURES_LEFT_OUT = object({
  count: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  blocks: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_LEFT_OUT_PICTURES }),
  reason: text({ max: 200 }),
});

/**
 * What an export answers, typed from `EXPORT_RESULT`.
 */
export type ExportResultView = InferReadonly<typeof EXPORT_RESULT>;

/**
 * How far an export has got, typed from `EXPORT_PROGRESS_COUNTS`.
 */
export type ExportProgressView = InferReadonly<typeof EXPORT_PROGRESS_COUNTS>;
