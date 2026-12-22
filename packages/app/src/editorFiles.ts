/**
 * @module
 * The board's side of the files a plugin's board editor opens, keeps and saves (ADR-0400): the
 * system's Open dialog through the board's screen, a file kept in the vault through the core's
 * `file.store`, a picture shown from its bytes at once, Windows' Save dialog through the core's
 * `app.file.save` where the app can show it, and a row's file written outside the vault by the
 * core's `app.table.file.save`. The page never writes a file: each one goes to the core as bytes
 * and a name, and the core reads its kind, its size and its name again in the vault worker's
 * fence, whatever the editor read of it.
 *
 * ```mermaid
 * flowchart LR
 *   EDITOR["The plugin's editor"] -->|"storeFile"| STORE["file.store: the core keeps it"]
 *   EDITOR -->|"saveDialog"| DIALOG["app.file.save: Windows' Save dialog"]
 *   EDITOR -->|"saveRowFile"| SAVE["app.table.file.save: the core writes it"]
 *   EDITOR -->|"primePicture"| PICTURES["PictureDirectory.prime"]
 *   EDITOR -->|"openFiles"| SCREEN["The board's screen: the Open dialog"]
 * ```
 */
import { EXPORT_RESULT, type ImageAsset } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";
import { bytesToBase64Sliced } from "./base64.ts";
import type { Bridge } from "./bridge.ts";
import { splitPath } from "./folderField.tsx";
import type { BoardEditorHost } from "./plugins/boardEditor.ts";
import type {
  FileChoice,
  FileSource,
  SavedFiles,
  SaveDialog,
  SavePlace,
} from "./plugins/boardFiles.ts";
import { useAppStore } from "./store/appStore.ts";

/**
 * The longest name a kept file is sent with; the core cuts and cleans it again.
 */
const MAX_SENT_NAME = 1_024;

/**
 * What the board's file parts are made from: the board, the bridge to the core, the board's
 * pictures, and the screen's Open dialog where there is one.
 */
export interface EditorFileParts {
  readonly board: string;
  readonly bridge: Pick<Bridge, "call">;
  prime(image: ImageAsset, bytes: Uint8Array): void;
  openFiles?(choice: FileChoice): Promise<readonly FileSource[]>;
}

/**
 * Windows' Save dialog through the core's `app.file.save`, or null where the app cannot show one.
 * It is asked for each time, since the app may not show one.
 */
export function saveDialogOf(bridge: Pick<Bridge, "call">): SaveDialog | null {
  if (useAppStore.getState().app?.folderDialog !== true) return null;
  return async (request) => {
    const path = await bridge.call("app.file.save", { ...request });
    return path === null ? null : splitPath(path);
  };
}

/**
 * Writes the original picture of image `block` of `board` where the person chose, through the
 * core's `app.image.file.save` (#1896): the core reads the picture from the vault, never the page.
 */
export async function saveImageFile(
  bridge: Pick<Bridge, "call">,
  board: string,
  save: SavePlace & { readonly block: string },
): Promise<SavedFiles> {
  const answer = await bridge.call("command.run", {
    command: "app.image.file.save",
    input: { board, ...save },
  });
  const written = check(EXPORT_RESULT, answer);
  if (!written.ok) {
    throw new FormatError({ message: "the core answered a save without its files" });
  }
  return written.value;
}

/**
 * The file parts of a board editor's host, over `parts`.
 */
export function editorFiles(
  parts: EditorFileParts,
): Pick<
  BoardEditorHost,
  "openFiles" | "storeFile" | "primePicture" | "saveDialog" | "saveRowFile"
> {
  const { bridge } = parts;
  return {
    openFiles: (choice) => parts.openFiles?.(choice) ?? Promise.resolve([]),
    storeFile: async (file) =>
      await bridge.call("file.store", {
        data: await bytesToBase64Sliced(file.bytes),
        name: file.name.slice(0, MAX_SENT_NAME).toWellFormed() || "File",
      }),
    primePicture: (picture, bytes) => parts.prime(picture, bytes),
    saveDialog: () => saveDialogOf(bridge),
    saveRowFile: async (save) => {
      const answer = await bridge.call("command.run", {
        command: "app.table.file.save",
        input: { board: parts.board, ...save },
      });
      const written = check(EXPORT_RESULT, answer);
      if (!written.ok) {
        throw new FormatError({ message: "the core answered a save without its files" });
      }
      return written.value;
    },
  };
}
