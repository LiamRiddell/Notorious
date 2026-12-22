/**
 * @module
 * The events waiting for one page, numbered by cursor (ADR-0032, docs/architecture/core.md,
 * Fast from the core to the screen). Until the page asks for them, a board's events coalesce:
 * a patch is merged into the patch waiting before it, so each block and connector waits at its
 * latest state, and the locks, who is here, the vote and each note's results keep only their
 * latest. A page busy drawing is sent one patch for everything that changed meanwhile, never a
 * growing list of them.
 *
 * An event the page has been handed is never changed: an answer that was lost is asked for again
 * from the same cursor and answered the same. A merged event takes the later event's place and
 * number, at the end of the queue, so every event of a topic still reaches the page in the order
 * of its numbers, and anything else on that topic (a snapshot, a reload) holds merging back.
 *
 * ```mermaid
 * flowchart LR
 *   P5["patch, seq 5 (waiting)"] -->|"patch, seq 7 arrives"| M["merged, seq 7, at the end"]
 *   L6["locks, seq 6"] --> Q["queue: locks 6, merged 7"]
 *   M --> Q
 *   Q -->|"next(cursor)"| PAGE["Page"]
 * ```
 */
import type { CoreEvent } from "@notorious/protocol";

/**
 * Which events a queue merges and how: the bridge's policy for its board topics.
 */
export interface Coalescing {
  /**
   * The key events that merge with one another share (a topic's patches, its locks, one note's
   * results), or null for an event that merges with none and holds merging back past it on its
   * topic.
   */
  keyOf(event: CoreEvent): string | null;
  /**
   * The data of `later` merged onto that of `earlier`, both of one key; null when the two cannot
   * be merged, so `later` is queued as it came. It may be a merge still gathering, which
   * `settle` turns into the data the page is sent.
   */
  merge(earlier: CoreEvent, later: CoreEvent): unknown;
  /**
   * The data a merged event is sent with, once nothing more merges into it.
   */
  settle(data: unknown): unknown;
}

/**
 * A queue that merges nothing.
 */
export const NO_COALESCING: Coalescing = Object.freeze({
  keyOf: () => null,
  merge: () => null,
  settle: (data: unknown) => data,
});

/**
 * One queued event and its cursor.
 */
interface Entry {
  readonly cursor: number;
  /**
   * The event; a merged one that waits is settled once, when nothing more merges into it.
   */
  event: CoreEvent;
}

/**
 * What the page is answered: the events after its cursor, and whether some it had not seen were
 * dropped from a queue that grew past its limit.
 */
export interface QueueAnswer {
  readonly events: CoreEvent[];
  readonly restart: boolean;
}

/**
 * The events waiting for one page.
 */
export class PageEventQueue {
  readonly #limit: number;
  readonly #coalescing: Coalescing;
  #entries: Entry[] = [];
  #cursor = 0;
  /**
   * The cursor of the last event dropped for the limit: a page behind it has missed events.
   */
  #dropped = 0;
  /**
   * The waiting event of each key, which a later one of that key merges into.
   */
  readonly #waiting = new Map<string, Entry>();
  /**
   * The keys waiting on each topic, so an event that merges with none lets them go.
   */
  readonly #keysOfTopic = new Map<string, Set<string>>();

  constructor(limit: number, coalescing: Coalescing = NO_COALESCING) {
    this.#limit = limit;
    this.#coalescing = coalescing;
  }

  /**
   * The cursor of the last event queued.
   */
  get cursor(): number {
    return this.#cursor;
  }

  /**
   * How many events wait in the queue, those already handed out included.
   */
  get size(): number {
    return this.#entries.length;
  }

  /**
   * Queues an event, merged into the one of its key that waits, when there is one.
   */
  push(event: CoreEvent): void {
    const key = this.#coalescing.keyOf(event);
    if (key === null) {
      this.#forgetTopic(event.topic);
      this.#append(event);
      return;
    }
    const earlier = this.#waiting.get(key);
    // Only a later event merges onto an earlier one: a topic followed again resends what the
    // page missed, numbered as before, and an older state never stands over a newer one.
    const merged = earlier !== undefined && event.seq > earlier.event.seq
      ? this.#coalescing.merge(earlier.event, event)
      : null;
    if (earlier !== undefined && merged !== null) this.#remove(earlier);
    // An earlier event that stays in the queue takes no more merges, so it is settled now; a
    // merge still gathering would otherwise reach the page as it is.
    else if (earlier !== undefined) this.#settle(earlier);
    const entry = this.#append(merged === null ? event : { ...event, data: merged });
    this.#waiting.set(key, entry);
    const keys = this.#keysOfTopic.get(event.topic) ?? new Set<string>();
    keys.add(key);
    this.#keysOfTopic.set(event.topic, keys);
  }

  /**
   * The events after `cursor`; each is handed out from now on, and so never changes again.
   */
  after(cursor: number): QueueAnswer {
    const restart = cursor < this.#dropped && cursor < this.#cursor;
    for (const entry of this.#waiting.values()) this.#settle(entry);
    this.#waiting.clear();
    this.#keysOfTopic.clear();
    const start = this.#firstAfter(cursor);
    const events = this.#entries.slice(start).map((entry) => entry.event);
    return { events, restart };
  }

  #append(event: CoreEvent): Entry {
    this.#cursor++;
    const entry = { cursor: this.#cursor, event };
    this.#entries.push(entry);
    if (this.#entries.length > this.#limit) {
      const gone = this.#entries.shift();
      if (gone !== undefined) this.#forgetEntry(gone);
    }
    return entry;
  }

  /**
   * Takes a waiting entry out of the queue: a later one carries what it held.
   */
  #remove(entry: Entry): void {
    const index = this.#firstAfter(entry.cursor - 1);
    if (this.#entries[index] === entry) this.#entries.splice(index, 1);
  }

  /**
   * Forgets an entry dropped for the limit, so nothing merges into it any more.
   */
  #forgetEntry(entry: Entry): void {
    this.#dropped = entry.cursor;
    for (const [key, waiting] of this.#waiting) {
      if (waiting === entry) this.#waiting.delete(key);
    }
  }

  /**
   * Lets every key waiting on `topic` go: what comes next on it is queued after them as it came.
   */
  #forgetTopic(topic: string): void {
    const keys = this.#keysOfTopic.get(topic);
    if (keys === undefined) return;
    for (const key of keys) {
      const entry = this.#waiting.get(key);
      if (entry !== undefined) this.#settle(entry);
      this.#waiting.delete(key);
    }
    this.#keysOfTopic.delete(topic);
  }

  /**
   * Gives a waiting entry the data it is sent with, now that nothing more merges into it.
   */
  #settle(entry: Entry): void {
    const data = this.#coalescing.settle(entry.event.data);
    if (data !== entry.event.data) entry.event = { ...entry.event, data };
  }

  /**
   * The index of the first entry whose cursor is past `cursor`, found by halving: cursors only
   * grow along the queue.
   */
  #firstAfter(cursor: number): number {
    let low = 0;
    let high = this.#entries.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if ((this.#entries[middle]?.cursor ?? Infinity) <= cursor) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}
