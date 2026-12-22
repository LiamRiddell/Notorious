/**
 * @module
 * The board preview cache (#160, ADR-0264): a small PNG of each whole board, painted by the page
 * when the board has settled, kept by the core in this device's `previews` folder in the app data
 * folder (`<vault id>/<board id>.<look>.preview`, a file for each look, light and dark), and
 * read back as the board opens so it shows within 100 ms of the open. It is a cache the device
 * can lose: never in the vault, never synced, rebuilt by opening the board.
 *
 * A file is never trusted. Its leading bytes must be this format's magic and version, its header a
 * JSON object that passes the schema and names the board and look it is read for, its picture the
 * PNG the header says (checked from the PNG's own header: format, width and height, and no more
 * than `MAX_PREVIEW_SIDE` pixels or `MAX_PREVIEW_BYTES` bytes). A file that fails any check reads
 * as no preview, and the next save replaces it. Files are written whole beside the old one and
 * renamed over it, so a crash or a full disk leaves the old file or the new one, never half of
 * one. The folder as a whole stays under `MAX_CACHE_BYTES`: a sweep removes the least recently
 * used files first, and stale temporary files.
 *
 * ```mermaid
 * flowchart LR
 *   SAVE["app.board.preview.save"] --> CHECK["bytes are a PNG of the size the fields say?"]
 *   CHECK -->|"no"| REFUSED["not kept"]
 *   CHECK -->|"yes"| NEWER{"older than the kept one?"}
 *   NEWER -->|"yes"| REFUSED
 *   NEWER -->|"no"| WRITE["written beside, renamed over"] --> SWEEP["every 8th write: sweep to the limit"]
 *   READ["app.board.preview.read"] --> DECODE["magic, version, header, picture checked"] -->|"any fails"| NONE["no preview"]
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import { join } from "@std/path";
import { decodeBase64, encodeBase64 } from "@std/encoding";
import { readImageHeader } from "@notorious/model/blocks";
import {
  BOARD_ID_PATTERN,
  BOARD_PREVIEW,
  BOARD_PREVIEW_FIELDS,
  type BoardPreviewView,
  MAX_PREVIEW_BYTES,
  MAX_PREVIEW_SIDE,
  PREVIEW_LOOKS,
  type PreviewLook,
} from "@notorious/protocol";
import { check, number, object, optional, ownField, text } from "@notorious/validation";

/**
 * The leading bytes of a preview file: "NBPV".
 */
const MAGIC = [0x4e, 0x42, 0x50, 0x56] as const;

/**
 * The format's version. A file of another version reads as no preview and is replaced; it is a
 * cache, so no migration is needed.
 */
export const PREVIEW_VERSION = 1;

/**
 * Bytes before the header's text: the magic, the version, and the header's length (two bytes).
 */
const PREFIX = MAGIC.length + 1 + 2;

/**
 * The longest header text read.
 */
const MAX_HEADER = 1_024;

/**
 * The most bytes a whole file may hold.
 */
export const MAX_FILE_BYTES = PREFIX + MAX_HEADER + MAX_PREVIEW_BYTES;

/**
 * The most bytes all the previews on this device may hold.
 */
export const MAX_CACHE_BYTES = 64 * 1024 * 1024;

/**
 * A sweep brings the folder down to this share of the limit, so it does not run on every write.
 */
const SWEEP_TARGET = 0.8;

/**
 * Writes between sweeps.
 */
export const SWEEP_EVERY = 8;

/**
 * A temporary file left behind this long is removed by a sweep, in milliseconds.
 */
const STALE_TEMPORARY_MS = 10 * 60_000;

/**
 * A board's stamp (packages/vault boardStamp.ts): the board's edit files as they were when the
 * picture was painted, lower case hexadecimal.
 */
export const STAMP_PATTERN = /^[0-9a-f]{1,64}$/;

/**
 * What a file's header holds: the board it was painted for and the fields of its preview but the
 * bytes, with the picture's length.
 */
