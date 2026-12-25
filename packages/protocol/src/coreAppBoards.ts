/**
 * @module
 *
 * The board restore, undo, camera and command answers the core reports.
 */
import type { InferReadonly } from "@notorious/validation";
import { MAX_NAME, MAX_REFUSAL_MESSAGE, WRITER_KINDS } from "./collaboration.ts";
import { boolean, nullable, number, object, oneOf, optional, text, union } from "./schema.ts";
import { BRAND_COLORS_ANSWER } from "./brandColor.ts";
import { TEMPLATE_FRAGMENT_ANSWER, TEMPLATE_LIST_ANSWER } from "./template.ts";
import { AGENT_ANSWER, AGENT_STOPPED, MODEL_TEST } from "./agentModel.ts";
import { AGENT_APPROVAL_ANSWERED, AGENT_TURN_STEPPED } from "./agentTurn.ts";
import { PROVIDER_MODELS } from "./providers.ts";
import { AGENT_CHANGED, AGENT_KEY_MADE, AGENT_LIST, AGENT_REVOKED } from "./agentKeys.ts";
import { HOME_ANSWER } from "./homeChoices.ts";
import { MAX_UNDO_SINCE } from "./replay.ts";
import { CHANGED_PAGE, LOOK_SINCE } from "./boardPoint.ts";
import { BOARD_PREVIEW_QUEUED, BOARD_PREVIEW_READ } from "./boardPreview.ts";
import { EMBED_PREVIEW_READ } from "./embedPreview.ts";
import { DEVICE_STATE_KEPT, DEVICE_STATE_READ } from "./deviceState.ts";
import { COUNT, FOLDER, ID, OPEN_SOURCE_NOTICES } from "./coreAppEntries.ts";
import { APP_SNAPSHOT, TREE_CHANGE } from "./coreAppSnapshots.ts";
import { THREAD_DISCARDED, THREAD_STATE } from "./coreAppThreads.ts";
import { EXPORT_RESULT, LEFT_OUT_NAMES, PICTURES_LEFT_OUT } from "./coreAppExport.ts";

/**
 * What `vault.board.restore.plan` and `vault.board.restore` answer (#454, ADR-0244): the board,
 * the change it goes back to (`point`, -1 for before its first change, `clamped` when the point
 * asked for was outside the history and was moved to its edge) and when that change was made, how
 * many blocks and connectors the restore adds, changes and removes, how many it cannot put back
 * (`kept`), the note its change carries, and whether there is `nothing` to do (the board already
 * is as it was). `restored` is true once the restore ran, always false for the plan; `refused`
 * says why the board did not take it, or is null. The tags and layers a block added back comes
 * back without, the reactions of other people it does not put back, and the pictures whose file
 * the vault doesn't have (`picturesLeftOut`, #4352), are left out when none.
 */
