/**
 * @module
 * Writing an export: the export worker's one job (docs/product/app-flows.md, section 12). It is
 * started for one export, fenced to the one folder the person chose, and writes the export's
 * files there and nowhere else. Every name is checked again here, whatever made it: a plain
 * file name with no folder in it, nothing Windows refuses. A file already there is never
 * replaced: the new one takes the next free name (" (2)", " (3)" and on), and the answer lists
 * the names written. The worker's permission to write is checked by name, so a symbolic link in
 * the chosen folder would carry a write outside it: every folder on the way to a file is looked
 * at first, and one that is a link, or not a folder, ends the export (#791). Before anything is
 * written, the bytes the export will take are added up and set against the drive's free space the
 * core asked for (#1381): an export that will not fit is refused whole, with both sizes, and a
 * drive that fills while it writes keeps what was written.
 *
 * ```mermaid
 * flowchart LR
 *   FILES["export.write: files and the free space"] --> SIZE["exportSize: whole clusters"]
 *   SIZE -->|"fits, or the free space is unknown"| WRITE["writeExport: each file"]
 *   SIZE -->|"does not fit"| REFUSED["ExportSpaceError: both sizes, nothing written"]
 * ```
 */
import {
  LimitExceededError,
  NotoriousError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import { errorReply, isDeviceName, isPictureAsset } from "@notorious/protocol";
import {
  boolean,
  bytes,
  check,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  optional,
  ownField,
  refine,
  text,
} from "@notorious/validation";
import { MAX_EXPORT_PICTURE, MAX_IMAGE_FILE, MAX_ROW_FILE_BYTES } from "@notorious/protocol";
import { IMAGE_FOLDER, ROW_FILE_FOLDER } from "@notorious/model/blocks";
import { join } from "@std/path";
import { MAX_EXPORT_FILES } from "@notorious/protocol";

export { MAX_EXPORT_FILES };

/**
 * The most text one export writes, in UTF-16 code units, about 256 MB.
 */
export const MAX_EXPORT_TEXT = 256 * 1024 * 1024;

/**
 * Characters no file name may hold, on Windows or anywhere: the separators, the characters
 * Windows refuses, and control characters.
 */
const REFUSED = new RegExp(
  `[<>:"/\\\\|?*${String.fromCodePoint(0)}-${String.fromCodePoint(0x1f)}${
    String.fromCodePoint(0x7f)
  }]`,
);

/**
 * True when `name` is a plain file name an export may write: no folder in it, no character a
 * system refuses, not `.` or `..`, no trailing dot or space, at most 200 characters, and not a
 * name Windows keeps for a device.
 */
export function isPlainFileName(name: unknown): name is string {
  if (typeof name !== "string" || name.length === 0 || name.length > 200) return false;
  if (REFUSED.test(name) || name === "." || name === ".." || /[. ]$/.test(name)) return false;
  return !isDeviceName(name);
}

/**
 * The most folders deep a file in an export may sit (a vault, its projects, a board's notes).
 */
export const MAX_EXPORT_DEPTH = 8;

/**
 * True when `name` is a place an export may write: plain names joined by `/`, at most
 * MAX_EXPORT_DEPTH folders deep, so nothing can climb out of the chosen folder.
 */
export function isExportPath(name: unknown): name is string {
  if (typeof name !== "string" || name.length > 2_000) return false;
  const parts = name.split("/");
  return parts.length <= MAX_EXPORT_DEPTH + 1 && parts.every(isPlainFileName);
}

/**
 * A request id: a whole number from 0 to 2^53 - 1, chosen by the core.
 */
const REQUEST_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The most bytes of pictures one export writes in all: 2 GiB.
 */
export const MAX_EXPORT_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * A place in the export's folder (see isExportPath).
 */
const EXPORT_PLACE = refine(
  text({ max: 2_000 }),
  isExportPath,
  "must be plain file names joined by /, at most 8 folders deep",
);

/**
 * One file to write: a place in the folder and its text; or a picture's original (ADR-0117) or a
 * table row's file (#1411), its bytes, written once under its content's name and kept when a copy
 * is already there; or a `rendered` picture (ADR-0179), a PNG the window painted of the board, or
 * a row's file `saved` where the person chose (#1411), each written like text: a taken name gets
 * the next number and nothing already there is replaced.
 */
const EXPORT_FILE = refine(
  object({
    name: EXPORT_PLACE,
    text: optional(text({ max: MAX_EXPORT_TEXT })),
    bytes: optional(bytes({ max: Math.max(MAX_IMAGE_FILE, MAX_ROW_FILE_BYTES) })),
    rendered: optional(bytes({ max: MAX_EXPORT_PICTURE })),
    saved: optional(bytes({ max: MAX_ROW_FILE_BYTES })),
    /**
     * True for a file nobody added on this device (#1676): it is written with the mark of the
     * internet, so Windows warns before it opens or runs.
     */
    zone: optional(boolean()),
  }),
  (file) =>
    [file.text, file.bytes, file.rendered, file.saved].filter((part) => part !== undefined)
      .length === 1,
  "must hold its text or a picture's bytes, and not both",
);

/**
 * One file to write whose copy is held to its kind's limit: a picture's original at most 30 MB,
 * as every picture is; a table row's other file at most 100 MB (#1411).
 */
const EXPORT_COPY = refine(
  EXPORT_FILE,
  (file) =>
    file.bytes === undefined || file.bytes.byteLength <= MAX_IMAGE_FILE ||
    !isPictureAsset(file.name.slice(file.name.lastIndexOf("/") + 1)),
  "must hold a picture of at most 30 MB",
);

/**
 * One file to write, read.
 */
export type ExportFileInput = Infer<typeof EXPORT_FILE>;

/**
 * The text of every file in an export, added up, and the bytes of every picture.
 */
function totals(files: readonly ExportFileInput[]): { text: number; bytes: number } {
  let text = 0;
  let bytes = 0;
  for (const file of files) {
    text += file.text?.length ?? 0;
    bytes += (file.bytes?.byteLength ?? 0) + (file.rendered?.byteLength ?? 0) +
      (file.saved?.byteLength ?? 0);
  }
  return { text, bytes };
}

/**
 * The files of one export: at least one, and no more text or pictures in all than one export may
 * hold.
 */
const EXPORT_FILES = refine(
  list(EXPORT_COPY, { max: MAX_EXPORT_FILES, min: 1 }),
  (files) => {
    const total = totals(files);
    return total.text <= MAX_EXPORT_TEXT && total.bytes <= MAX_EXPORT_BYTES;
  },
  "must hold no more text or pictures than one export may",
);

/**
 * The export worker's one message: write `files` into `folder`, given the bytes free on its drive
 * (null, or left out, when the core could not ask, #1381).
 */
const EXPORT_WRITE = object({
  type: literal("export.write"),
  id: REQUEST_ID,
  folder: text({ max: 4_096, min: 1 }),
  files: EXPORT_FILES,
  free: optional(nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }))),
});