const HEADER = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  look: BOARD_PREVIEW_FIELDS.look,
  seq: BOARD_PREVIEW_FIELDS.seq,
  area: BOARD_PREVIEW_FIELDS.area,
  width: BOARD_PREVIEW_FIELDS.width,
  height: BOARD_PREVIEW_FIELDS.height,
  length: number({ min: 1, max: MAX_PREVIEW_BYTES, whole: true }),
  stamp: optional(text({ max: 64, pattern: STAMP_PATTERN })),
});

/**
 * A preview with its picture as bytes, as the core handles it.
 */
export interface PreviewFile extends Omit<BoardPreviewView, "data"> {
  readonly png: Uint8Array;
  /**
   * The board's stamp when the picture was painted, when it was known (ADR-0280): a picture whose
   * stamp is not the board's now is out of date.
   */
  readonly stamp?: string;
}

/**
 * The bytes of a PNG, checked: a PNG whose own header gives `width` by `height`, within the
 * limits; else the reason.
 */
export function checkedPicture(
  png: Uint8Array,
  width: number,
  height: number,
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  if (png.length === 0 || png.length > MAX_PREVIEW_BYTES) {
    return { ok: false, reason: "the picture is empty or past 512 KB" };
  }
  const header = readImageHeader(png);
  if (!header.ok) return { ok: false, reason: header.message };
  if (header.format !== "png") return { ok: false, reason: "the picture is not a PNG" };
  if (header.width > MAX_PREVIEW_SIDE || header.height > MAX_PREVIEW_SIDE) {
    return { ok: false, reason: "the picture is past 1,024 pixels" };
  }
  if (header.width !== width || header.height !== height) {
    return { ok: false, reason: "the picture is not the size its fields say" };
  }
  return { ok: true };
}

/**
 * A preview as file bytes: the prefix, the header's text and the picture.
 */
export function encodePreview(board: string, preview: PreviewFile): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify({
    board,
    look: preview.look,
    seq: preview.seq,
    area: { x: preview.area.x, y: preview.area.y, w: preview.area.w, h: preview.area.h },
    width: preview.width,
    height: preview.height,
    length: preview.png.length,
    ...(preview.stamp === undefined ? {} : { stamp: preview.stamp }),
  }));
  const bytes = new Uint8Array(PREFIX + header.length + preview.png.length);
  bytes.set(MAGIC, 0);
  bytes[MAGIC.length] = PREVIEW_VERSION;
  bytes[MAGIC.length + 1] = header.length >> 8;
  bytes[MAGIC.length + 2] = header.length & 0xff;
  bytes.set(header, PREFIX);
  bytes.set(preview.png, PREFIX + header.length);
  return bytes;
}

/**
 * A preview read from file bytes for `board` in `look`, or null when anything about the file is
 * not as `encodePreview` makes it: another magic, version, board or look, a header that is not
 * JSON or fails the schema, a length that does not match the bytes, or a picture that is not the
 * PNG the header says.
 */
