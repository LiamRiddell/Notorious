/**
 * @module
 * The notes waiting for one Solve worker, in the order the worker takes them: the note someone
 * is typing in first, then the notes on the person's screen, then the rest (ADR-0160). Within a
 * priority the note that has waited longest goes first. A note waits at most once: a newer text
 * replaces the one waiting, whose answer is null, since a text overtaken before it was worked out
 * is never worth working out. A note keeps the higher of its two priorities when it is replaced
 * or raised.
 *
 * ```mermaid
 * flowchart LR
 *   TYPING["typing"] --> NEXT["next()"]
 *   VISIBLE["visible"] -->|"when no note is typed"| NEXT
 *   BACKGROUND["background"] -->|"when none is on screen"| NEXT
 *   NEXT --> WORKER["the worker"]
 * ```
 */
import type { NoteWorkedOut } from "./evaluate.ts";

/**
 * How soon a note is worked out, the soonest first: a note someone is typing in, a note on the
 * person's screen, and every other note (a board opening, the exchange rates changing).
 */
export const SOLVE_PRIORITIES = ["typing", "visible", "background"] as const;

/**
 * How soon a note is worked out.
 */
export type SolvePriority = (typeof SOLVE_PRIORITIES)[number];

/**
 * A note's text waiting for its worker, and how to answer whoever asked for it.
 */
export interface QueuedNote {
  readonly note: string;
  readonly text: string;
  /**
   * The pool's number for this request, to tell whether a newer one overtook it.
   */
  readonly ticket: number;
  settle(answer: NoteWorkedOut | null): void;
  fail(reason: unknown): void;
}

/**
 * The rank of a priority, 0 the soonest.
 */
function rankOf(priority: SolvePriority): number {
  return SOLVE_PRIORITIES.indexOf(priority);
}

/**
 * The notes waiting for one worker, by priority, each priority in the order they came.
 */
export class SolveQueue {
  /**
   * One list for each priority; a Map keeps the order its notes were added in.
   */
  readonly #lists: Map<string, QueuedNote>[] = SOLVE_PRIORITIES.map(() => new Map());
  /**
   * The rank of the list each waiting note is in.
   */
  readonly #ranks = new Map<string, number>();

  /**
   * The rank of the list a note waits in, or -1 when it is not waiting.
   */
  #rankOfNote(note: string): number {
    return this.#ranks.get(note) ?? -1;
  }

  /**
   * Puts a note at the end of the list of `rank`.
   */
  #put(queued: QueuedNote, rank: number): void {
    this.#lists[rank]?.set(queued.note, queued);
    this.#ranks.set(queued.note, rank);
  }

  /**
   * Adds `queued` at `priority`. A text of the same note already waiting is answered null and
   * replaced, and the note keeps the sooner of the two priorities.
   */
  add(queued: QueuedNote, priority: SolvePriority): void {
    const waiting = this.#rankOfNote(queued.note);
    let rank = rankOf(priority);
    if (waiting !== -1) {
      const list = this.#lists[waiting];
      list?.get(queued.note)?.settle(null);
      list?.delete(queued.note);
      rank = Math.min(rank, waiting);
    }
    this.#put(queued, rank);
  }

  /**
   * Moves a waiting note up to `priority`, never down. Answers whether it moved.
   */
  raise(note: string, priority: SolvePriority): boolean {
    const waiting = this.#rankOfNote(note);
    const rank = rankOf(priority);
    if (waiting === -1 || waiting <= rank) return false;
    const list = this.#lists[waiting];
    const queued = list?.get(note);
    if (queued === undefined) return false;
    list?.delete(note);
    this.#put(queued, rank);
    return true;
  }

  /**
   * Takes the note to work out next: the longest waiting of the soonest priority with one.
   */
  next(): QueuedNote | undefined {
    for (const list of this.#lists) {
      const first = list.entries().next();
      if (first.done === true) continue;
      const [note, queued] = first.value;
      list.delete(note);
      this.#ranks.delete(note);
      return queued;
    }
    return undefined;
  }

  /**
   * The priority `note` waits at, or undefined when it is not waiting.
   */
  priorityOf(note: string): SolvePriority | undefined {
    return SOLVE_PRIORITIES[this.#rankOfNote(note)];
  }

  /**
   * How many notes are waiting.
   */
  get size(): number {
    return this.#ranks.size;
  }

  /**
   * Takes every waiting note, soonest first, leaving the queue empty.
   */
  drain(): QueuedNote[] {
    const all = this.#lists.flatMap((list) => [...list.values()]);
    for (const list of this.#lists) list.clear();
    this.#ranks.clear();
    return all;
  }
}