/**
 * The bytes a file takes on the disk at the least: one cluster, NTFS's 4 KiB on any drive Windows
 * formats today. The size an export needs is counted in whole clusters.
 */
export const CLUSTER_BYTES = 4_096;

/**
 * The bytes `text` takes as UTF-8, as the export writes it: a broken character (a lone surrogate)
 * counts as the three bytes of the U+FFFD it is written as.
 */
export function utf8Length(text: string): number {
  let length = 0;
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    if (unit < 0x80) length += 1;
    else if (unit < 0x800) length += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && isLowSurrogate(text.charCodeAt(index + 1))) {
      // A pair is one character of four bytes.
      length += 4;
      index++;
    } else length += 3;
  }
  return length;
}

/**
 * True for the second half of a pair of UTF-16 code units.
 */
function isLowSurrogate(unit: number): boolean {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

/**
 * `bytes` in whole clusters: an empty file still takes one.
 */
function inClusters(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / CLUSTER_BYTES)) * CLUSTER_BYTES;
}

/**
 * The bytes a file's content takes: its text as UTF-8, or its bytes.
 */
function contentBytes(file: ExportFileInput): number {
  if (file.text !== undefined) return utf8Length(file.text);
  return file.bytes?.byteLength ?? file.rendered?.byteLength ?? file.saved?.byteLength ?? 0;
}