export const BOARD_RESTORE = object({
  board: ID,
  point: number({ min: -1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  time: COUNT,
  clamped: boolean(),
  nothing: boolean(),
  blocks: object({ added: COUNT, changed: COUNT, removed: COUNT }),
  connectors: object({ added: COUNT, changed: COUNT, removed: COUNT }),
  kept: COUNT,
  note: text({ max: MAX_REFUSAL_MESSAGE }),
  restored: boolean(),
  refused: nullable(text({ max: MAX_REFUSAL_MESSAGE })),
  tagsLeftOut: optional(LEFT_OUT_NAMES),
  layersLeftOut: optional(LEFT_OUT_NAMES),
  reactionsLeftOut: optional(COUNT),
  picturesLeftOut: optional(PICTURES_LEFT_OUT),
});

/**
 * What restoring a board to a point of its history planned or did, typed from `BOARD_RESTORE`.
 */
export type BoardRestoreView = InferReadonly<typeof BOARD_RESTORE>;

/**
 * What `vault.board.writer.undo.plan` and `vault.board.writer.undo` answer (#456, ADR-0245): the
 * board, the writer, `since` (the time asked for) and the last change made by then (`point`, -1
 * for before the first change, `clamped` when the time was before the board's first change or
 * after its last), how many of the board's changes after it there were (`span`) and how many of
 * those were the writer's (`changes`), how many blocks and connectors taking them back restores,
 * how many it leaves as they are because another writer changed them since (`kept`), the note its
 * change carries, and whether there is `nothing` to do. `undone` is true once the change ran,
 * always false for the plan; `refused` says why the board did not take it, or is null. The tags
 * and layers a block added back comes back without, the reactions of other people it does not
 * put back, and the pictures whose file the vault doesn't have (`picturesLeftOut`, #4352), are
 * left out when none.
 */
export const BOARD_AUTHOR_UNDO = object({
  board: ID,
  author: object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) }),
  since: number({ min: 0, max: MAX_UNDO_SINCE }),
  point: number({ min: -1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  clamped: boolean(),
  span: COUNT,
  changes: COUNT,
  blocks: COUNT,
  connectors: COUNT,
  kept: COUNT,
  note: text({ max: MAX_REFUSAL_MESSAGE }),
  nothing: boolean(),
  undone: boolean(),
  refused: nullable(text({ max: MAX_REFUSAL_MESSAGE })),
  tagsLeftOut: optional(LEFT_OUT_NAMES),
  layersLeftOut: optional(LEFT_OUT_NAMES),
  reactionsLeftOut: optional(COUNT),
  picturesLeftOut: optional(PICTURES_LEFT_OUT),
});

/**
 * What undoing one author's changes since a time planned or did, typed from `BOARD_AUTHOR_UNDO`.
 */
export type BoardAuthorUndoView = InferReadonly<typeof BOARD_AUTHOR_UNDO>;

/**
 * What `app.board.reopen` answers: whether the stopped board was opened again.
 */
export const BOARD_REOPENED = object({ reopened: boolean() });

/**
 * A board's camera as this device keeps it (`app.board.camera.save`): the board point at the
 * center of the screen and the zoom, so a board reopened in a smaller window keeps the same
 * middle. The zoom limits are the view commands'; the canvas clamps a camera again as it shows
 * it.
 */
export const BOARD_CAMERA = object({
  x: number({ min: -1e9, max: 1e9, description: "Board units from the origin" }),
  y: number({ min: -1e9, max: 1e9, description: "Board units from the origin" }),
  zoom: number({ min: 0.01, max: 4, description: "Screen pixels per board unit" }),
});

/**
 * A board's camera, typed from `BOARD_CAMERA`.
 */
export type BoardCameraView = InferReadonly<typeof BOARD_CAMERA>;

/**
 * What `app.board.camera.read` answers: the camera this device last showed the board at, or
 * null when it has none (or what it kept no longer reads as a camera).
 */
export const BOARD_CAMERA_READ = object({ camera: nullable(BOARD_CAMERA) });

/**
 * What `app.board.camera.save` answers: whether the camera was kept. A board the open vault
 * does not hold is not.
 */
export const BOARD_CAMERA_SAVED = object({ saved: boolean() });

/**
 * What `command.run` answers, by the command: a tree change, the app, an export, a board's camera,
 * a thread's state, the built-in agent's answer, the answer to its approval card and a turn's Undo
 * or Redo (#3846), the model menu's lists (#3845), the notices, a Home choice, a board's details,
 * what others changed on a board (#4348) or where the person last looked at it (#4330). A board's
 * part host reads the reply of every command against this union, so an answer the chat reads on a
 * board must be a member: one that is not is refused as unreadable there, though Home, which reads
 * it against the schema the caller names, takes it (#3845, #3846).
 */
export const COMMAND_ANSWER = union([
  TREE_CHANGE,
  APP_SNAPSHOT,
  EXPORT_RESULT,
  object({ shown: boolean() }),
  BOARD_REOPENED,
  BOARD_CAMERA_READ,
  BOARD_CAMERA_SAVED,
  DEVICE_STATE_READ,
  DEVICE_STATE_KEPT,
  BOARD_PREVIEW_READ,
  BOARD_PREVIEW_QUEUED,
  EMBED_PREVIEW_READ,
  THREAD_DISCARDED,
  BOARD_RESTORE,
  BOARD_AUTHOR_UNDO,
  THREAD_STATE,
  AGENT_ANSWER,
  MODEL_TEST,
  AGENT_STOPPED,
  AGENT_APPROVAL_ANSWERED,
  AGENT_TURN_STEPPED,
  PROVIDER_MODELS,
  TEMPLATE_FRAGMENT_ANSWER,
  TEMPLATE_LIST_ANSWER,
  BRAND_COLORS_ANSWER,
  OPEN_SOURCE_NOTICES,
  AGENT_LIST,
  AGENT_KEY_MADE,
  AGENT_CHANGED,
  AGENT_REVOKED,
  HOME_ANSWER,
  CHANGED_PAGE,
  LOOK_SINCE,
]);

/**
 * What `app.folder.choose` answers: the folder the person chose, or null when they canceled.
 */
export const FOLDER_CHOSEN = nullable(FOLDER);
