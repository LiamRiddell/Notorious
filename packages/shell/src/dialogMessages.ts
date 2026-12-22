/**
 * @module
 * The dialog worker's messages. The core sends `dialog.folder` with the dialog's title and the
 * folder it starts in; the worker shows Windows' folder dialog (win32Dialog.ts) and answers
 * `dialog.reply` with the chosen folder, or null when the person canceled. The core sends
 * `dialog.show` with a path, and the worker opens File Explorer on it (Show in File Explorer).
 * The core sends `dialog.open` with a web or email address, and the worker opens it in the
 * person's default browser or mail program (#226, ADR-0119). The core sends `dialog.space` with a
 * folder, and the worker answers the free space of the drive that holds it, or null when Windows
 * cannot say (#1381). Every field is read before Windows is asked, so a malformed request never
 * reaches it.
 */
import {
  type ErrorReply,
  errorReply,
  MAX_DIALOG_TITLE,
  MAX_HREF,
  MAX_START_FOLDER,
  MESSAGE_ID,
  readHref,
} from "@notorious/protocol";
import {
  boolean,
  check,
  fieldsOf,
  type InferReadonly,
  literal,
  nullable,
  number,
  object,
  ownField,
  refine,
  text,
  union,
} from "@notorious/validation";
import { ArgumentError, NotSupportedError } from "@notorious/validation/errors";
import type { FolderRequest, SaveRequest } from "./win32Dialog.ts";
import { spaceQueryPath } from "./win32Space.ts";

export { MAX_DIALOG_TITLE, MAX_START_FOLDER };

/**
 * A `dialog.folder` request's fields: the dialog's title, never blank, and the folder it starts
 * in, a path without a NUL, or null (or empty) for Windows' own choice.
 */
const FOLDER_FIELDS = fieldsOf({
  title: refine(
    text({ max: MAX_DIALOG_TITLE }),
    (title) => title.trim() !== "",
    `must be text of 1 to ${MAX_DIALOG_TITLE} characters`,
  ),
  startIn: nullable(
    refine(text({ max: MAX_START_FOLDER }), (path) => !path.includes("\0"), "is not a path"),
  ),
});

/**
 * Reads a `dialog.folder` request's fields, or answers why they cannot be used.
 */
export function readFolderRequest(message: unknown): FolderRequest | string {
  const read = check(FOLDER_FIELDS, message, "dialog.folder");
  if (!read.ok) return `${read.problem.path}: ${read.problem.message}`;
  const { title, startIn } = read.value;
  return { title, startIn: startIn === "" ? null : startIn };
}

/**
 * An absolute Windows path: a drive letter, or a network share's double backslash.
 */
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/?*:<>|"]+[\\/])/;

/**
 * True for a path Windows can show: absolute, with no control character, and no wildcard
 * Windows would read as a pattern.
 */