export function decodePreview(
  board: string,
  look: PreviewLook,
  bytes: Uint8Array,
): PreviewFile | null {
  // The prefix first: a file of another size, magic or version is nothing of ours.
  if (bytes.length <= PREFIX || bytes.length > MAX_FILE_BYTES) return null;
  if (!MAGIC.every((byte, index) => bytes[index] === byte)) return null;
  if (bytes[MAGIC.length] !== PREVIEW_VERSION) return null;
  const headerLength = ((bytes[MAGIC.length + 1] ?? 0) << 8) | (bytes[MAGIC.length + 2] ?? 0);
  if (headerLength === 0 || headerLength > MAX_HEADER || PREFIX + headerLength >= bytes.length) {
    return null;
  }
  // Then the header, read as text and as JSON, then through its schema.
  let parsed: unknown;
  try {
    parsed = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        bytes.subarray(PREFIX, PREFIX + headerLength),
      ),
    );
  } catch (error) {
    // Bytes that are not UTF-8 (a TypeError) or text that is not JSON (a SyntaxError) are no
    // header: the file is not a preview. Anything else is not expected.
    if (error instanceof TypeError || error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const header = check(HEADER, parsed);
  if (!header.ok) return null;
  // The header must name this board and look, and the picture must be the one it describes.
  const { value } = header;
  if (value.board !== board || value.look !== look) return null;
  const png = bytes.slice(PREFIX + headerLength);
  if (png.length !== value.length) return null;
  if (!checkedPicture(png, value.width, value.height).ok) return null;
  return {
    look: value.look,
    seq: value.seq,
    area: value.area,
    width: value.width,
    height: value.height,
    png,
    ...(value.stamp === undefined ? {} : { stamp: value.stamp }),
  };
}

/**
 * The preview a `app.board.preview.save` call carries, read again here as the core's own check
 * before it is used; throws when a field is not as the command's schema says.
 */
export function previewInput(input: unknown): BoardPreviewView {
  const preview = check(BOARD_PREVIEW, {
    look: ownField(input, "look"),
    seq: ownField(input, "seq"),
    area: ownField(input, "area"),
    width: ownField(input, "width"),
    height: ownField(input, "height"),
    data: ownField(input, "data"),
  });
  if (!preview.ok) {
    throw new ArgumentError({
      message: "the preview is not a preview",
      context: { argument: "preview" },
    });
  }
  return preview.value;
}

/**
 * A look named by a command, or a thrown error for a name that is not one.
 */
export function previewLook(name: string): PreviewLook {
  const look = PREVIEW_LOOKS.find((candidate) => candidate === name);
  if (look === undefined) {
    throw new ArgumentError({ message: "the look is not a look", context: { argument: "look" } });
  }
  return look;
}

/**
 * Where preview files are read, written and swept.
 */
export interface PreviewStore {
  /**
   * The bytes kept for `board` of `vault` in `look`, or null when there are none or the file is
   * larger than a preview file can be.
   */
  read(vault: string, board: string, look: PreviewLook): Promise<Uint8Array | null>;
  /**
   * Keeps `bytes`, replacing what was kept, whole or not at all.
   */
  write(vault: string, board: string, look: PreviewLook, bytes: Uint8Array): Promise<void>;
  /**
   * Does nothing while the store holds at most `limit` bytes; else removes the least recently
   * used files until it holds 80% of `limit`. Answers how many files it removed.
   */
  sweep(limit: number): Promise<number>;
}

/**
 * Throws unless `id` is a vault or board id, the only names that may become part of a path.
 */
function checkId(id: string, what: string): void {
  if (!BOARD_ID_PATTERN.test(id)) {
    throw new ArgumentError({ message: `${what} is not an id`, context: { argument: "id" } });
  }
}

/**
 * Previews in a folder on disk.
 */
export class FolderPreviewStore implements PreviewStore {
  readonly #folder: string;

  /**
   * A store in `folder`, which the core may read and write.
   */
  constructor(folder: string) {
    this.#folder = folder;
  }

  async read(vault: string, board: string, look: PreviewLook): Promise<Uint8Array | null> {
    const path = this.#path(vault, board, look);
    try {
      const status = await Deno.lstat(path);
      // A link, a folder or a file too large to be a preview is never read into memory.
      if (!status.isFile || status.size > MAX_FILE_BYTES) return null;
      const bytes = await Deno.readFile(path);
      // Reading marks the file as used, so the sweep lets go of the ones not opened for longest.
      await Deno.utime(path, new Date(), new Date())
        .catch((error) => loggedFallback(error, undefined, "core", Deno.errors.NotFound));
      return bytes;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
  }

  async write(vault: string, board: string, look: PreviewLook, bytes: Uint8Array): Promise<void> {
    const path = this.#path(vault, board, look);
    await Deno.mkdir(join(this.#folder, vault), { recursive: true });
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeFile(temporary, bytes);
      await Deno.rename(temporary, path);
    } catch (error) {
      // A write that failed before it made the file leaves nothing to remove.
      await Deno.remove(temporary)
        .catch((removing) => loggedFallback(removing, undefined, "core", Deno.errors.NotFound));
      throw error;
    }
  }

  async sweep(limit: number): Promise<number> {
    const files: { path: string; size: number; used: number }[] = [];
    const now = Date.now();
    let removed = 0;
    for (const vault of await this.#names(this.#folder)) {
      const folder = join(this.#folder, vault);
      for (const name of await this.#names(folder)) {
        const path = join(folder, name);
        const status = await Deno.lstat(path)
          .catch((error) => loggedFallback(error, null, "core", Deno.errors.NotFound));
        if (status === null || !status.isFile) continue;
        const modified = status.mtime?.getTime() ?? 0;
        if (name.endsWith(".tmp")) {
          // A write that was interrupted; one in progress is younger than this.
          if (now - modified > STALE_TEMPORARY_MS && await this.#remove(path)) removed += 1;
        } else if (name.endsWith(".preview")) {
          files.push({ path, size: status.size, used: modified });
        }
      }
    }
    let total = files.reduce((sum, file) => sum + file.size, 0);
    if (total <= limit) return removed;
    files.sort((first, second) => first.used - second.used);
    for (const file of files) {
      if (total <= limit * SWEEP_TARGET) break;
      if (await this.#remove(file.path)) {
        total -= file.size;
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * The names in `folder`, none when it is not there or cannot be listed.
   */
  async #names(folder: string): Promise<string[]> {
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(folder)) names.push(entry.name);
    } catch (error) {
      // A folder not made yet holds no previews; one that cannot be listed is logged as well.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      return [];
    }
    return names;
  }

  async #remove(path: string): Promise<boolean> {
    try {
      await Deno.remove(path);
      return true;
    } catch (error) {
      // A file already gone was not removed by this; any other failure is logged.
      if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      return false;
    }
  }

  #path(vault: string, board: string, look: PreviewLook): string {
    checkId(vault, "the vault");
    checkId(board, "the board");
    if (!PREVIEW_LOOKS.includes(look)) {
      throw new ArgumentError({ message: "the look is not a look", context: { argument: "look" } });
    }
    return join(this.#folder, vault, `${board}.${look}.preview`);
  }
}

/**
 * Previews kept in memory: for tests, and for a core given no folder.
 */
export class MemoryPreviewStore implements PreviewStore {
  readonly #files = new Map<string, Uint8Array>();
  readonly #order: string[] = [];

  /**
   * How many previews are kept.
   */
  get size(): number {
    return this.#files.size;
  }

  read(vault: string, board: string, look: PreviewLook): Promise<Uint8Array | null> {
    const key = `${vault}/${board}.${look}`;
    const bytes = this.#files.get(key);
    if (bytes === undefined) return Promise.resolve(null);
    this.#order.splice(this.#order.indexOf(key), 1);
    this.#order.push(key);
    return Promise.resolve(bytes.slice());
  }

  write(vault: string, board: string, look: PreviewLook, bytes: Uint8Array): Promise<void> {
    const key = `${vault}/${board}.${look}`;
    const at = this.#order.indexOf(key);
    if (at >= 0) this.#order.splice(at, 1);
    this.#order.push(key);
    this.#files.set(key, bytes.slice());
    return Promise.resolve();
  }

  sweep(limit: number): Promise<number> {
    let total = 0;
    for (const bytes of this.#files.values()) total += bytes.length;
    let removed = 0;
    if (total <= limit) return Promise.resolve(0);
    while (total > limit * SWEEP_TARGET) {
      const key = this.#order.shift();
      if (key === undefined) break;
      total -= this.#files.get(key)?.length ?? 0;
      this.#files.delete(key);
      removed += 1;
    }
    return Promise.resolve(removed);
  }
}

/**
 * The previews of the boards of one device, over a store: checks what comes in and what goes out
 * and keeps the store within its limit.
 */
export class BoardPreviews {
  readonly #store: PreviewStore;
  readonly #limit: number;
  #writes = 0;

  /**
   * Previews over `store`, kept within `limit` bytes in all.
   */
  constructor(store: PreviewStore, limit: number = MAX_CACHE_BYTES) {
    this.#store = store;
    this.#limit = limit;
  }

  /**
   * Keeps a preview of `board` of `vault` sent as base64. False, keeping nothing, for bytes that
   * are not base64, a picture that is not the PNG the fields say, a preview older than the one
   * kept, and a store that cannot be written (a full disk): the file kept before stays whole.
   */
  async save(
    vault: string,
    board: string,
    preview: BoardPreviewView,
    stamp?: string,
  ): Promise<boolean> {
    // The bytes must be base64 and a PNG of the size the fields say before anything is written.
    let png: Uint8Array;
    try {
      png = decodeBase64(preview.data);
    } catch (error) {
      // Text that is not base64 throws a TypeError, or a RangeError for a length base64 cannot
      // have: such a preview is refused. Anything else is not expected.
      if (error instanceof TypeError || error instanceof RangeError) return false;
      throw error;
    }
    if (!checkedPicture(png, preview.width, preview.height).ok) return false;
    if (stamp !== undefined && !STAMP_PATTERN.test(stamp)) return false;
    // A preview older than the one kept is refused; a write that fails (a full disk) leaves the
    // old file whole and answers false. The change counter only orders pictures of the same board
    // state: it starts again at zero each time the board is opened, so a picture painted for
    // another stamp than the kept one's always replaces it.
    try {
      const kept = await this.read(vault, board, preview.look);
      const sameState = kept?.stamp === undefined || stamp === undefined || kept.stamp === stamp;
      if (kept !== null && sameState && kept.seq > preview.seq) return false;
      const file: PreviewFile = {
        look: preview.look,
        seq: preview.seq,
        area: preview.area,
        width: preview.width,
        height: preview.height,
        png,
        ...(stamp === undefined ? {} : { stamp }),
      };
      await this.#store.write(vault, board, preview.look, encodePreview(board, file));
      this.#writes += 1;
      if (this.#writes % SWEEP_EVERY === 1) await this.#store.sweep(this.#limit);
      return true;
    } catch (error) {
      // A full disk or a folder that cannot be written keeps nothing, and is logged.
      logFailure(error);
      return false;
    }
  }

  /**
   * The preview kept for `board` of `vault` in `look`, or null: none kept, or what is kept fails
   * its checks, or the store cannot be read.
   */
  async read(
    vault: string,
    board: string,
    look: PreviewLook,
  ): Promise<PreviewFile | null> {
    try {
      const bytes = await this.#store.read(vault, board, look);
      return bytes === null ? null : decodePreview(board, look, bytes);
    } catch (error) {
      // An id that names no file has no preview; a store that cannot be read is logged too.
      if (!(error instanceof ArgumentError)) logFailure(error);
      return null;
    }
  }

  /**
   * Whether a picture is kept for `board` in `look` that is out of date or missing: true for none
   * (or one that fails its checks) and for one painted for a stamp other than `stamp`; false for
   * one painted for it, and false for one kept with no stamp, which cannot be judged.
   */
  async needsPaint(
    vault: string,
    board: string,
    look: PreviewLook,
    stamp: string,
  ): Promise<boolean> {
    const kept = await this.read(vault, board, look);
    if (kept === null) return true;
    return kept.stamp !== undefined && kept.stamp !== stamp;
  }

  /**
   * The preview as the page is sent it, its picture as base64.
   */
  async view(vault: string, board: string, look: PreviewLook): Promise<BoardPreviewView | null> {
    const file = await this.read(vault, board, look);
    if (file === null) return null;
    return {
      look: file.look,
      seq: file.seq,
      area: file.area,
      width: file.width,
      height: file.height,
      data: encodeBase64(file.png),
    };
  }
}
