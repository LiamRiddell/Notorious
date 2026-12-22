/// <reference lib="dom" />
/**
 * @module
 * A table row's files in a story (#1411, ADR-0331), standing in for the core and Windows' dialogs:
 * a file is kept as the vault keeps it (its kind read by the model, its blob named by the SHA-256
 * of its bytes) and attached through the tables plugin's own board editor, as its host's file
 * parts (ADR-0400); Attach files' Open dialog "chooses" a picture drawn on the spot and a small PDF;
 * Download's Save dialog "chooses" a file in Downloads and the core's answer says where it was
 * saved. A file whose name starts `full-disk` is refused as a full drive refuses it.
 */
import { bytesToHex } from "@notorious/common";
import { readRowFile, type RowFile, rowFileName } from "@notorious/model/blocks";
import { IOError, NotSupportedError } from "@notorious/validation/errors";
import type { BoardEditorHost } from "../../packages/app/src/plugins/boardEditor.ts";
import type { ChosenFile, FileSource } from "../../packages/app/src/plugins/boardFiles.ts";
import type { FakeVault } from "./fakeVault.ts";
import { fixturePicture } from "./pictureFixtures.ts";

/**
 * The folder a story's save dialog "chooses".
 */
export const SAVED_FOLDER = "C:\\Users\\Ana\\Downloads";

/**
 * A small PDF's bytes: its header, one empty page and its end.
 */
export function pdfBytes(): Uint8Array {
  return new TextEncoder().encode(
    "%PDF-1.4\n1 0 obj <<>> endobj\ntrailer <<>>\n%%EOF\n",
  );
}

/**
 * The files a story's Open dialog chooses for a row: a wide picture and a PDF.
 */
export async function chosenRowFiles(): Promise<ChosenFile[]> {
  return [
    {
      name: "Campsite.png",
      bytes: await fixturePicture({ asset: `${"5b".repeat(32)}.png`, width: 1200, height: 800 }),
    },
    { name: "Packing list.pdf", bytes: pdfBytes() },
  ];
}

/**
 * A file kept as the vault keeps it: its kind read again, its blob named by the SHA-256 of its
 * bytes, and its name cleaned; refused as the core refuses it.
 */
export async function storedRowFile(file: ChosenFile): Promise<RowFile> {
  if (file.name.startsWith("full-disk")) {
    throw new IOError({
      message: "There isn't enough space on the vault's drive to keep this file. " +
        "Free some space and attach it again",
      part: "vault-worker",
    });
  }
  const kind = readRowFile(file.name, file.bytes);
  if (!kind.ok) throw new NotSupportedError({ message: kind.message });
  const hash = bytesToHex(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(file.bytes))),
  );
  return {
    asset: `${hash}.${kind.extension}`,
    name: rowFileName(file.name, kind.extension),
    bytes: file.bytes.length,
    ...(kind.width === undefined ? {} : { width: kind.width }),
    ...(kind.height === undefined ? {} : { height: kind.height }),
  };
}

/**
 * A file the Open dialog chose, read as a dropped file is: only as far as it is asked.
 */
function chosenSource(file: ChosenFile): FileSource {
  return {
    name: file.name,
    slice: (start, end) => ({
      arrayBuffer: () => Promise.resolve(new Uint8Array(file.bytes.slice(start, end)).buffer),
    }),
  };
}

/**
 * A story's file parts of the board editor's host: the Open dialog chooses the story's files, a
 * file is kept as the vault keeps it and each picture shown at once from its bytes, the Save dialog
 * chooses Downloads, and the core's save answers the name it was given.
 */
export function harnessEditorFiles(
  vault: FakeVault,
): Pick<
  BoardEditorHost,
  "openFiles" | "storeFile" | "primePicture" | "saveDialog" | "saveRowFile"
> {
  return {
    openFiles: async () => (await chosenRowFiles()).map(chosenSource),
    storeFile: storedRowFile,
    primePicture: (picture, bytes) => vault.prime(picture, bytes),
    saveDialog: () => (request) =>
      Promise.resolve({ folder: SAVED_FOLDER, fileName: request.fileName }),
    saveRowFile: (save) => Promise.resolve({ folder: save.folder, written: [save.fileName] }),
  };
}
