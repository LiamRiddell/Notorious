/**
 * @module
 * The index's dictionary: every word it holds, sorted, so a prefix is one binary search and a
 * word with a typo is found by walking the sorted words as a tree (ADR-0145). Words sharing a
 * start share the work of comparing it, and a start already too far from the word sought skips
 * every word that begins with it, so a search with typos reads a small part of the dictionary.
 *
 * New words wait in a short sorted list beside the main one and are merged into it in one pass
 * once there are `PENDING_LIMIT` of them, so adding a word never moves the whole dictionary.
 */
import { lowerBoundOfWords } from "@notorious/common";

/**
 * How many new words wait beside the sorted dictionary before they are merged into it.
 */
export const PENDING_LIMIT = 1_024;

/**
 * A word the dictionary found for a word sought, and how many edits apart they are: 0 for the
 * word itself or a word it begins.
 */
export interface FoundWord {
  readonly word: string;
  readonly edits: number;
}

/**
 * The first index in `words`, from `from` on, whose word does not begin with `start`, given that
 * the word at `from` does. Words beginning with `start` sit together in sorted order.
 */
function pastStart(words: readonly string[], start: string, from: number): number {
  let low = from;
  let high = words.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((words[middle] ?? "").startsWith(start)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * How many leading code units `left` and `right` share.
 */
function sharedStart(left: string, right: string): number {
  const end = Math.min(left.length, right.length);
  let at = 0;
  while (at < end && left.charCodeAt(at) === right.charCodeAt(at)) at++;
  return at;
}

/**
 * The sorted words of an index, with the newest waiting beside them.
 */
export class TermDictionary {
  #sorted: string[] = [];
  readonly #pending: string[] = [];

  /**
   * How many words it holds.
   */
  get size(): number {
    return this.#sorted.length + this.#pending.length;
  }

  /**
   * Adds `word`, which the caller knows is not held yet.
   */
  add(word: string): void {
    this.#pending.splice(lowerBoundOfWords(this.#pending, word), 0, word);
    if (this.#pending.length >= PENDING_LIMIT) this.#merge();
  }

  /**
   * Keeps only the words `keep` answers true for, as the index does when it compacts.
   */
  retain(keep: (word: string) => boolean): void {
    this.#merge();
    this.#sorted = this.#sorted.filter(keep);
  }

  /**
   * Calls `visit` with every word that begins with `start`, `start` itself included, in order
   * within each of the two lists.
   */
  withStart(start: string, visit: (word: string) => void): void {
    for (const words of [this.#sorted, this.#pending]) {
      for (let at = lowerBoundOfWords(words, start); at < words.length; at++) {
        const word = words[at] ?? "";
        if (!word.startsWith(start)) break;
        visit(word);
      }
    }
  }

  /**
   * Every word at most `maxEdits` edits (an insertion, a deletion, a change of one code unit or
   * two neighbors swapped, so `recieve` is one edit from `receive`) from `sought`. With `asStart`, a word also counts when only its start is that close, as for
   * the word being typed, and `edits` is then the distance from that start.
   */
  near(sought: string, maxEdits: number, asStart: boolean): FoundWord[] {
    const found: FoundWord[] = [];
    if (maxEdits < 0) return found;
    for (const words of [this.#sorted, this.#pending]) {
      walkNear(words, sought, maxEdits, asStart, found);
    }
    return found;
  }

  /**
   * Merges the waiting words into the sorted ones in one pass.
   */
  #merge(): void {
    if (this.#pending.length === 0) return;
    const sorted = this.#sorted;
    const pending = this.#pending;
    const merged = new Array<string>(sorted.length + pending.length);
    let left = 0;
    let right = 0;
    for (let at = 0; at < merged.length; at++) {
      const fromLeft = right >= pending.length ||
        (left < sorted.length && (sorted[left] ?? "") < (pending[right] ?? ""));
      merged[at] = fromLeft ? sorted[left++] ?? "" : pending[right++] ?? "";
    }
    this.#sorted = merged;
    pending.length = 0;
  }
}

/**
 * Walks sorted `words` as a tree, keeping one row of the edit distance table per code unit of
 * the current word, and adds to `found` each word within `maxEdits` of `sought`.
 */
function walkNear(
  words: readonly string[],
  sought: string,
  maxEdits: number,
  asStart: boolean,
  found: FoundWord[],
): void {
  const columns = sought.length + 1;
  if (asStart && sought.length <= maxEdits) {
    // Even the empty start is close enough: every word is found.
    for (const word of words) found.push({ word, edits: sought.length });
    return;
  }
  // rows[depth] is the distance from each start of `sought` to the word's first `depth` units.
  const rows: Int32Array[] = [Int32Array.from({ length: columns }, (_, column) => column)];
  let previous = "";
  let validDepth = 0;
  let at = 0;
  while (at < words.length) {
    const word = words[at] ?? "";
    let depth = Math.min(sharedStart(previous, word), validDepth);
    previous = word;
    let skipTo = -1;
    // Extend the table one code unit at a time from where it is still valid for this word.
    while (depth < word.length) {
      const row = nextRow(rows, depth, sought, word);
      depth++;
      const last = row[columns - 1] ?? 0;
      if (asStart && last <= maxEdits) {
        // This start is close enough: every word that begins with it is found.
        skipTo = pastStart(words, word.slice(0, depth), at);
        pushRange(words, at, skipTo, last, found);
        break;
      }
      // A swap reaches back two rows, so a start is only out of reach when the row before is too.
      if (minimum(row) > maxEdits && minimum(rows[depth - 1] ?? row) + 1 > maxEdits) {
        // No word beginning this way can come back within reach.
        skipTo = pastStart(words, word.slice(0, depth), at);
        break;
      }
    }
    validDepth = depth;
    if (skipTo >= 0) {
      at = Math.max(skipTo, at + 1);
      continue;
    }
    const distance = rows[word.length]?.[columns - 1] ?? maxEdits + 1;
    if (distance <= maxEdits) found.push({ word, edits: distance });
    at++;
  }
}

/**
 * Adds `words` from `start` up to `end` to `found`, each `edits` away.
 */
function pushRange(
  words: readonly string[],
  start: number,
  end: number,
  edits: number,
  found: FoundWord[],
): void {
  for (let each = start; each < end; each++) found.push({ word: words[each] ?? "", edits });
}

/**
 * Fills and answers `rows[depth + 1]`: the table's next row after `word`'s code unit at `depth`,
 * counting two neighbors swapped as one edit.
 */
function nextRow(rows: Int32Array[], depth: number, sought: string, word: string): Int32Array {
  const unit = word.charCodeAt(depth);
  const before = depth > 0 ? word.charCodeAt(depth - 1) : -1;
  const above = rows[depth] ?? new Int32Array(sought.length + 1);
  const twoAbove = depth > 0 ? rows[depth - 1] : undefined;
  let row = rows[depth + 1];
  if (row === undefined) rows[depth + 1] = row = new Int32Array(sought.length + 1);
  row[0] = depth + 1;
  for (let column = 1; column <= sought.length; column++) {
    const expected = sought.charCodeAt(column - 1);
    const change = (above[column - 1] ?? 0) + (expected === unit ? 0 : 1);
    const insert = (row[column - 1] ?? 0) + 1;
    const remove = (above[column] ?? 0) + 1;
    let best = Math.min(change, insert, remove);
    // `ab` sought where the word has `ba`: one swap.
    const swapped = twoAbove !== undefined && column > 1 && expected === before &&
      sought.charCodeAt(column - 2) === unit && expected !== unit;
    if (swapped) best = Math.min(best, (twoAbove[column - 2] ?? 0) + 1);
    row[column] = best;
  }
  return row;
}

/**
 * The smallest value in `row`.
 */
function minimum(row: Int32Array): number {
  let least = row[0] ?? 0;
  for (let column = 1; column < row.length; column++) least = Math.min(least, row[column] ?? 0);
  return least;
}
