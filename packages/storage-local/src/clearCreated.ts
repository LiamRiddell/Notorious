/**
 * @module
 * Clears what a vault's creation left in its folder, and only that: a create writes its files
 * before its manifest, so a failure or a crash before the manifest leaves files in a folder that
 * is no vault (ADR-0502). This walks the folder first and clears it only when every entry in it
 * has the shape of something a create makes: a folder at a place a create makes one, a file at a
 * place a create leaves one, or a file still being written beside the name a create writes (never
 * a file that merely ends in `.part`). Anything else, a link included, refuses the whole folder
 * and nothing is touched, so a person's folder (a download in progress, an empty project
 * skeleton) is never cleared.
 */
import { join } from "@std/path";
import type { CreatedShape } from "@notorious/storage";

/**
 * The most entries one clearing looks at; a folder with more is not one a create left.
 */
const MAX_ENTRIES = 2_000;

/**
 * The ending of a file still being written. A list never shows one, so no reader takes it for a
 * vault file.
 */
export const TEMPORARY_SUFFIX = ".part";

/**
 * A file still being written: the name a create writes, a dot, twelve lower-case hexadecimal
 * digits (six random bytes) and the suffix.
 */
const TEMPORARY_NAME = /^(.+)\.[0-9a-f]{12}\.part$/;

/**
 * What a walk found: the files and the folders in the order they were met (a folder before the
 * folders in it).
 */
interface Found {
  readonly files: string[];
  readonly folders: string[];
  readonly fileNames: string[];
  readonly folderNames: string[];
}

/**
 * The most bytes of a file the last look reads: what a create writes into the files it asks about
 * is a few dozen bytes.
 */
const MAX_READ_BYTES = 4_096;

/**
 * Whether the file `path` is a create's: a leftover file, or a file being written beside a name a
 * create writes.
 */
function isCreatedFile(shape: CreatedShape, path: string): boolean {
  if (shape.file(path)) return true;
  const base = TEMPORARY_NAME.exec(path)?.[1];
  return base !== undefined && shape.written(base);
}

/**
 * Looks at every entry under `folder` (`shown` is its path from the vault's root, with forward
 * slashes). Stops at the first entry that is not clearable.
 */
async function walk(
  folder: string,
  shown: string,
  shape: CreatedShape,
  found: Found,
): Promise<boolean> {
  for await (const entry of Deno.readDir(folder)) {
    if (found.files.length + found.folders.length >= MAX_ENTRIES || entry.isSymlink) return false;
    const path = join(folder, entry.name);
    const named = shown === "" ? entry.name : `${shown}/${entry.name}`;
    if (entry.isDirectory && shape.folder(named)) {
      found.folders.push(path);
      found.folderNames.push(named);
      if (!await walk(path, named, shape, found)) return false;
    } else if (entry.isFile && isCreatedFile(shape, named)) {
      found.files.push(path);
      found.fileNames.push(named);
    } else {
      return false;
    }
  }
  return true;
}

/**
 * Whether the shape's last look accepts what the walk found. A file that cannot be read, or is
 * larger than a create writes, refuses it.
 */
async function looksWhole(
  root: string,
  whole: NonNullable<CreatedShape["whole"]>,
  found: Found,
): Promise<boolean> {
  const read = async (path: string): Promise<Uint8Array> => {
    const target = join(root, ...path.split("/"));
    const stats = await Deno.lstat(target);
    if (!stats.isFile || stats.size > MAX_READ_BYTES) {
      throw new Deno.errors.InvalidData(`${path} is not a small file`);
    }
    return await Deno.readFile(target);
  };
  try {
    return await whole({ files: found.fileNames, folders: found.folderNames }, read);
  } catch (error) {
    // A file that vanished or cannot be read is not a create's: the folder is refused.
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.InvalidData) {
      return false;
    }
    if (error instanceof Deno.errors.PermissionDenied) return false;
    throw error;
  }
}

/**
 * Clears `root` of the files and folders `shape` names (by their path from `root`, forward
 * slashes), and `root` itself when `removeRoot`. Answers whether it cleared: false, with nothing
 * removed, when the folder is not there, is not a folder, or holds anything else (including a
 * link, a folder or a file at a place a create does not make one). A failure of the disk partway
 * is thrown as the disk's own.
 */
export async function clearCreated(
  root: string,
  shape: CreatedShape,
  removeRoot: boolean,
): Promise<boolean> {
  try {
    if (!(await Deno.lstat(root)).isDirectory) return false;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
  const found: Found = { files: [], folders: [], fileNames: [], folderNames: [] };
  if (!await walk(root, "", shape, found)) return false;
  if (shape.whole !== undefined && !await looksWhole(root, shape.whole, found)) return false;
  for (const file of found.files) await Deno.remove(file);
  for (const folder of found.folders.reverse()) await Deno.remove(folder);
  if (removeRoot) await Deno.remove(root);
  return true;
}
