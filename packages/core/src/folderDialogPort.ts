/**
 * @module
 * What the core needs of the folder dialog (ADR-0010), and the dialog that is never available.
 * The dialog itself holds Windows' native libraries, so it lives with the shell host
 * (apps/desktop/dialogThread.ts); the core worker reaches it through the host
 * (coreService.ts), and a core with no host to ask uses NO_FOLDER_DIALOG.
 */
import { NotSupportedError } from "@notorious/validation/errors";

/**
 * How long the core waits for a person to choose. A dialog left open longer is closed with
 * its worker and counts as canceled.
 */
export const DIALOG_TIMEOUT_MS = 30 * 60_000;

/**
 * How long opening File Explorer may take before the core stops waiting.
 */
export const SHOW_TIMEOUT_MS = 15_000;

/**
 * How long asking a drive's free space may take, its worker's start included, before the core
 * stops waiting and exports without knowing it (#1381).
 */
export const SPACE_TIMEOUT_MS = 30_000;

/**
 * A request to choose a folder.
 */
export interface FolderChoice {
  /**
   * What the folder is for, as the dialog's title says it.
   */
  readonly title: string;
  /**
   * The folder the dialog opens in, or null for Windows' own choice.
   */
  readonly startIn: string | null;
}

/**
 * A request to choose where to save one file (ADR-0047).
 */
export interface SaveChoice {
  /**
   * What is being saved, as the dialog's title says it.
   */
  readonly title: string;
  /**
   * The folder the dialog opens in, or null for Windows' own choice.
   */
  readonly startIn: string | null;
  /**
   * The name filled in, extension included.
   */
  readonly fileName: string;
  /**
   * The extension a typed name gets, without its dot.
   */
  readonly extension: string;
  /**
   * The file type's name in the dialog's list.
   */
  readonly typeName: string;
}

/**
 * What the core needs of the folder dialog: whether it can be shown here, choosing a folder,
 * choosing where to save one file, showing a path in File Explorer, and the free space of a
 * folder's drive. In the app the core worker's dialog asks the shell host on the main thread,
 * which holds the native libraries (coreService.ts).
 */
export interface FolderDialogPort {
  readonly available: boolean;
  /**
   * Opens File Explorer with `path` selected; false when Windows can't find it.
   */
  show(path: string, timeoutMs?: number): Promise<boolean>;
  /**
   * The folder the person chose, or null when they canceled.
   */
  choose(request: FolderChoice, timeoutMs?: number): Promise<string | null>;
  /**
   * The file the person chose in the save dialog, or null when they canceled.
   */
  save(request: SaveChoice, timeoutMs?: number): Promise<string | null>;
  /**
   * Opens a web or email address in the person's default browser or mail program (#226,
   * ADR-0119, ADR-0676); false when the system could not. Absent where links can't be opened.
   */
  open?(url: string, timeoutMs?: number): Promise<boolean>;
  /**
   * Whether `open` can reach the system's own library from here, which is not the same as
   * `available`: macOS and Linux open links with no folder dialog. Absent reads as the port's
   * `open` alone deciding; false refuses links by name.
   */
  readonly linksAvailable?: boolean;
  /**
   * The bytes this person may still write on the drive that holds `folder`, or null when that
   * cannot be known (#1381). Absent where the free space can't be asked; an export then writes
   * without knowing it, and a drive that fills is said plainly.
   */
  freeSpace?(folder: string, timeoutMs?: number): Promise<number | null>;
}

/**
 * The folder dialog of a core with no window to show one: it says it is not available and
 * refuses each request by name, as the real dialog does where Windows' libraries are missing.
 */
export const NO_FOLDER_DIALOG: FolderDialogPort = {
  available: false,
  show: () =>
    Promise.reject(new NotSupportedError({ message: "File Explorer can't be opened from here" })),
  choose: () =>
    Promise.reject(
      new NotSupportedError({ message: "Windows' folder dialog is not available here" }),
    ),
  save: () =>
    Promise.reject(
      new NotSupportedError({ message: "Windows' save dialog is not available here" }),
    ),
};