/**
 * Whether a copy kept under its content's name sits in a folder that is used as it is beside a
 * lone board's file: a picture's in `images`, a table row's other files in `files` (#1411).
 */
function besideBoard(top: string): boolean {
  return top === IMAGE_FOLDER || top === ROW_FILE_FOLDER;
}

/**
 * True when a picture's copy is already at its place in `folder` at its size, so the export keeps
 * it and writes nothing for it. A picture goes there only beside a lone board's file; everything in
 * a folder of its own goes into a new top folder, where nothing is yet.
 */
async function pictureKept(folder: string, file: ExportFileInput): Promise<boolean> {
  const parts = file.name.split("/");
  if (file.bytes === undefined || parts.length !== 2 || !besideBoard(parts[0] ?? "")) return false;
  const found = await Deno.lstat(join(folder, ...parts)).catch((error: unknown) =>
    loggedFallback(error, null, "vault-worker", Deno.errors.NotFound)
  );
  return found !== null && found.isFile && found.size === file.bytes.byteLength;
}

/**
 * The bytes an export of `files` into `folder` will take on its drive, before any is written: each
 * file in whole clusters, a picture already there at its size left out, and a cluster for each
 * folder it makes.
 */
export async function exportSize(
  folder: string,
  files: readonly ExportFileInput[],
): Promise<number> {
  let bytes = 0;
  const folders = new Set<string>();
  for (const file of files) {
    const parts = file.name.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      folders.add(parts.slice(0, depth).join("/"));
    }
    if (!(await pictureKept(folder, file))) bytes += inClusters(contentBytes(file));
  }
  return bytes + folders.size * CLUSTER_BYTES;
}

/**
 * The units a size is said in, from the largest: 1,024 of each make the next, as Windows counts.
 */
const SIZE_UNITS: readonly (readonly [string, number])[] = [
  ["TB", 1024 ** 4],
  ["GB", 1024 ** 3],
  ["MB", 1024 ** 2],
  ["KB", 1024],
];

/**
 * A size as a person reads it, in the largest unit it fills, rounded `up` or down: whole
 * kilobytes and megabytes ("240 MB"), and gigabytes and terabytes to one place ("4.5 GB"); under
 * a kilobyte, in bytes.
 */
export function readableBytes(bytes: number, up: boolean = true): string {
  for (const [unit, size] of SIZE_UNITS) {
    if (bytes >= size) {
      const scale = size >= 1024 ** 3 ? 10 : 1;
      const scaled = (bytes / size) * scale;
      const rounded = (up ? Math.ceil(scaled) : Math.floor(scaled)) / scale;
      return `${rounded.toFixed(scale === 10 ? 1 : 0)} ${unit}`;
    }
  }
  return `${bytes} ${bytes === 1 ? "byte" : "bytes"}`;
}

/**
 * What an export needs, rounded up, and what the drive has, rounded down, each as a person reads
 * it, so the shortfall never reads smaller than it is and "needs 240 MB; has 240 MB" never shows.
 */
export function twoSizes(needed: number, free: number): readonly [string, string] {
  return [readableBytes(Math.max(0, needed)), readableBytes(Math.max(0, free), false)];
}

/**
 * An export refused before it wrote anything because the drive does not have the space it needs
 * (#1381): its message gives both sizes, as S-EXPORT says them.
 */
export class ExportSpaceError extends LimitExceededError {
  readonly needed: number;
  readonly free: number;

