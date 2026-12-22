/**
 * @module
 * Where the webview keeps its own data while `deno task dev` runs the app (#1200, ADR-0329).
 * WebView2 keeps a profile (caches, page storage, crash dumps) in the folder named by
 * `WEBVIEW2_USER_DATA_FOLDER`, and without it in `<program>.WebView2` beside the program. Under
 * `deno desktop --hmr` the program is laufey's own `laufey_webview.exe` in Deno's cache, and every
 * `deno desktop` build copies that folder, profile and all, beside `notorious.exe`. The variable
 * has to be in the program's environment when it starts: laufey creates the WebView2 environment
 * on its own thread 10 to 15 ms after the runtime starts, so the app cannot set it for itself.
 * `deno task dev` starts the app, so it sets the variable to `webview` inside the app data folder.
 *
 * A person who set the variable already keeps their folder, which must be absolute: WebView2
 * resolves a relative one against the program's folder, the place this module keeps it out of.
 * A folder that cannot be made or written is an honest refusal before the app starts, never a
 * webview that falls back to a folder of its own choosing.
 *
 * ```mermaid
 * flowchart TD
 *   Start([deno task dev]) --> Windows{Windows?}
 *   Windows -->|no| Skip([no WebView2: nothing to set])
 *   Windows -->|yes| Own{WEBVIEW2_USER_DATA_FOLDER set?}
 *   Own -->|yes, absolute| Make
 *   Own -->|yes, relative or hostile| Refuse([say why, the app does not start])
 *   Own -->|no| AppData[app data folder\webview]
 *   AppData -->|APPDATA missing| Refuse
 *   AppData --> Make[make the folder, write and remove a check file]
 *   Make -->|cannot| Refuse
 *   Make --> Ready([the app starts with the variable set])
 * ```
 */
import { appDataFolder, AppStateError, type Platform } from "@notorious/vault";
import { loggedFallback } from "@notorious/validation/errorReports";

/**
 * The variable WebView2 reads, when its environment is created, for the folder of its profile.
 */
export const WEBVIEW_DATA_VARIABLE = "WEBVIEW2_USER_DATA_FOLDER";

/**
 * The name of the folder inside the app data folder that holds the webview's profile.
 */
export const WEBVIEW_FOLDER_NAME = "webview";

/**
 * The longest folder this module hands WebView2. Windows' own limit for a long path is 32,767
 * characters; a value past this is not a folder a person chose.
 */
export const MAX_WEBVIEW_FOLDER_LENGTH = 4_096;

/**
 * A Windows path from the root of a drive (`C:\`) or of a share (`\\server\share`).
 */
const ABSOLUTE_WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/])/;

/**
 * A control or format character (a direction override, a zero-width space): a folder holding
 * one reads as another, and no folder a person chose holds one.
 */
const CONTROL_CHARACTER = /[\p{Cc}\p{Cf}]/u;

/**
 * The failures a folder that cannot be had is expected to meet.
 */
const FOLDER_FAILURES = [
  Deno.errors.PermissionDenied,
  Deno.errors.AlreadyExists,
  Deno.errors.NotFound,
  Deno.errors.NotADirectory,
];

/**
 * What can be said of a failure in a line.
 */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The webview data folder inside the Windows app data folder `appFolder`.
 */
export function webviewFolderIn(appFolder: string): string {
  return `${appFolder.replace(/[\\/]+$/, "")}\\${WEBVIEW_FOLDER_NAME}`;
}

/**
 * The file system calls that make the folder and prove it can be written.
 */
export interface WebviewFolderFiles {
  /**
   * Makes `path` and the folders above it, doing nothing when it is there.
   */
  makeFolder(path: string): Promise<void>;
  /**
   * Makes an empty file inside `folder` and answers its path.
   */
  makeCheckFile(folder: string): Promise<string>;
  /**
   * Removes the file at `path`.
   */
  remove(path: string): Promise<void>;
}

/**
 * The real file system.
 */
export const DENO_WEBVIEW_FOLDER_FILES: WebviewFolderFiles = {
  makeFolder: (path) => Deno.mkdir(path, { recursive: true }),
  makeCheckFile: (folder) => Deno.makeTempFile({ dir: folder, prefix: ".write-check-" }),
  remove: (path) => Deno.remove(path),
};

/**
 * The webview's data folder for the app's start: none needed off Windows, a folder made and
 * proven writable, or why the app cannot start.
 */
export type WebviewFolder =
  | { readonly kind: "not-needed" }
  | { readonly kind: "ready"; readonly folder: string }
  | { readonly kind: "refused"; readonly reason: string };

/**
 * Why a folder the person named cannot be handed to WebView2, or null when it can.
 */
export function ownFolderProblem(value: string): string | null {
  if (value.length > MAX_WEBVIEW_FOLDER_LENGTH) {
    return `${WEBVIEW_DATA_VARIABLE} is longer than ${MAX_WEBVIEW_FOLDER_LENGTH} characters`;
  }
  if (CONTROL_CHARACTER.test(value)) {
    return `${WEBVIEW_DATA_VARIABLE} holds a control or format character`;
  }
  if (!ABSOLUTE_WINDOWS_PATH.test(value)) {
    return `${WEBVIEW_DATA_VARIABLE} must name an absolute folder; WebView2 puts a relative one ` +
      "beside the program";
  }
  return null;
}

/**
 * The folder to use: the person's own when they set the variable, otherwise `webview` in the
 * app data folder. Answers a refusal when neither can be had.
 */
function chosenFolder(env: (name: string) => string | undefined): WebviewFolder {
  const own = env(WEBVIEW_DATA_VARIABLE);
  if (own !== undefined && own !== "") {
    const problem = ownFolderProblem(own);
    return problem === null ? { kind: "ready", folder: own } : { kind: "refused", reason: problem };
  }
  try {
    return { kind: "ready", folder: webviewFolderIn(appDataFolder("windows", env)) };
  } catch (error) {
    // The one failure expected here is an APPDATA that is missing or not absolute.
    if (!(error instanceof AppStateError)) throw error;
    return { kind: "refused", reason: error.message };
  }
}

/**
 * Chooses the webview's data folder for `deno task dev`, makes it and proves it can be written
 * by making and removing a check file. A failure is answered as a refusal that names the folder,
 * and one a folder is not expected to meet is logged too; nothing is thrown for a folder that
 * cannot be had.
 */
export async function prepareWebviewFolder(
  env: (name: string) => string | undefined,
  options: { readonly platform?: Platform; readonly files?: WebviewFolderFiles } = {},
): Promise<WebviewFolder> {
  if ((options.platform ?? currentPlatform()) !== "windows") return { kind: "not-needed" };
  const chosen = chosenFolder(env);
  if (chosen.kind !== "ready") return chosen;
  const files = options.files ?? DENO_WEBVIEW_FOLDER_FILES;
  try {
    await files.makeFolder(chosen.folder);
    await files.remove(await files.makeCheckFile(chosen.folder));
    return chosen;
  } catch (error) {
    // Any failure here means WebView2 could not keep its profile there either, so the person is
    // told which folder. The failures a folder is expected to meet (no permission, a file in the
    // way, a drive that is gone) are the answer; any other also goes to the log.
    const reason = `cannot write ${chosen.folder}: ${messageOf(error)}`;
    return {
      kind: "refused",
      reason: loggedFallback(error, reason, "process", ...FOLDER_FAILURES),
    };
  }
}

/**
 * The platform this process runs on, as the app data folder names it.
 */
function currentPlatform(): Platform {
  if (Deno.build.os === "windows") return "windows";
  return Deno.build.os === "darwin" ? "darwin" : "linux";
}
