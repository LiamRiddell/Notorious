/**
 * @module
 * What the search worker remembers of the blocks it described (ADR-0501): the title and the text
 * of at most `MAX_DESCRIBE_CACHED` blocks, each with the version of its board that the text was
 * read at. A page asking for the same blocks again, as a person typing a phrase does, is answered
 * from here without the board's history being read from the vault, sent and imported again.
 *
 * An entry is served only while the index holds its board at that same version: a board that
 * changed, was forgotten or was never read by the index has no entry that can be served; an
 * entry that no longer matches is let go by the bound and by `forget`. Nothing here is saved, so a
 * worker that restarts starts empty. The text is data from a vault and is only ever drawn as text.
 */
import type { CrdtVersion } from "@notorious/model";

/**
 * The most blocks held: a few hundred kilobytes at the longest title and text.
 */
export const MAX_DESCRIBE_CACHED = 160;

/**
 * What is held for one block.
 */
interface Held {
  readonly version: CrdtVersion;
  readonly title: string;
  readonly text: string;
}

/**
 * True when two versions are the same; a missing version is the same as nothing.
 */
export function sameVersion(first: CrdtVersion | null, second: CrdtVersion | null): boolean {
  if (first === null || second === null) return false;
  const left = Object.entries(first);
  return left.length === Object.keys(second).length &&
    left.every(([peer, count]) => Object.hasOwn(second, peer) && second[peer] === count);
}

/**
 * The described blocks the worker holds, least recently used going first when it is full.
 */
export class DescribeCache {
  // A Map keyed by board and block, so an id named like an inherited property is only a key.
  readonly #held = new Map<string, Held>();
  readonly #limit: number;

  constructor(limit: number = MAX_DESCRIBE_CACHED) {
    this.#limit = Number.isInteger(limit) && limit > 0 ? limit : MAX_DESCRIBE_CACHED;
  }

  /**
   * How many blocks are held.
   */
  get size(): number {
    return this.#held.size;
  }

  /**
   * The title and text held for `block` of `board`, only while its board is at `version` now (the
   * version the index holds, null when it holds none or is not settled); an entry found at
   * another version is dropped.
   */
  get(
    board: string,
    block: string,
    version: CrdtVersion | null,
  ): { readonly title: string; readonly text: string } | undefined {
    const key = keyOf(board, block);
    const held = this.#held.get(key);
    if (held === undefined) return undefined;
    // Not dropped when the version differs: the entry may be of a version the index has not yet
    // reached, and an entry that never matches is let go by the bound.
    if (!sameVersion(held.version, version)) return undefined;
    // Used now: it goes to the end, so the entries not used for longest are the ones to go.
    this.#held.delete(key);
    this.#held.set(key, held);
    return { title: held.title, text: held.text };
  }

  /**
   * Holds the words of `block` of `board` as read at `version`, letting the entry not used for
   * longest go when the cache is full.
   */
  set(board: string, block: string, version: CrdtVersion, title: string, text: string): void {
    const key = keyOf(board, block);
    this.#held.delete(key);
    while (this.#held.size >= this.#limit) {
      const oldest = this.#held.keys().next();
      if (oldest.done === true) break;
      this.#held.delete(oldest.value);
    }
    this.#held.set(key, { version: { ...version }, title, text });
  }

  /**
   * Lets go of every entry of `board`, as when the index forgets it.
   */
  forget(board: string): void {
    const prefix = `${board}\n`;
    for (const key of [...this.#held.keys()]) if (key.startsWith(prefix)) this.#held.delete(key);
  }

  /**
   * Lets go of everything.
   */
  clear(): void {
    this.#held.clear();
  }
}

/**
 * The key of a block of a board: ids are checked tokens with no line break.
 */
function keyOf(board: string, block: string): string {
  return `${board}\n${block}`;
}
