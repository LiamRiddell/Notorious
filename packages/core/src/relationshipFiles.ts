/**
 * @module
 * Where the core keeps each board's relationship index between runs (#1270, ADR-0320 addendum):
 * `relationships/<vault id>/<board id>.relationships` in the app data folder. The board worker
 * that keeps the index has no file access, so it sends the bytes to the core
 * (`board.relationships`), which writes them beside the file under a name of their own and renames
 * them over it, so a crash leaves the old file or the new one, never half of one. The core reads
 * the file back when it opens the board, and the board worker checks it before trusting any of
 * it. A file of a board no longer in its vault is removed after the vault's tree changes.
 *
 * ```mermaid
 * flowchart LR
 *   WORKER["Board worker"] -->|"board.relationships (bytes)"| CORE["Core"]
 *   CORE --> TEMPORARY["write board.relationships.<uuid>.tmp"]
 *   TEMPORARY --> RENAME["rename over board.relationships"]
 *   OPEN["opening the board"] --> READ["read the file, at most 256 MiB"]
 *   READ -->|"collaboration.open (relationships)"| WORKER
 * ```
 */
import { MAX_RELATIONSHIP_FILE_BYTES } from "@notorious/model";
import { BOARD_ID_PATTERN } from "@notorious/protocol";
import { loggedFallback } from "@notorious/validation/errorReports";
import { ArgumentError } from "@notorious/validation/errors";
import { join } from "@std/path";
import { logFailure } from "./failureLog.ts";

/**
 * The ending of every saved index's file name.
 */
const FILE_ENDING = ".relationships";

/**
 * Where relationship indexes are kept: a folder on disk, or nowhere (tests, tools).
 */
export interface RelationshipFiles {
  /**
   * The bytes saved for `board` of `vault`, or null for none.
   */
  read(vault: string, board: string): Promise<Uint8Array | null>;
  /**
   * Saves `bytes` for `board` of `vault`, replacing what was saved whole.
   */
  write(vault: string, board: string, bytes: Uint8Array): Promise<void>;
  /**
   * Removes the files of `vault` whose board is not among `boards`, answering how many.
   */
  prune(vault: string, boards: ReadonlySet<string>): Promise<number>;
}

/**
 * Keeps nothing: every board's index is built again after a start.
 */
export const NO_RELATIONSHIP_FILES: RelationshipFiles = Object.freeze({
  read: () => Promise.resolve(null),
  write: () => Promise.resolve(),
  prune: () => Promise.resolve(0),
});

/**
 * Throws unless `id` is a vault or board id, the only names that may become part of a path.
 */
function checkId(id: string, what: string): void {
  if (!BOARD_ID_PATTERN.test(id)) {
    throw new ArgumentError({ message: `${what} is not an id`, context: { argument: "id" } });
  }
}

/**
 * Relationship indexes in a folder on disk.
 */
export class FolderRelationshipFiles implements RelationshipFiles {
  readonly #folder: string;

  /**
   * A store in `folder`, which the core may read and write.
   */
  constructor(folder: string) {
    this.#folder = folder;
  }

  async read(vault: string, board: string): Promise<Uint8Array | null> {
    const path = this.#path(vault, board);
    try {
      const status = await Deno.lstat(path);
      // A link, a folder or a file too large to be an index is never read into memory.
      if (!status.isFile || status.size > MAX_RELATIONSHIP_FILE_BYTES) return null;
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
      // A write that failed before it made the file leaves nothing to remove.
      await Deno.remove(temporary)
        .catch((removing) => loggedFallback(removing, undefined, "core", Deno.errors.NotFound));
      throw error;
    }
  }

  async prune(vault: string, boards: ReadonlySet<string>): Promise<number> {
    checkId(vault, "the vault");
    const folder = join(this.#folder, vault);
    const names: string[] = [];
    try {
      for await (const entry of Deno.readDir(folder)) if (entry.isFile) names.push(entry.name);
    } catch (error) {
      // A vault none of whose boards was read yet has no folder.
      if (error instanceof Deno.errors.NotFound) return 0;
      throw error;
    }
    let removed = 0;
    for (const name of names) {
      const board = name.endsWith(FILE_ENDING) ? name.slice(0, -FILE_ENDING.length) : null;
      if (board === null || boards.has(board)) continue;
      try {
        await Deno.remove(join(folder, name));
        removed += 1;
      } catch (error) {
        // A file already gone was not removed by this; any other failure is logged.
        if (!(error instanceof Deno.errors.NotFound)) logFailure(error);
      }
    }
    return removed;
  }

  #path(vault: string, board: string): string {
    checkId(vault, "the vault");
    checkId(board, "the board");
    return join(this.#folder, vault, `${board}${FILE_ENDING}`);
  }
}