  constructor(needed: number, free: number) {
    const [need, have] = twoSizes(needed, free);
    super({
      code: "export.no-space",
      message:
        `The export needs ${need}; the drive has ${have} free. Free some space or choose another drive`,
      context: { needed, free },
    });
    this.name = "ExportSpaceError";
    this.needed = needed;
    this.free = free;
  }
}

/**
 * Refuses an export of `files` into `folder` that will not fit in `free` bytes, before anything is
 * written; a free space that is not known lets it go on.
 */
export async function checkSpace(
  folder: string,
  files: readonly ExportFileInput[],
  free: number | null | undefined,
): Promise<void> {
  if (free === null || free === undefined) return;
  const needed = await exportSize(folder, files);
  if (needed > free) throw new ExportSpaceError(needed, free);
}

/**
 * The files of an export message, or the reason they cannot be written, naming the file at
 * fault.
 */
export function readExportFiles(value: unknown): ExportFileInput[] | string {
  const files = check(EXPORT_FILES, value, "files");
  return files.ok ? files.value : `${files.problem.path}: ${files.problem.message}`;
}

/**
 * `name` with " (n)" before its extension.
 */
export function numberedName(name: string, number: number): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? `${name} (${number})` : `${name.slice(0, dot)} (${number})${name.slice(dot)}`;
}

/**
 * A new folder for an export's top folder: `name`, or `name (2)` and on when that is
 * taken, made empty so nothing already in the chosen folder is mixed in.
 */
async function freshFolder(folder: string, name: string): Promise<string> {
  for (let number = 1; number < 1_000; number++) {
    const candidate = number === 1 ? name : `${name} (${number})`;
    try {
      await Deno.mkdir(join(folder, candidate));
      return candidate;
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
    }
  }
  throw new LimitExceededError({ message: `no free folder name for ${name}` });
}

/**
 * A place in the export's folder the export will not write through: a folder on the way to a file
 * that is a symbolic link or not a folder, or a picture's name already taken by other content. Its
 * message names the place in the export, never where the folder is on the disk.
 */
export class ExportPlaceError extends UnauthorizedError {
  constructor(message: string) {
    super({ code: "export.place-refused", message });
    this.name = "ExportPlaceError";
  }
}

/**
 * How the export writes a file's bytes: Deno's own calls, or a test's stand-in for a drive that
 * fills while the export writes.
 */
export interface ExportDisk {
  writeText(path: string, text: string, options: Deno.WriteFileOptions): Promise<void>;
  writeFile(path: string, data: Uint8Array, options: Deno.WriteFileOptions): Promise<void>;
  /**
   * Marks the file at `path` as from the internet (its `Zone.Identifier` stream, `ZoneId=3`).
   */
  markZone(path: string): Promise<void>;
}

/**
 * What a `Zone.Identifier` stream holds for a file from the internet.
 */
export const ZONE_MARK = "[ZoneTransfer]\r\nZoneId=3\r\n";

/**
 * The disk as Deno writes it. The mark of the internet is a stream of the file on Windows; on
 * another system no such stream exists, and a file of that name would only clutter the folder.
 */
export const DENO_DISK: ExportDisk = {
  writeText: (path, text, options) => Deno.writeTextFile(path, text, options),
  writeFile: (path, data, options) => Deno.writeFile(path, data, options),
  markZone: (path) =>
    Deno.build.os === "windows"
      ? Deno.writeTextFile(`${path}:Zone.Identifier`, ZONE_MARK)
      : Promise.resolve(),
};

/**
 * Marks the file written at `place` in `folder` as from the internet. A drive that keeps no
 * streams (FAT32, some network shares) refuses the mark: the refusal is logged and the export
 * goes on, since the file's name and extension already keep it inert.
 */
async function markFromInternet(folder: string, place: string, disk: ExportDisk): Promise<void> {
  try {
    await disk.markZone(join(folder, ...place.split("/")));
  } catch (error) {
    loggedFallback(error, undefined, "vault-worker");
  }
}

/**
 * Makes the folders `folders` names, one inside the next, under `folder`, keeping each that is
 * already a folder. One that is a symbolic link or a file is refused, so nothing is made or written
 * through a link planted in the chosen folder.
 */
