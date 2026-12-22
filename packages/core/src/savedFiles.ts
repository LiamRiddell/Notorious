/**
 * @module
 * Writing a picture or a file the vault keeps into a folder the person chose (#1411, #1896,
 * ADR-0061): a table row's file (`app.table.file.save`) and an image's original picture
 * (`app.image.file.save`). Each is checked against the board as it is now (it must still hold the
 * row's file or the image), the name must end in the blob's own extension and be no device name,
 * and the bytes go to the export worker, which never replaces a file. What the core holds (its
 * boards, its folder choice, the vault's blobs and the export worker) is handed in as
 * `SavedFileSource`, so the checks stay here and `appCore.ts` does not grow.
 *
 * ```mermaid
 * flowchart LR
 *   REQUEST["board, table and row, or image, folder, file name"] --> HELD["The board still holds it?"]
 *   HELD --> NAME["Name ends in the blob's kind, no device"]
 *   NAME --> FOLDER["A folder the person chose"]
 *   FOLDER --> WRITE["The export worker writes it, never replacing a file"]
 * ```
 */
import { savedFileNameProblem } from "@notorious/model/blocks";
import { ArgumentError, NotFoundError } from "@notorious/validation/errors";
import type { ExportResult } from "./exportThread.ts";

/**
 * The part of a board's block the checks read: a table's rows and their files, or an image's picture.
 */
export interface SavableBlock {
  readonly id: string;
  readonly table?: {
    readonly rows: readonly {
      readonly id: string;
      readonly files?: readonly { readonly asset: string }[];
    }[];
  };
  readonly image?: { readonly asset: string };
}

/**
 * What a save reaches the core through.
 */
export interface SavedFileSource {
  /**
   * Refuses a board the vault does not hold, as `core.board-missing`, and answers its blocks.
   */
  blocks(board: string): Promise<readonly SavableBlock[]>;
  /**
   * The folder the person chose, resolved and checked.
   */
  folder(path: string): Promise<string>;
  /**
   * The bytes of blob `asset` from the vault: a picture or any other file.
   */
  read(asset: string, picture: boolean): Promise<Uint8Array>;
  /**
   * Writes `bytes` into `folder` as `name`, never replacing a file.
   */
  write(name: string, bytes: Uint8Array, folder: string): Promise<ExportResult>;
}

/**
 * Refuses a name that does not end in blob `asset`'s own extension or is a device's.
 */
function checkName(fileName: string, asset: string): void {
  const problem = savedFileNameProblem(fileName, asset);
  if (problem !== undefined) {
    throw new ArgumentError({
      message: `The file's name ${problem}`,
      context: { argument: "fileName" },
    });
  }
}

/**
 * Writes one of a table row's files into a folder the person chose, as `fileName`: the board must
 * hold the table, the row and the file, the name must end in the file's own extension and be no
 * device name, and a file still on its way to this vault is refused saying so.
 */
export async function saveRowFile(
  request: {
    readonly board: string;
    readonly table: string;
    readonly row: string;
    readonly asset: string;
    readonly folder: string;
    readonly fileName: string;
  },
  source: SavedFileSource,
): Promise<ExportResult> {
  // Step 1: the board must hold the table, the row and the file now.
  const blocks = await source.blocks(request.board);
  const row = blocks.find((block) => block.id === request.table)?.table?.rows
    .find((each) => each.id === request.row);
  if (row?.files?.some((file) => file.asset === request.asset) !== true) {
    throw new NotFoundError({
      message: "That row no longer holds this file",
      context: { what: "file" },
    });
  }
  // Step 2: a name of the file's own kind, never a device. Step 3: a folder the person chose,
  // then the bytes written there through the export worker.
  checkName(request.fileName, request.asset);
  const folder = await source.folder(request.folder);
  return await source.write(request.fileName, await source.read(request.asset, false), folder);
}

/**
 * Writes the original picture of an image block into a folder the person chose, as `fileName`,
 * byte for byte: the board must hold the image now, the name must end in the picture's own
 * extension and be no device name, and a picture still on its way to this vault is refused saying
 * so.
 */
export async function saveImageFile(
  request: {
    readonly board: string;
    readonly block: string;
    readonly folder: string;
    readonly fileName: string;
  },
  source: SavedFileSource,
): Promise<ExportResult> {
  // Step 1: the board must hold the image, and the image a picture, now.
  const blocks = await source.blocks(request.board);
  const asset = blocks.find((block) => block.id === request.block)?.image?.asset;
  if (asset === undefined) {
    throw new NotFoundError({
      message: "That board no longer holds this image",
      context: { what: "image" },
    });
  }
  // Step 2: a name of the picture's own kind, never a device. Step 3: a folder the person chose,
  // then the bytes written there through the export worker.
  checkName(request.fileName, asset);
  const folder = await source.folder(request.folder);
  return await source.write(request.fileName, await source.read(asset, true), folder);
}
