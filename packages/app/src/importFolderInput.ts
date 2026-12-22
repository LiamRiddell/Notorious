/**
 * @module
 * The board's folder choice and what it does with the folder chosen (#1663): every
 * `.canvas` file an export wrote becomes a board of its own beside the board shown, its pictures
 * and row files stored in this vault from the export's copies (`importFolder.ts`), each board
 * filled through the same registered commands any import uses. A folder refused whole says why
 * and imports nothing; a board that will not read is said by name and the others still come in.
 */
import { failure } from "./boardMessage.ts";
import { importJsonCanvas } from "@notorious/model/import";
import type { ImageAsset, RowFile } from "@notorious/protocol";
import { bytesToBase64Sliced } from "./base64.ts";
import type { Bridge } from "./bridge.ts";
import { importAsBoard } from "./boardScreen/boardImport.tsx";
import {
  assetsNeeded,
  boardNameOf,
  exportedBoards,
  exportedCopy,
  type FolderFile,
  type FolderProblem,
  foreignPictures,
  MAX_FOLDER_ASSET_BYTES,
  storeAssets,
  withForeignPictures,
  withinBlockLimit,
  withStoredAssets,
} from "./importFolder.ts";
import { translate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The words for a folder refused whole.
 */
const PROBLEM_WORDS: Readonly<Record<FolderProblem, MessageId>> = Object.freeze({
  no_canvas: "importFolder.noCanvas",
  too_many_files: "importFolder.tooManyFiles",
  too_many_boards: "importFolder.tooManyBoards",
  too_large: "importFolder.tooLarge",
});

/**
 * Opens the board's Import: its file field (`fileField`, the id of the field in the board's screen)
 * or, with `folder`, the dialog for a folder an export wrote (`chooseFolder`).
 */
export function chooseImport(
  folder: boolean | undefined,
  bridge: Bridge,
  board: string,
  fileField: string,
): void {
  if (folder === true) chooseFolder(bridge, board);
  else document.getElementById(fileField)?.click();
}

/**
 * Opens the system's dialog for a folder, never a file, and imports what it holds as boards beside
 * the board shown. The field is made for the one choice and let go after it.
 */
export function chooseFolder(bridge: Bridge, board: string): void {
  const field = document.createElement("input");
  field.type = "file";
  // Chromium's folder choice: every file inside, each with its path from the folder.
  field.setAttribute("webkitdirectory", "");
  field.addEventListener("change", () => {
    void importFolder({ bridge, board }, [...(field.files ?? [])].map(folderFileOf));
  });
  field.click();
}

/**
 * A file the dialog handed over, by its path inside the folder chosen.
 */
function folderFileOf(file: File): FolderFile {
  // The path starts with the folder's own name; what is inside it follows the first `/`.
  const relative = file.webkitRelativePath === "" ? file.name : file.webkitRelativePath;
  const inside = relative.slice(relative.indexOf("/") + 1);
  return {
    path: inside,
    size: file.size,
    read: async () => new Uint8Array(await file.arrayBuffer()),
  };
}

/**
 * Imports every canvas of a folder chosen as a board of its own, or says why not.
 */
export async function importFolder(
  where: { readonly bridge: Bridge; readonly board: string },
  files: readonly FolderFile[],
): Promise<void> {
  const store = useBoardStore.getState();
  if (files.length === 0) return;
  const plan = exportedBoards(files);
  if (!plan.ok) {
    return store.refuse({
      title: translate(PROBLEM_WORDS[plan.problem]),
      description: translate("scr.noImport"),
    });
  }
  const byPath = new Map(files.map((file) => [file.path, file]));
  const budget = { spent: 0 };
  let boards = 0;
  let missing = 0;
  for (const canvas of plan.canvases) {
    const brought = await importCanvas(where, canvas, byPath, budget);
    if (brought === null) continue;
    boards += 1;
    missing += brought;
  }
  store.notify(translate("importFolder.done", { boards, missing }), boards);
}

/**
 * Imports one canvas as a board, answering how many of its pictures and files did not come, or
 * null when the canvas would not read, which is said by its name.
 */
async function importCanvas(
  where: { readonly bridge: Bridge; readonly board: string },
  canvas: FolderFile,
  files: ReadonlyMap<string, FolderFile>,
  budget: { spent: number },
): Promise<number | null> {
  const name = boardNameOf(canvas.path);
  const read = importJsonCanvas(new TextDecoder().decode(await canvas.read()));
  if (!read.ok || !withinBlockLimit(read)) {
    useBoardStore.getState().say(failure(translate("importFolder.boardRefused", { board: name })));
    return null;
  }
  const stored = await storeAssets(
    assetsNeeded(read.blocks),
    (asset) => exportedCopy(files, canvas.path, asset),
    {
      picture: (bytes) => storedPicture(where.bridge, bytes),
      rowFile: (bytes, fileName) => storedRowFile(where.bridge, bytes, fileName),
    },
    budget,
  );
  const pointed = withStoredAssets(read, stored);
  // The pictures another tool's file nodes name become images (#1896); a path outside the folder
  // is refused in plain words and stays a note.
  const foreign = foreignPictures(read.blocks, canvas.path, files);
  const kept = await storedForeign(where.bridge, foreign.found, budget);
  if (foreign.outside > 0) {
    useBoardStore.getState().say(
      failure(translate("importFolder.pictureOutside", { board: name, count: foreign.outside })),
    );
  }
  await importAsBoard(
    where.bridge,
    where.board,
    name,
    withForeignPictures(pointed.result, kept),
  );
  return pointed.missing + foreign.outside + foreign.missing + (foreign.found.length - kept.size);
}

/**
 * Stores each foreign picture found in the folder in this vault, by the key of the block that
 * names it; one past the folder's budget or refused by the vault is left out, so its block stays
 * a note.
 */
async function storedForeign(
  bridge: Bridge,
  found: readonly { readonly key: string; readonly file: FolderFile }[],
  budget: { spent: number },
): Promise<ReadonlyMap<string, ImageAsset>> {
  const kept = new Map<string, ImageAsset>();
  for (const { key, file } of found) {
    if (budget.spent + file.size > MAX_FOLDER_ASSET_BYTES) continue;
    budget.spent += file.size;
    const picture = await storedPicture(bridge, await file.read());
    if (picture !== null) kept.set(key, picture);
  }
  return kept;
}

/**
 * A picture stored in this vault, or null when the vault refused it (not a picture it shows,
 * past its limits), which leaves its image out by name.
 */
async function storedPicture(bridge: Bridge, bytes: Uint8Array): Promise<ImageAsset | null> {
  try {
    return await bridge.call("image.store", { data: await bytesToBase64Sliced(bytes) });
  } catch (error) {
    // The vault's refusal is the expected failure; the image is told apart by the import.
    useBoardStore.getState().say(failure(error instanceof Error ? error.message : String(error)));
    return null;
  }
}

/**
 * A row's file stored in this vault, or null when the vault refused it.
 */
async function storedRowFile(
  bridge: Bridge,
  bytes: Uint8Array,
  name: string,
): Promise<RowFile | null> {
  try {
    const sent = name.slice(0, 1_024).toWellFormed() || "File";
    return await bridge.call("file.store", { data: await bytesToBase64Sliced(bytes), name: sent });
  } catch (error) {
    useBoardStore.getState().say(failure(error instanceof Error ? error.message : String(error)));
    return null;
  }
}
