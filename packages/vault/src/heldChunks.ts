/**
 * @module
 * This device's chunks held back from sync (ADR-0408, ADR-0444, #1680 part d). A chunk that
 * touches a plugin below the floor the vault now asks for is kept in this device's own replica
 * folder and never sent, until the device rebases it (#1752 records which chunks those are). The
 * sync worker asks the vault worker for the list at every pass (`warden.held`), so a full pass, a
 * push pass and a pass after a restart all leave the same files out. The list is local
 * bookkeeping in the app data folder, never in the vault, so it never syncs. Every path is read
 * through the vault path schema and must be a chunk of this device's own replica folder, so a
 * hostile caller or a damaged record can hold back nothing but this device's own chunks.
 */
import { ArgumentError, FormatError, LimitExceededError } from "@notorious/validation/errors";
import { ID_PATTERN } from "./ids.ts";
import { readChunkName } from "./files.ts";

/**
 * The most chunks held at once. A device away for a month holds a few hundred; the bound keeps a
 * hostile or looping caller from growing the record without end.
 */
export const MAX_HELD_CHUNKS = 10_000;

/**
 * Where the list of held chunks is kept between runs: the app data folder in the app, memory in
 * tests. `read` answers what was written last, or an empty list when nothing was.
 */
export interface HeldStore {
  read(): Promise<unknown>;
  write(paths: readonly string[]): Promise<void>;
}

/**
 * The document roots a chunk's path may start with: a document folder, the vault tree or the
 * thread index.
 */
function rootLength(parts: readonly string[]): number {
  if (parts[0] === "docs") return ID_PATTERN.test(parts[1] ?? "") ? 2 : 0;
  return parts[0] === "tree" || parts[0] === "threads" ? 1 : 0;
}

/**
 * Why `path` is not a chunk of `replica`'s own folder, or null when it is: a document's (or the
 * tree's, or the thread index's) `changes/<replica>/<six digit number>.chg`, with no dot segment,
 * empty segment, upper-case look-alike or longer path.
 */
export function heldPathProblem(path: string, replica: string): string | null {
  if (typeof path !== "string" || path.length > 200) return "not a vault path";
  const parts = path.split("/");
  const root = rootLength(parts);
  if (root === 0 || parts.length !== root + 3) return "not a chunk's path";
  if (parts[root] !== "changes") return "not a chunk's path";
  if (parts[root + 1] !== replica) return "not a chunk of this device's own folder";
  const number = readChunkName(parts[root + 2] ?? "");
  return number === undefined ? "not a chunk's name" : null;
}

/**
 * The held chunks of one vault on this device.
 */
export class HeldChunks {
  readonly #replica: string;
  readonly #store: HeldStore | null;
  #paths: Set<string> | null = null;
  /**
   * Changes to the list wait for each other, so two writes never interleave.
   */
  #writing: Promise<unknown> = Promise.resolve();

  constructor(replica: string, store: HeldStore | null = null) {
    this.#replica = replica;
    this.#store = store;
  }

  /**
   * The held paths, in name order. Reads the record on the first call; a record that does not
   * read is refused rather than taken for an empty list, so a damaged record never lets a held
   * chunk be sent.
   */
  async paths(): Promise<readonly string[]> {
    return [...await this.#loaded()].sort();
  }

  /**
   * Holds `paths` back from sync. All or none: one path that is not a chunk of this device's own
   * folder refuses the whole call, and so does one that would pass the bound. Returns how many
   * were newly held.
   */
  hold(paths: readonly string[]): Promise<number> {
    return this.#change((held) => {
      for (const path of paths) this.#check(path);
      const before = held.size;
      for (const path of paths) held.add(path);
      if (held.size > MAX_HELD_CHUNKS) {
        throw new LimitExceededError({
          code: "vault.too-large",
          message: `more than ${MAX_HELD_CHUNKS} chunks are held`,
          context: { count: held.size },
        });
      }
      return held.size - before;
    });
  }

  /**
   * Lets `paths` go to sync again, once rebased or when the plugin is updated. A path not held is
   * passed over; one that is not a chunk of this device's own folder refuses the call. Returns
   * how many were released.
   */
  release(paths: readonly string[]): Promise<number> {
    return this.#change((held) => {
      for (const path of paths) this.#check(path);
      const before = held.size;
      for (const path of paths) held.delete(path);
      return before - held.size;
    });
  }

  #check(path: string): void {
    const problem = heldPathProblem(path, this.#replica);
    if (problem === null) return;
    throw new ArgumentError({
      code: "vault.path-refused",
      message: `a held chunk must be a chunk of this device's own folder (${problem})`,
      context: { length: typeof path === "string" ? path.length : 0 },
    });
  }

  /**
   * Runs `edit` on the held set, then keeps the record when it changed the set. A failed edit or a
   * failed write leaves the set as it was.
   */
  #change(edit: (held: Set<string>) => number): Promise<number> {
    const run = this.#writing.then(async () => {
      const held = new Set(await this.#loaded());
      const count = edit(held);
      if (count === 0) return 0;
      await this.#store?.write([...held].sort());
      this.#paths = held;
      return count;
    });
    // The chain only orders the changes: it never rejects, and each failure is its caller's.
    this.#writing = Promise.allSettled([run]);
    return run;
  }

  async #loaded(): Promise<Set<string>> {
    if (this.#paths !== null) return this.#paths;
    const read = this.#store === null ? [] : await this.#store.read();
    const held = this.#readRecord(read);
    this.#paths = held;
    return held;
  }

  /**
   * Reads a stored record: a list of at most MAX_HELD_CHUNKS paths, each a chunk of this device's
   * own folder. Anything else is a damaged record.
   */
  #readRecord(record: unknown): Set<string> {
    if (!Array.isArray(record) || record.length > MAX_HELD_CHUNKS) throw heldRecordUnreadable();
    const held = new Set<string>();
    for (const path of record) {
      if (typeof path !== "string" || heldPathProblem(path, this.#replica) !== null) {
        throw heldRecordUnreadable();
      }
      held.add(path);
    }
    return held;
  }
}

/**
 * The refusal for a record of held chunks that does not read.
 */
export function heldRecordUnreadable(): FormatError {
  return new FormatError({
    code: "vault.record-refused",
    message: "the record of held chunks does not read, so nothing is sent until it is mended",
  });
}