async function makeFolders(folder: string, folders: readonly string[]): Promise<void> {
  let path = folder;
  for (let depth = 0; depth < folders.length; depth++) {
    path = join(path, folders[depth] ?? "");
    const found = await Deno.lstat(path).catch((error: unknown) => {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    });
    if (found === null) await Deno.mkdir(path);
    else if (found.isSymlink || !found.isDirectory) {
      const place = folders.slice(0, depth + 1).join("/");
      throw new ExportPlaceError(
        `${place} in the chosen folder is not a folder the export can use`,
      );
    }
  }
}

/**
 * Whether the file at `path` holds exactly `data`: null when there is none, false when it is
 * something else (other bytes, a link, a folder).
 */
async function holdsSame(path: string, data: Uint8Array): Promise<boolean | null> {
  const found = await Deno.lstat(path).catch((error: unknown) => {
    if (error instanceof Deno.errors.NotFound) return null;
    throw error;
  });
  if (found === null) return null;
  if (!found.isFile || found.size !== data.byteLength) return false;
  const kept = await Deno.readFile(path);
  return kept.every((value, index) => value === data[index]);
}

/**
 * Writes a picture's original once: its name is its content's hash, so a copy already there that
 * holds the same bytes is kept, never numbered, and the links to it still find it. The bytes go to
 * a file of their own first and take the picture's name only once whole, so a full disk never
 * leaves a picture cut short under its name; a file of that name holding anything else ends the
 * export rather than being kept as the picture.
 */
async function writePicture(
  folder: string,
  place: string,
  data: Uint8Array,
  disk: ExportDisk,
): Promise<string> {
  const target = join(folder, ...place.split("/"));
  const same = await holdsSame(target, data);
  if (same === true) return place;
  if (same === false) {
    throw new ExportPlaceError(`${place} is already in the chosen folder with other content`);
  }
  const part = `${target}.${crypto.randomUUID()}.part`;
  try {
    await disk.writeFile(part, data, { createNew: true });
    // Taken while it was written: the same refusal as above, and the part is removed below.
    if (await holdsSame(target, data) === false) {
      throw new ExportPlaceError(`${place} is already in the chosen folder with other content`);
    }
    await Deno.rename(part, target);
  } finally {
    await removePart(part);
  }
  return place;
}

/**
 * Writes `data` to a new file at `target`, whole or not at all: the bytes go to a file of their
 * own first and take the name only once complete, so a full disk never leaves a cut picture under
 * its name. A name already taken is AlreadyExists, which the caller numbers past; the part is
 * removed whatever happens.
 */
async function writeWhole(target: string, data: Uint8Array, disk: ExportDisk): Promise<void> {
  const part = `${target}.${crypto.randomUUID()}.part`;
  // Claiming the name first (createNew) is what makes a taken name AlreadyExists, on any drive.
  const claim = await Deno.open(target, { write: true, createNew: true });
  claim.close();
  try {
    await disk.writeFile(part, data, { createNew: true });
    await Deno.rename(part, target);
  } catch (error) {
    // The empty claim is not left under the picture's name.
    await Deno.remove(target).catch((removal) =>
      loggedFallback(removal, undefined, "vault-worker", Deno.errors.NotFound)
    );
    throw error;
  } finally {
    await removePart(part);
  }
}

/**
 * Writes one file without replacing anything there: a taken name gets the next number.
 */
async function writeNew(
  folder: string,
  place: string,
  content: string | Uint8Array,
  disk: ExportDisk,
): Promise<string> {
  for (let number = 1;; number++) {
    const name = number === 1 ? place : numberedName(place, number);
    const target = join(folder, ...name.split("/"));
    try {
      if (typeof content === "string") {
        await disk.writeText(target, content, { createNew: true });
      } else await writeWhole(target, content, disk);
      return name;
    } catch (error) {
      // Taken: try the next name. Anything else (a full disk, no access) ends the export.
      if (!(error instanceof Deno.errors.AlreadyExists) || number >= 1_000) throw error;
    }
  }
}