function isShowablePath(path: string): boolean {
  const control = [...path].some((character) => character.charCodeAt(0) < 0x20);
  return !control && !/[*?"<>|]/.test(path) && ABSOLUTE_PATH.test(path);
}

/**
 * A `dialog.show` request's path. The core decides which places may be shown; the worker only
 * refuses what is not a plain absolute path.
 */
const SHOW_FIELDS = fieldsOf({
  path: refine(
    text({ min: 1, max: MAX_START_FOLDER }),
    isShowablePath,
    "is not an absolute Windows path",
  ),
});

/**
 * Reads a `dialog.show` request's path, or throws why it cannot be used.
 */
export function readShowPath(message: unknown): string {
  const read = check(SHOW_FIELDS, message, "dialog.show");
  if (!read.ok) throw refusedField(read.problem);
  return read.value.path;
}

/**
 * A `dialog.open` request's address (#226): a web page or an email address, exactly as
 * `readHref` keeps it; a block link, another scheme or anything else is refused.
 */
const OPEN_FIELDS = fieldsOf({
  url: refine(
    text({ min: 1, max: MAX_HREF }),
    (url) => readHref(url) === url && !url.startsWith("notorious:"),
    "is not a web or email address",
  ),
});

/**
 * Reads a `dialog.open` request's address, or throws why it cannot be used.
 */
export function readOpenUrl(message: unknown): string {
  const read = check(OPEN_FIELDS, message, "dialog.open");
  if (!read.ok) throw refusedField(read.problem);
  return read.value.url;
}

/**
 * A `dialog.space` request's folder (#1381): an absolute Windows folder that does not climb out
 * with `..`, as `spaceQueryPath` reads it.
 */
const SPACE_FIELDS = fieldsOf({
  folder: refine(
    text({ min: 1, max: MAX_START_FOLDER }),
    (folder) => spaceQueryPath(folder) !== null,
    "is not an absolute Windows folder",
  ),
});

/**
 * Reads a `dialog.space` request's folder, or throws why it cannot be used.
 */
export function readSpaceFolder(message: unknown): string {
  const read = check(SPACE_FIELDS, message, "dialog.space");
  if (!read.ok) throw refusedField(read.problem);
  return read.value.folder;
}

/**
 * The ArgumentError for a request field that does not read: the field's path and the problem,
 * the words the worker answers `invalid_message` with.
 */
function refusedField(problem: { readonly path: string; readonly message: string }): ArgumentError {
  return new ArgumentError({ message: `${problem.path}: ${problem.message}`, part: "shell" });
}

/**
 * The longest file name the save dialog fills in.
 */
export const MAX_FILE_NAME = 200;

/**
 * The control characters, from the first to the unit separator, as a character class range.
 */
const CONTROLS = `${String.fromCodePoint(0)}-${String.fromCodePoint(0x1f)}`;

/**
 * A plain file name: no folder separator, nothing Windows refuses, no control character, and
 * not ending in a dot or a space.
 */
const FILE_NAME = new RegExp(`^[^<>:"/\\\\|?*${CONTROLS}]*[^<>:"/\\\\|?*${CONTROLS}. ]$`);

/**
 * A `dialog.save` request's fields: the dialog's title, the folder it opens in, the file name
 * filled in, its extension and its type's name.
 */
const SAVE_FIELDS = fieldsOf({
  title: refine(
    text({ max: MAX_DIALOG_TITLE }),
    (title) => title.trim() !== "",
    `must be text of 1 to ${MAX_DIALOG_TITLE} characters`,
  ),
  startIn: nullable(
    refine(text({ max: MAX_START_FOLDER }), (path) => !path.includes("\0"), "is not a path"),
  ),
  fileName: text({ min: 1, max: MAX_FILE_NAME, pattern: FILE_NAME }),
  extension: text({ min: 1, max: 16, pattern: /^[a-z0-9]+$/ }),
  typeName: refine(text({ min: 1, max: 60 }), (name) => name.trim() !== "", "must not be blank"),
});

/**
 * A `dialog.save` request as read.
 */
export type SaveDialogRequest = InferReadonly<typeof SAVE_FIELDS>;

/**
 * Reads a `dialog.save` request's fields, or answers why they cannot be used.
 */
export function readSaveRequest(message: unknown): SaveRequest | string {
  const read = check(SAVE_FIELDS, message, "dialog.save");
  if (!read.ok) return `${read.problem.path}: ${read.problem.message}`;
  const { title, startIn, fileName, extension, typeName } = read.value;
  return { title, startIn: startIn === "" ? null : startIn, fileName, extension, typeName };
}

/**
 * What a `dialog.folder` request answers: the chosen folder, or null when the person canceled.
 */
export const FOLDER_ANSWER = object({ folder: nullable(text({ max: MAX_START_FOLDER })) });

/**
 * What a `dialog.show` request answers: whether Windows found the path.
 */
export const SHOW_ANSWER = object({ shown: boolean() });

/**
 * What a `dialog.save` request answers: the chosen file, or null when the person canceled.
 */
export const SAVE_ANSWER = object({ file: nullable(text({ max: MAX_START_FOLDER })) });

/**
 * What a `dialog.space` request answers: the bytes this person may still write on the folder's
 * drive, or null when Windows cannot say (#1381).
 */
export const SPACE_ANSWER = object({
  free: nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
});

/**
 * The dialog worker's answer to a request, by the request's id.
 */
export const DIALOG_REPLY = object({
  type: literal("dialog.reply"),
  id: MESSAGE_ID,
  value: union([FOLDER_ANSWER, SHOW_ANSWER, SAVE_ANSWER, SPACE_ANSWER]),
});

/**
 * The dialog worker's answer to a request.
 */
export type DialogReply = InferReadonly<typeof DIALOG_REPLY>;

/**
 * Everything the dialog worker posts for a dialog request: its answer, or an error naming why.
 */
export type DialogPost = DialogReply | ErrorReply;

/**
 * What the dialog worker does for the core: show the folder dialog, show the save dialog, and
 * open File Explorer.
 */
export interface DialogCalls {
  readonly choose: (request: FolderRequest) => string | null;
  readonly show: (path: string) => boolean;
  /**
   * Shows the save dialog; absent for a worker that only chooses folders.
   */
  readonly save?: (request: SaveRequest) => string | null;
  /**
   * Opens a web or email address in the default program (#226); absent for a worker that only
   * chooses folders.
   */
  readonly open?: (url: string) => boolean;
  /**
   * The free space of the drive that holds a folder, or null when Windows cannot say (#1381);
   * absent for a worker that only chooses folders.
   */
  readonly space?: (folder: string) => number | null;
}

/**
 * The message types the dialog worker takes.
 */
const DIALOG_TYPES: ReadonlySet<unknown> = new Set([
  "dialog.folder",
  "dialog.show",
  "dialog.save",
  "dialog.open",
  "dialog.space",
]);

/**
 * Reads a request's fields and answers what showing it runs; throws on a malformed request.
 */
function dialogRun(type: unknown, data: unknown, calls: DialogCalls): () => DialogReply["value"] {
  if (type === "dialog.show") {
    const path = readShowPath(data);
    return () => ({ shown: calls.show(path) });
  }
  if (type === "dialog.open") {
    const url = readOpenUrl(data);
    const open = calls.open;
    if (open === undefined) {
      throw new NotSupportedError({ message: "this worker does not open links", part: "shell" });
    }
    return () => ({ shown: open(url) });
  }
  if (type === "dialog.space") return spaceRun(data, calls);
  if (type === "dialog.save") {
    const request = readSaveRequest(data);
    if (typeof request === "string") throw new ArgumentError({ message: request, part: "shell" });
    const save = calls.save;
    if (save === undefined) {
      throw new NotSupportedError({
        message: "this worker does not show the save dialog",
        part: "shell",
      });
    }
    return () => ({ file: save(request) });
  }
  const request = readFolderRequest(data);
  if (typeof request === "string") throw new ArgumentError({ message: request, part: "shell" });
  return () => ({ folder: calls.choose(request) });
}

/**
 * Reads a `dialog.space` request's folder and answers what asking Windows runs; throws on a
 * malformed request or a worker that cannot ask.
 */
function spaceRun(data: unknown, calls: DialogCalls): () => DialogReply["value"] {
  const folder = readSpaceFolder(data);
  const space = calls.space;
  if (space === undefined) {
    throw new NotSupportedError({ message: "this worker does not read free space", part: "shell" });
  }
  return () => ({ free: space(folder) });
}

/**
 * Takes `dialog.folder` (shows the dialog through `choose`, answering `{ folder }`),
 * `dialog.save` (shows the save dialog through `save`, answering `{ file }`), `dialog.show`
 * (opens File Explorer on a path through `show`, answering `{ shown }`) and `dialog.space` (the
 * free space of a folder's drive through `space`, answering `{ free }`), and posts the answer. Answers false for any other message, so the protocol's own handling sees
 * it. `calls` may be the folder dialog alone, for a worker that only chooses folders.
 */
export function handleDialogMessage(
  data: unknown,
  post: (reply: DialogPost) => void,
  calls: DialogCalls | DialogCalls["choose"],
): boolean {
  const type = ownField(data, "type");
  if (!DIALOG_TYPES.has(type)) return false;
  const read = check(MESSAGE_ID, ownField(data, "id"));
  const id = read.ok ? read.value : null;
  if (id === null) {
    post(errorReply(null, "invalid_message", `${type} needs an id`));
    return true;
  }
  const dialogCalls: DialogCalls = typeof calls === "function"
    ? { choose: calls, show: () => false }
    : calls;
  // Every field is read before Windows is asked anything.
  let run: () => DialogReply["value"];
  try {
    run = dialogRun(type, data, dialogCalls);
  } catch (error) {
    post(errorReply(id, "invalid_message", error instanceof Error ? error.message : "invalid"));
    return true;
  }
  try {
    post({ type: "dialog.reply", id, value: run() });
  } catch (error) {
    post(errorReply(id, "handler_failed", error instanceof Error ? error.message : "failed"));
  }
  return true;
}
