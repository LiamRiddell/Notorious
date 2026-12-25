/**
 * @module
 * The text edits a board's changes applied, by change number, kept so an undo recorded at one
 * change can be moved past the typing done since (textRebase.ts, #475). Only insertions and
 * deletions are kept; a change that edits no text adds nothing. The log holds at most
 * `MAX_TEXT_LOG_OPERATIONS` edits and drops its oldest changes past that, remembering the
 * newest change it dropped, so it can tell an undo it can no longer serve from one that has had
 * nothing to move past.
 *
 * Each change keeps its writer and, for an undo or a redo, the changes it undid or redid, so a
 * move can tell text put back from text typed new (ADR-0171). An entry is moved past the changes
 * since its base, and the log also hands over the changes from the first one the entry undoes
 * up to its base, and back to the first change any later undo put text back from, so the text
 * those put back has its place: a writer who typed "abc", then "Z" after the "a", and undid
 * both, gets "aZbc" from redoing both, not "Zabc".
 *
 * A change the board made of its own may change text in a way nobody told as edits: what a crash
 * left in the journal, taken in while the board is open (#4342). The log keeps the latest such
 * change of each block, so an undo of typing from before it is refused rather than put in the wrong
 * place.
 */
import type { BoardOperation } from "@notorious/protocol";
import {
  type AppliedChange,
  isTextOperation,
  MAX_TEXT_LOG_OPERATIONS,
  type TextWindow,
} from "./textRebase.ts";
import type { Undoes } from "./textSequence.ts";

/**
 * How many times a window reaches further back for the changes later undos put text back from.
 * Each reach takes in older changes that may name older ones still; past this the window stops,
 * and text put back from further back is read as typed new.
 */
const MAX_REACHES = 4;

/**
 * The earlier of `seq` and the first change `undoes` names, when it names a number.
 */
function earlierOf(seq: number, undoes: Undoes | null): number {
  return undoes !== null && Number.isFinite(undoes.from) ? Math.min(seq, undoes.from) : seq;
}

/**
 * The text edits of a board's recent changes.
 */
export class TextLog {
  readonly #changes: AppliedChange[] = [];
  readonly #limit: number;
  #size = 0;
  /**
   * The newest change dropped from the log: the log holds every text edit of the changes after
   * it, and none from before.
   */
  #complete = 0;
  /**
   * The latest change of each block's text that was not told as edits.
   */
  readonly #untold = new Map<string, number>();

  /**
   * A log of at most `limit` edits; tests pass a small one.
   */
  constructor(limit = MAX_TEXT_LOG_OPERATIONS) {
    this.#limit = limit;
  }

  /**
   * Keeps the text edits change `seq` by `writer` applied. Changes are added in order of their
   * number. An undo or a redo names the changes it undid or redid as `undoes`.
   */
  append(
    seq: number,
    operations: readonly BoardOperation[],
    writer = "",
    undoes: Undoes | null = null,
  ): void {
    const text = operations.filter(isTextOperation);
    if (text.length === 0) return;
    this.#changes.push({ seq, writer, operations: text, undoes });
    this.#size += text.length;
    // The oldest changes go first; one change larger than the whole log empties it.
    while (this.#size > this.#limit) {
      const oldest = this.#changes.shift();
      if (oldest === undefined) break;
      this.#size -= oldest.operations.length;
      this.#complete = oldest.seq;
    }
  }

  /**
   * Notes that change `seq` may have changed the text of `blocks`, with no edits to say how.
   */
  untold(seq: number, blocks: Iterable<string>): void {
    for (const block of blocks) this.#untold.set(block, seq);
  }

  /**
   * Whether every change of the text of `blocks` since change `base` was told as edits, so what was
   * written against `base` can be moved past them.
   */
  knows(blocks: Iterable<string>, base: number): boolean {
    for (const block of blocks) if ((this.#untold.get(block) ?? base) > base) return false;
    return true;
  }

  /**
   * What an entry whose edits undo changes `undoes.from` to `base` is moved past to stand at
   * change `upTo`: the changes after `base` up to and with `upTo`, and the changes before it
   * that it and those changes put text back from, as far as the log reaches. Null when the log
   * has dropped a change after `base`. With `reach` false, only the entry's own changes are read
   * before its base.
   */
  window(base: number, upTo: number, undoes: Undoes | null, reach = true): TextWindow | null {
    if (base < this.#complete) return null;
    const since = this.#slice(base + 1, upTo);
    let start = earlierOf(base + 1, undoes);
    for (let round = 0; reach && round < MAX_REACHES; round++) {
      let earliest = start;
      for (const change of this.#slice(start, upTo)) earliest = earlierOf(earliest, change.undoes);
      if (earliest >= start) break;
      start = earliest;
    }
    return { before: this.#slice(Math.max(start, this.#complete + 1), base), since, undoes };
  }

  /**
   * The changes numbered `from` to `to`, oldest first.
   */
  #slice(from: number, to: number): AppliedChange[] {
    // The first change numbered `from` or later, found by halves: numbers rise through the log.
    let low = 0;
    let high = this.#changes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((this.#changes[middle]?.seq ?? Infinity) < from) low = middle + 1;
      else high = middle;
    }
    const slice: AppliedChange[] = [];
    for (let index = low; index < this.#changes.length; index++) {
      const change = this.#changes[index];
      if (change === undefined || change.seq > to) break;
      slice.push(change);
    }
    return slice;
  }

  /**
   * How many text edits the log holds.
   */
  get size(): number {
    return this.#size;
  }
}
