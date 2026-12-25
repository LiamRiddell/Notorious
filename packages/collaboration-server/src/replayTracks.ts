/**
 * @module
 * The two kinds of track a replay index keeps for each block and connector: what it was after
 * each change that touched it. A point in history is a change index, `-1` before the first
 * change. Looking a value up is a binary search for the last entry at or before the point,
 * so any point is answered in either direction without replaying anything.
 *
 * Text is kept apart from the other fields, as edits: a full copy every `TEXT_CHECKPOINT`
 * edits and one splice (where, how much went, what came) between, so an hour of typing in a
 * long note costs its splices, not a copy of the note per keystroke. How a text is formatted is
 * kept the same way (formatTrack.ts).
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
   * The latest value recorded, or null when there is none or the item was gone.
   */
  last(): T | null {
    return this.#values.at(-1) ?? null;
  }

  /**
   * Every value it has held, in order, null ones included.
   */
  values(): readonly (T | null)[] {
    return this.#values;
  }
}

/**
 * What a splice track keeps: a text or a list, cut and joined the same way.
 */
interface Sequence<Body> {
  readonly length: number;
  slice(start: number, end?: number): Body;
  concat(...parts: Body[]): Body;
}

/**
 * One edit to a text or a list: `remove` places at `at` replaced by `insert`. A text's places are
 * UTF-16 code units, as JavaScript strings count them.
 */
export interface Splice<Body> {
  readonly at: number;
  readonly remove: number;
  readonly insert: Body;
}

/**
 * The splice that turns `before` into `after`: what lies between their common start and their
 * common end.
 */
export function spliceBetween(before: string, after: string): Splice<string> {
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

function applySplice<Body extends Sequence<Body>>(body: Body, splice: Splice<Body>): Body {
  return body.slice(0, splice.at).concat(splice.insert, body.slice(splice.at + splice.remove));
}

/**
 * What a text or a list was after each change that edited it.
 */
export class SpliceTrack<Body extends Sequence<Body>> {
  readonly #indexes: number[] = [];
  /**
   * A full copy, or the splice from the entry before.
   */
  readonly #entries: ({ readonly whole: Body } | Splice<Body>)[] = [];
  readonly #empty: Body;
  /**
   * Finds the splice that turns one body into another.
   */
  readonly #between: (before: Body, after: Body) => Splice<Body>;
  #latest: Body;
  #sinceFull = 0;
  /**
   * The last body read, by entry, since scrubbing reads the same one again and again.
   */
  #cache: { readonly entry: number; readonly body: Body } | null = null;

  constructor(empty: Body, between: (before: Body, after: Body) => Splice<Body>) {
    this.#empty = empty;
    this.#between = between;
    this.#latest = empty;
  }

  /**
   * Records the body after change `index`. Changes are added in order; a second one for the same
   * change is a later entry, which a lookup finds first, and one the change left as it was is no
   * entry.
   */
  add(index: number, body: Body): void {
    const splice = this.#between(this.#latest, body);
    const first = this.#entries.length === 0;
    if (!first && splice.remove === 0 && splice.insert.length === 0) return;
    // A full copy when the chain is long, when this is the first entry, or when the splice
    // would hold most of the body anyway.
    const full = first || this.#sinceFull >= TEXT_CHECKPOINT ||
      splice.insert.length * 2 > body.length;
    this.#indexes.push(index);
    this.#entries.push(full ? { whole: body } : splice);
    this.#sinceFull = full ? 0 : this.#sinceFull + 1;
    this.#latest = body;
  }

  /**
   * The body after change `point`, or empty before the first entry.
   */
  at(point: number): Body {
    return this.#bodyOfEntry(lastAtOrBefore(this.#indexes, point));
  }

  /**
   * True when the body was edited by a change after `from` and at or before `to`.
   */
  editedBetween(from: number, to: number): boolean {
    const index = this.#indexes[lastAtOrBefore(this.#indexes, to)];
    return index !== undefined && index > from;
  }

  #bodyOfEntry(entry: number): Body {
    if (entry < 0) return this.#empty;
    if (this.#cache !== null && this.#cache.entry === entry) return this.#cache.body;
    // Walk back to the nearest full copy, then apply the splices after it in order.
    // The first entry is always a full copy; the walk stops there whatever it holds.
    let start = entry;
    let base = this.#entries[start];
    while (base !== undefined && !("whole" in base) && start > 0) base = this.#entries[--start];
    let body = base !== undefined && "whole" in base ? base.whole : this.#empty;
    for (let at = start + 1; at <= entry; at++) {
      const splice = this.#entries[at];
      if (splice !== undefined && !("whole" in splice)) body = applySplice(body, splice);
    }
    this.#cache = { entry, body };
    return body;
  }
}

/**
 * What a block's text was after each change that edited it.
 */
export class TextTrack extends SpliceTrack<string> {
  constructor() {
    super("", spliceBetween);
  }
}
