/**
 * @module
 * Importing a folder an export wrote (#1663, ADR-0404 §1): the way boards come across from a
 * vault an earlier version made, since vault format 3 opens none. The person chooses the folder
 * in Windows' dialog, so the page holds only what is inside it; every `.canvas` file there becomes
 * a board of its own, and each picture and row file its blocks name is read from the export's
 * copy beside it (`images/<blob>`, `files/<blob>`) and stored in this vault, the blocks pointed at
 * the new copies. Everything read is untrusted: a name is looked up only by its exact form among
 * the files chosen, never built into a path, and the folder as a whole is held to the limits of a
 * paste before anything is read.
 *
 * ```mermaid
 * flowchart LR
 *   FOLDER["The folder chosen"] --> PLAN["exportedBoards: canvases, limits"]
 *   PLAN --> READ["importJsonCanvas, each canvas"]
 *   READ --> NEEDS["assetsNeeded: pictures and row files"]
 *   NEEDS --> STORE["image.store, file.store: this vault's copies"]
 *   STORE --> REMAP["withStoredAssets: blocks point at them"]
 *   REMAP --> BOARD["importAsBoard: a board each"]
 * ```
 */
import {
  type BoardImport,
  type ImportedBlock,
  MAX_IMPORT_BLOCKS,
  MAX_IMPORT_BYTES,
} from "@notorious/model/import";
import {
  IMAGE_ASSET_PATTERN,
  type ImageAsset,
  MAX_IMAGE_FILE,
  type RowFile,
  type TableData,
} from "@notorious/protocol";
import { translate } from "./language.ts";
import { pictureName } from "./pictureAdd.ts";

/**
 * One file of the folder chosen: its path inside the folder, with `/` between its parts, its
 * size and a way to read it.
 */
export interface FolderFile {
  readonly path: string;
  readonly size: number;
  readonly read: () => Promise<Uint8Array>;
}

/**
 * The most boards one folder brings in.
 */
export const MAX_FOLDER_BOARDS = 200;

/**
 * The most files a folder chosen may hold, read or not.
 */
export const MAX_FOLDER_FILES = 20_000;

/**
 * The most bytes of pictures and files one folder brings in: a gigabyte.
 */
export const MAX_FOLDER_ASSET_BYTES = 1024 * 1024 * 1024;

/**
 * The largest row file an export holds: 100 MB, as a row takes.
 */
export const MAX_ROW_FILE_BYTES = 100 * 1024 * 1024;

/**
 * A blob name a row's file had in the vault it came from: 64 hex digits and an extension.
 */
