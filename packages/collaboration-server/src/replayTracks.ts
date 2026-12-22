/**
 * @module
 * The two kinds of track a replay index keeps for each block and connector: what it was after
 * each change that touched it. A point in history is a change index, `-1` before the first
 * change. Looking a value up is a binary search for the last entry at or before the point,
 * so any point is answered in either direction without replaying anything.
 *
 * Text is kept apart from the other fields, as edits: a full copy every `TEXT_CHECKPOINT`
 * edits and one splice (where, how much went, what came) between, so an hour of typing in a
 * long note costs its splices, not a copy of the note per keystroke.
 *
 * ```mermaid
 * flowchart LR
 *   POINT["A point"] -->|"binary search"| ENTRY["Last entry at or before it"]
 *   ENTRY -->|"value track"| VALUE["The fields"]
 *   ENTRY -->|"text track"| FULL["Nearest full copy"] -->|"apply the splices after it"| TEXT["The text"]
 * ```
 */

/**
 * How many splices a text track keeps between full copies of the text. Reading a text applies
 * at most this many.
 */
export const TEXT_CHECKPOINT = 32;

/**
 * The index of the last entry at or before `point` in an ascending list, or -1 for none.
 */
export function lastAtOrBefore(indexes: readonly number[], point: number): number {
  let low = 0;
  let high = indexes.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const index = indexes[middle];
    if (index !== undefined && index <= point) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}

/**
 * What a block's or connector's fields were after each change that touched it. Null means it
 * did not exist then.
 */
export class ValueTrack<T> {
  readonly #indexes: number[] = [];
  readonly #values: (T | null)[] = [];

  /**
   * Records the value after change `index`. Changes are added in order; a second value for the
   * same change replaces the first.
   */
  add(index: number, value: T | null): void {
    if (this.#indexes.at(-1) === index) {
      this.#values[this.#values.length - 1] = value;
      return;
    }
    this.#indexes.push(index);
    this.#values.push(value);
  }

  /**
   * The value after change `point`, or null when it did not exist then.
   */
  at(point: number): T | null {
    const entry = lastAtOrBefore(this.#indexes, point);
    return this.#values[entry] ?? null;
  }

  /**
   * Every value it has held, in order, null ones included.
   */
  values(): readonly (T | null)[] {
    return this.#values;
  }
}

/**
 * One edit to a text: `remove` characters at `at` replaced by `insert`. Positions count
 * UTF-16 code units, as JavaScript strings do.
 */
interface Splice {
  readonly at: number;
  readonly remove: number;
  readonly insert: string;
}

/**
 * The splice that turns `before` into `after`: what lies between their common start and their
 * common end.
 */
export function spliceBetween(before: string, after: string): Splice {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let end = 0;
  while (
    end < shortest - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  ) end++;
  return {
    at: start,
    remove: before.length - start - end,
    insert: after.slice(start, after.length - end),
  };
}

function applySplice(text: string, splice: Splice): string {
  return text.slice(0, splice.at) + splice.insert + text.slice(splice.at + splice.remove);
}

/**
 * What a block's text was after each change that edited it.
 */
export class TextTrack {
  readonly #indexes: number[] = [];
  /**
   * A full copy of the text, or the splice from the entry before.
   */
  readonly #entries: (string | Splice)[] = [];
  #latest = "";
  #sinceFull = 0;
  /**
   * The last text read, by entry, since scrubbing reads the same text again and again.
   */
  #cache: { entry: number; text: string } | null = null;

  /**
   * Records the text after change `index`. Changes are added in order; a second text for the
   * same change is a later entry, which a lookup finds first.
   */
  add(index: number, text: string): void {
    const splice = spliceBetween(this.#latest, text);
    // A full copy when the chain is long, when this is the first entry, or when the splice
    // would hold most of the text anyway.
    const full = this.#entries.length === 0 || this.#sinceFull >= TEXT_CHECKPOINT ||
      splice.insert.length * 2 > text.length;
    this.#indexes.push(index);
    this.#entries.push(full ? text : splice);
    this.#sinceFull = full ? 0 : this.#sinceFull + 1;
    this.#latest = text;
  }

  /**
   * The text after change `point`, or empty before the first entry.
   */
  at(point: number): string {
    return this.#textOfEntry(lastAtOrBefore(this.#indexes, point));
  }

  /**
   * True when the text was edited by a change after `from` and at or before `to`.
   */
  editedBetween(from: number, to: number): boolean {
    const index = this.#indexes[lastAtOrBefore(this.#indexes, to)];
    return index !== undefined && index > from;
  }

  #textOfEntry(entry: number): string {
    if (entry < 0) return "";
    if (this.#cache !== null && this.#cache.entry === entry) return this.#cache.text;
    // Walk back to the nearest full copy, then apply the splices after it in order.
    // The first entry is always a full copy; the walk stops there whatever it holds.
    let start = entry;
    let base = this.#entries[start];
    while (typeof base !== "string" && start > 0) base = this.#entries[--start];
    let text = typeof base === "string" ? base : "";
    for (let at = start + 1; at <= entry; at++) {
      const splice = this.#entries[at];
      if (splice !== undefined && typeof splice !== "string") text = applySplice(text, splice);
    }
    this.#cache = { entry, text };
    return text;
  }
}
