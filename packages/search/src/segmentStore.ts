/**
 * @module
 * Where boards' saved search entries are kept (ADR-0154): this device's search index folder in
 * the app data folder, a folder per vault and a file per board, `<vault id>/<board id>.segment`.
 * A file is replaced whole: the new bytes are written beside it under a name of their own and
 * then renamed over it, so a crash mid-write leaves the old file or the new one, never half of
 * one, and a left-over temporary file is never read.
 *
 * The search worker is the only thread allowed in the folder. Every name it is asked for is
 * checked as a vault or board id before it becomes part of a path, so no request can reach
 * outside the folder.
 */
import { join } from "@std/path";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { SEALED_OVERHEAD_BYTES } from "@notorious/storage";
import { MAX_SEGMENT_BYTES } from "./segment.ts";
import { ArgumentError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * Where a board's saved entries are read, written and removed.
 */
export interface SegmentStore {
  /**
   * The bytes saved for `board` of `vault`, or null when there are none or they are too large.
   */
  read(vault: string, board: string): Promise<Uint8Array | null>;
  /**
   * Saves `bytes` for `board` of `vault`, replacing what was saved.
   */
  write(vault: string, board: string, bytes: Uint8Array): Promise<void>;
  /**
   * Removes what was saved for `board` of `vault`, if anything was.
   */
  remove(vault: string, board: string): Promise<void>;
  /**
   * The boards of `vault` that have a file saved, in no order. A file mid-write, under a
   * temporary name, is not one.
   */
  list(vault: string): Promise<string[]>;
  /**
   * The first `length` bytes of the file saved for `board` of `vault` (fewer when it is
   * shorter), or null when there is none: enough to tell a plain file from a sealed one without
   * reading all of it.
   */
  head(vault: string, board: string, length: number): Promise<Uint8Array | null>;
}

/**
 * The longest file a store reads: a segment at its largest, sealed.
 */
const MAX_FILE_BYTES = MAX_SEGMENT_BYTES + SEALED_OVERHEAD_BYTES;

/**
 * The suffix of a board's file.
 */
export const SEGMENT_SUFFIX = ".segment";

/**
 * The suffix of an asset's file: a content document's or a text file's entries (ADR-0414 §8),
 * kept beside the boards' files under the same vault folder.
 */
export const CONTENT_SEGMENT_SUFFIX = ".content";

/**
 * Throws an ArgumentError unless `id` is a vault or board id, the only names that may become
 * part of a path; `what` names which of the two it is.
 */
function checkId(id: string, what: "vault" | "board"): void {
  if (!BOARD_ID_PATTERN.test(id)) {
    throw new ArgumentError({
      message: `the ${what} is not an id`,
      part: "search-worker",
      context: { argument: what },
    });
  }
}

/**
 * Removes the file at `path`, if it is there. A file already gone is what the removal wanted;
 * any other failure is passed on.
 */
async function removeIfThere(path: string): Promise<void> {
  try {
    await Deno.remove(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
}

/**
 * The saved entries in a folder on disk.
 */
export class FolderSegmentStore implements SegmentStore {
  readonly #folder: string;
  readonly #suffix: string;

  /**
   * A store in `folder`, which the caller may read and write, of files named with `suffix`: a
   * board's by default, or an asset's.
   */
  constructor(folder: string, suffix: string = SEGMENT_SUFFIX) {
    this.#folder = folder;
    this.#suffix = suffix;
  }

  async read(vault: string, board: string): Promise<Uint8Array | null> {
    const path = this.#path(vault, board);
    try {
      // A file too large to be one is never read into memory.
      if ((await Deno.stat(path)).size > MAX_FILE_BYTES) return null;
      return await Deno.readFile(path);
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
  }

  async write(vault: string, board: string, bytes: Uint8Array): Promise<void> {
    const path = this.#path(vault, board);
    await Deno.mkdir(join(this.#folder, vault), { recursive: true });
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await Deno.writeFile(temporary, bytes);
      await Deno.rename(temporary, path);
    } catch (error) {
      // The temporary file is cleared away; a failure to clear it is logged, and the failure
      // of the write is what the caller is told.
      await removeIfThere(temporary).catch((left: unknown) =>
        logError(UnexpectedError.from(left, "search-worker"))
      );
      throw error;
    }
  }

  async remove(vault: string, board: string): Promise<void> {
    await removeIfThere(this.#path(vault, board));
  }

  async list(vault: string): Promise<string[]> {
    checkId(vault, "vault");
    const boards: string[] = [];
    try {
      for await (const entry of Deno.readDir(join(this.#folder, vault))) {
        const board = entry.name.slice(0, -this.#suffix.length);
        // Only a file named for a board; a temporary file and anything else is passed over.
        if (entry.isFile && entry.name.endsWith(this.#suffix) && BOARD_ID_PATTERN.test(board)) {
          boards.push(board);
        }
      }
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
    }
    return boards;
  }

  async head(vault: string, board: string, length: number): Promise<Uint8Array | null> {
    const path = this.#path(vault, board);
    let file: Deno.FsFile;
    try {
      file = await Deno.open(path, { read: true });
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return null;
      throw error;
    }
    try {
      const bytes = new Uint8Array(length);
      const read = await file.read(bytes);
      return bytes.subarray(0, read ?? 0);
    } finally {
      file.close();
    }
  }

  #path(vault: string, board: string): string {
    checkId(vault, "vault");
    checkId(board, "board");
    return join(this.#folder, vault, `${board}${this.#suffix}`);
  }
}

/**
 * Saved entries kept in memory: for tests, and for a worker given no folder.
 */
export class MemorySegmentStore implements SegmentStore {
  readonly #files = new Map<string, Uint8Array>();

  /**
   * How many boards have entries saved.
   */
  get size(): number {
    return this.#files.size;
  }

  read(vault: string, board: string): Promise<Uint8Array | null> {
    return Promise.resolve(this.#files.get(`${vault}/${board}`) ?? null);
  }

  write(vault: string, board: string, bytes: Uint8Array): Promise<void> {
    this.#files.set(`${vault}/${board}`, bytes.slice());
    return Promise.resolve();
  }

  remove(vault: string, board: string): Promise<void> {
    this.#files.delete(`${vault}/${board}`);
    return Promise.resolve();
  }

  list(vault: string): Promise<string[]> {
    const prefix = `${vault}/`;
    return Promise.resolve(
      [...this.#files.keys()].filter((key) => key.startsWith(prefix)).map((key) =>
        key.slice(prefix.length)
      ),
    );
  }

  head(vault: string, board: string, length: number): Promise<Uint8Array | null> {
    const bytes = this.#files.get(`${vault}/${board}`);
    return Promise.resolve(bytes === undefined ? null : bytes.slice(0, length));
  }
}