const ROW_FILE_NAME = /^[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

/**
 * Why a folder cannot be imported, or the canvases it holds, in the order a person reads them.
 */
export type FolderPlan =
  | { readonly ok: true; readonly canvases: readonly FolderFile[] }
  | { readonly ok: false; readonly problem: FolderProblem };

/**
 * Why a folder was refused whole, before anything was read.
 */
export type FolderProblem = "no_canvas" | "too_many_files" | "too_many_boards" | "too_large";

/**
 * Whether `path` is a plain relative path inside the folder: parts separated by `/`, none empty,
 * `.` or `..`, none holding a backslash, a colon (a stream or a drive) or a control character.
 */
export function isFolderPath(path: string): boolean {
  if (path.length === 0 || path.length > 1_000) return false;
  return path.split("/").every((part) =>
    part !== "" && part !== "." && part !== ".." && !/[\\:]/.test(part) &&
    [...part].every((character) => (character.codePointAt(0) ?? 0) >= 0x20)
  );
}

/**
 * The canvases of a folder chosen, by path, or why the folder is refused whole: no canvas at
 * all, more files or boards than one import brings, or more text in its canvases than a paste
 * takes. A file whose path is not a plain path inside the folder is passed over.
 */
export function exportedBoards(files: readonly FolderFile[]): FolderPlan {
  if (files.length > MAX_FOLDER_FILES) return { ok: false, problem: "too_many_files" };
  const canvases = files
    .filter((file) => isFolderPath(file.path) && /\.canvas$/i.test(file.path))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (canvases.length === 0) return { ok: false, problem: "no_canvas" };
  if (canvases.length > MAX_FOLDER_BOARDS) return { ok: false, problem: "too_many_boards" };
  const text = canvases.reduce((sum, file) => sum + file.size, 0);
  if (text > MAX_IMPORT_BYTES) return { ok: false, problem: "too_large" };
  return { ok: true, canvases };
}

/**
 * The folder a file sits in inside the folder chosen, "" for its top.
 */
export function folderOf(path: string): string {
  const cut = path.lastIndexOf("/");
  return cut < 0 ? "" : path.slice(0, cut);
}

/**
 * The board name a canvas gives: its file's name without the extension.
 */
export function boardNameOf(path: string): string {
  return (path.slice(path.lastIndexOf("/") + 1)).replace(/\.canvas$/i, "");
}

/**
 * What an imported board's blocks name from the vault they came from: each picture an image
 * shows, and each file a table's row holds (a picture among them too), each once.
 */
export interface AssetsNeeded {
  readonly pictures: readonly string[];
  readonly rowFiles: readonly RowFile[];
}

/**
 * The pictures and row files `blocks` name, each once, in the order the blocks name them.
 */
export function assetsNeeded(blocks: readonly ImportedBlock[]): AssetsNeeded {
  const pictures = new Set<string>();
  const rowFiles = new Map<string, RowFile>();
  for (const block of blocks) {
    if (block.image !== undefined) pictures.add(block.image.asset);
    for (const row of block.table?.rows ?? []) {
      for (const file of row.files ?? []) {
        if (!rowFiles.has(file.asset)) rowFiles.set(file.asset, file);
      }
    }
  }
  return { pictures: [...pictures], rowFiles: [...rowFiles.values()] };
}

/**
 * The export's copy of `asset` beside the canvas at `canvas`, in `images/` for a picture and
 * `files/` for any other file, found by its exact path among `files`, or undefined. A name that
 * is not a blob name is never looked up, so nothing outside the folder's own copies is reached.
 */
export function exportedCopy(
  files: ReadonlyMap<string, FolderFile>,
  canvas: string,
  asset: string,
): FolderFile | undefined {
  const picture = IMAGE_ASSET_PATTERN.test(asset);
  if (!picture && !ROW_FILE_NAME.test(asset)) return undefined;
  const folder = folderOf(canvas);
  const place = `${picture ? "images" : "files"}/${asset}`;
  const found = files.get(folder === "" ? place : `${folder}/${place}`);
  if (found === undefined) return undefined;
  const limit = picture ? MAX_IMAGE_FILE : MAX_ROW_FILE_BYTES;
  return found.size > limit ? undefined : found;
}

/**
 * What storing an import's assets in this vault gave: each picture's new copy and each row
 * file's, by the name they had, and how many could not be brought.
 */
export interface StoredAssets {
  readonly pictures: ReadonlyMap<string, ImageAsset>;
  readonly rowFiles: ReadonlyMap<string, RowFile>;
}

/**
 * `result` with every block pointed at this vault's copies: an image at its stored picture, its
 * crop kept, and each row file at its stored file, its name and cover kept. A picture that could
 * not be brought turns its image into a note naming it, so nothing points at a file this vault
 * lacks; a row file that could not be brought is left off its row. Answers how many were lost.
 */
export function withStoredAssets(
  result: BoardImport & { ok: true },
  stored: StoredAssets,
): { readonly result: BoardImport & { ok: true }; readonly missing: number } {
  let missing = 0;
  const blocks = result.blocks.map((block): ImportedBlock => {
    const pointed = pictureOf(block, stored.pictures);
    if (pointed === null) {
      missing += 1;
      return pictureLost(block);
    }
    if (block.table === undefined) return pointed;
    const table = tableWith(block.table, stored.rowFiles);
    missing += table.lost;
    return { ...pointed, table: table.table };
  });
  return { result: { ...result, blocks }, missing };
}

/**
 * `block` with its picture pointed at the stored copy, unchanged when it shows none, or null when
 * the copy is not there.
 */
function pictureOf(
  block: ImportedBlock,
  pictures: ReadonlyMap<string, ImageAsset>,
): ImportedBlock | null {
  if (block.image === undefined) return block;
  const copy = pictures.get(block.image.asset);
  if (copy === undefined) return null;
  const crop = block.image.crop === undefined ? {} : { crop: block.image.crop };
  return { ...block, image: { ...copy, ...crop } };
}

/**
 * An image whose picture did not come across, as a note at its place that names it.
 */
function pictureLost(block: ImportedBlock): ImportedBlock {
  const { image: _image, ...rest } = block;
  const name = block.title === "" ? translate("importFolder.pictureUntitled") : block.title;
  return { ...rest, kind: "note", title: name, text: translate("importFolder.pictureMissing") };
}

/**
 * `table` with each row's files pointed at the stored copies, and how many were left off.
 */
function tableWith(
  table: TableData,
  rowFiles: ReadonlyMap<string, RowFile>,
): { readonly table: TableData; readonly lost: number } {
  let lost = 0;
  const rows = table.rows.map((row) => {
    if (row.files === undefined) return row;
    const files = row.files.flatMap((file) => {
      const copy = rowFiles.get(file.asset);
      if (copy === undefined) {
        lost += 1;
        return [];
      }
      return [{
        ...copy,
        name: file.name,
        ...(file.cover === true ? { cover: true as const } : {}),
      }];
    });
    return { ...row, files };
  });
  return { table: { ...table, rows }, lost };
}

/**
 * Whether an import's blocks are within what one board takes.
 */
export function withinBlockLimit(result: BoardImport & { ok: true }): boolean {
  return result.blocks.length <= MAX_IMPORT_BLOCKS;
}

/**
 * Brings one canvas's assets into this vault through `store`, reading each copy from the folder
 * and storing it, and answers the copies by the names they had. A copy that is missing, too
 * large, or refused by the vault is left out, so its block is told apart by `withStoredAssets`;
 * the folder's assets past `budget` bytes in all are left out the same way.
 */
export async function storeAssets(
  needed: AssetsNeeded,
  copyOf: (asset: string) => FolderFile | undefined,
  store: {
    readonly picture: (bytes: Uint8Array) => Promise<ImageAsset | null>;
    readonly rowFile: (bytes: Uint8Array, name: string) => Promise<RowFile | null>;
  },
  budget: { spent: number },
): Promise<StoredAssets> {
  const pictures = new Map<string, ImageAsset>();
  const rowFiles = new Map<string, RowFile>();
  const read = async (asset: string): Promise<Uint8Array | null> => {
    const copy = copyOf(asset);
    if (copy === undefined || budget.spent + copy.size > MAX_FOLDER_ASSET_BYTES) return null;
    budget.spent += copy.size;
    return await copy.read();
  };
  for (const asset of needed.pictures) {
    const bytes = await read(asset);
    const kept = bytes === null ? null : await store.picture(bytes);
    if (kept !== null) pictures.set(asset, kept);
  }
  for (const file of needed.rowFiles) {
    const bytes = await read(file.asset);
    const kept = bytes === null ? null : await store.rowFile(bytes, file.name);
    if (kept !== null) rowFiles.set(file.asset, kept);
  }
  return { pictures, rowFiles };
}

/**
 * The pictures a canvas's foreign file nodes name (#1896): each node's file found inside the
 * folder chosen, how many named a path outside it, and how many are not in it.
 */
export interface ForeignPictures {
  readonly found: readonly { readonly key: string; readonly file: FolderFile }[];
  readonly outside: number;
  readonly missing: number;
}

/**
 * Finds the file each foreign `file` node of `blocks` names (`pictureFile`, from a JSON Canvas
 * another tool wrote) inside the folder chosen, as the path is written from the folder, else
 * beside the canvas at `canvas`. A path that is not a plain path inside the folder (a `..`, a
 * drive, a backslash, an absolute path) is counted as outside and never looked up, so nothing
 * beyond the folder's own files is reached; a path with no file there, or one past the picture
 * size limit, is counted as missing.
 */
export function foreignPictures(
  blocks: readonly ImportedBlock[],
  canvas: string,
  files: ReadonlyMap<string, FolderFile>,
): ForeignPictures {
  const beside = folderOf(canvas);
  const found: { key: string; file: FolderFile }[] = [];
  let outside = 0;
  let missing = 0;
  for (const block of blocks) {
    const path = block.pictureFile;
    if (path === undefined) continue;
    if (!isFolderPath(path)) {
      outside += 1;
      continue;
    }
    const file = files.get(path) ?? (beside === "" ? undefined : files.get(`${beside}/${path}`));
    if (file === undefined || file.size > MAX_IMAGE_FILE) missing += 1;
    else found.push({ key: block.key, file });
  }
  return { found, outside, missing };
}

/**
 * `result` with each foreign file node whose picture was stored (`pictures`, by the block's key)
 * made an image: named by the file's last part, no alt text, its height following the picture's
 * proportions at the width the node had. The other nodes stay notes naming their file.
 */
export function withForeignPictures(
  result: BoardImport & { ok: true },
  pictures: ReadonlyMap<string, ImageAsset>,
): BoardImport & { ok: true } {
  if (pictures.size === 0) return result;
  const blocks = result.blocks.map((block): ImportedBlock => {
    const image = pictures.get(block.key);
    if (image === undefined || block.pictureFile === undefined) return block;
    const { pictureFile, ...rest } = block;
    return {
      ...rest,
      kind: "image",
      title: pictureName(pictureFile),
      text: "",
      h: Math.max(1, Math.round(block.w * image.height / image.width)),
      image,
    };
  });
  return { ...result, blocks };
}