/**
 * How many files an export writes between two progress reports.
 */
export const PROGRESS_EVERY = 25;

/**
 * Told how far an export has got: files written of all of them.
 */
export type ExportProgress = (written: number, total: number) => void;

/**
 * What else an export is written with: the bytes free on the folder's drive, null or left out when
 * that is not known, and the disk it writes through.
 */
export interface ExportWriteOptions {
  readonly free?: number | null | undefined;
  readonly disk?: ExportDisk;
}

/**
 * Writes each file into `folder` without replacing anything already there, and answers the
 * names written, in order. An export that will not fit in `options.free` bytes is refused first,
 * with nothing written (checkSpace). `progress` hears every PROGRESS_EVERY files and at the end.
 * Files in folders go into a new top folder (numbered when the name is taken), with the folders
 * under it made as they are needed.
 */
export async function writeExport(
  folder: string,
  files: readonly ExportFileInput[],
  progress: ExportProgress = () => {},
  options: ExportWriteOptions = {},
): Promise<string[]> {
  await checkSpace(folder, files, options.free);
  const disk = options.disk ?? DENO_DISK;
  const written: string[] = [];
  const tops = new Map<string, string>();
  for (const file of files) {
    const parts = file.name.split("/");
    const picture = file.bytes;
    if (parts.length > 1) {
      // The top folder is made once, fresh; the folders under it as each file needs them, none
      // of them a link. A picture goes in the top folder the export's files went in, or, beside
      // a lone board's file, the `images` folder as it is, so the links to it find it.
      const top = parts[0] ?? "";
      const kept = picture !== undefined && parts.length === 2 && besideBoard(top);
      const fresh = tops.get(top) ?? (kept ? top : await freshFolder(folder, top));
      tops.set(top, fresh);
      parts[0] = fresh;
      await makeFolders(folder, parts.slice(0, -1));
    }
    const place = parts.join("/");
    const name = picture !== undefined
      ? await writePicture(folder, place, picture, disk)
      : await writeNew(folder, place, file.rendered ?? file.saved ?? file.text ?? "", disk);
    if (file.zone === true) await markFromInternet(folder, name, disk);
    written.push(name);
    if (written.length % PROGRESS_EVERY === 0 || written.length === files.length) {
      progress(written.length, files.length);
    }
  }
  return written;
}

/**
 * Answers one export worker message: `export.write` {folder, files, free}, posting
 * `export.progress` {written, total} as it goes (no id, since it answers no request). Anything
 * else is left to the worker's ping handling.
 */
export function handleExportMessage(data: unknown, post: (reply: unknown) => void): boolean {
  if (ownField(data, "type") !== "export.write") return false;
  const request = check(REQUEST_ID, ownField(data, "id"));
  const id = request.ok ? request.value : null;
  const message = check(EXPORT_WRITE, data, "export.write");
  if (!message.ok) {
    const { path, message: problem } = message.problem;
    post(errorReply(id, "invalid_message", `${path}: ${problem}`));
    return true;
  }
  const { id: answered, folder, files, free } = message.value;
  const progress: ExportProgress = (written, total) =>
    post({ type: "export.progress", written, total });
  writeExport(folder, files, progress, { free }).then(
    (written) => post({ type: "export.reply", id: answered, value: { written } }),
    // A refusal of the worker's own goes as its typed error too, so the core can tell it apart.
    (error) =>
      post(errorReply(
        answered,
        "handler_failed",
        error instanceof Error ? error.message : "failed",
        error instanceof NotoriousError ? error : undefined,
      )),
  );
  return true;
}

/**
 * Removes the part file a write left, which is gone already once it took the export's name: a
 * part that is not there is passed over, and any other failure to remove it is logged.
 */
async function removePart(part: string): Promise<void> {
  await Deno.remove(part).catch((error) =>
    loggedFallback(error, undefined, "vault-worker", Deno.errors.NotFound)
  );
}
