/**
 * @module
 * One block's text as a sequence that keeps deleted characters in their places (#813, ADR-0171),
 * so an undo puts text back exactly where it was. Positions in a text edit say where something
 * goes in the text as it read then; once the text around has been deleted and typed again, a
 * position alone no longer says which side of the new text the old belongs on. Two writers who
 * deleted "hello" and " world" and undid both in turn, after a third typed "Hi ", got back
 * " worldhelloHi ". Here a deletion only marks its characters as gone, and an undo that puts
 * them back marks the same characters as there again, so they return between the same
 * neighbors whatever was typed since.
 *
 * The sequence is a list of pieces, each a stretch of characters alike in three ways: whether
 * they are in the text now, whether they are in the text the undo entry was written against
 * (its base), and which deletion took them out. Characters are never told apart one by one, so
 * a stretch of typing stays one piece. The text before the first change read is not known and
 * need not be: it is one piece longer than any text can be.
 *
 * Where several places fit, a new insertion goes straight after the character before it, ahead
 * of characters deleted there: the board's CRDT does the same, and an undo then sits behind
 * typing done at its place since, as the text it puts back sat there first.
 *
 * ```mermaid
 * flowchart LR
 *   BEFORE["Changes up to the entry's base"] -->|"read into"| SEQUENCE["Pieces: in the text now,<br/>in the base, deleted by"]
 *   SINCE["Changes since"] -->|"read into"| SEQUENCE
 *   SEQUENCE --> ENTRY["The entry's edits,<br/>at base positions"]
 *   ENTRY -->|"deleted text found:<br/>put back in place"| OUT["Edits at today's positions"]
 *   ENTRY -->|"not found:<br/>after the character before"| OUT
 * ```
 */
import { LimitExceededError } from "@notorious/validation/errors";

/**
 * A stretch of characters alike in where they stand.
 */
interface Piece {
  length: number;
  /**
   * In the text as it reads now.
   */
  alive: boolean;
  /**
   * In the text the entry's edits were written against.
   */
  atBase: boolean;
  /**
   * The deletion that took it out of the text, or `NO_RUN` while it is there.
   */
  run: number;
}

/**
 * A deletion read into the sequence: the change that made it and its writer.
 */
interface Run {
  readonly seq: number;
  readonly writer: string;
}

/**
 * The changes whose deleted text an insertion may put back: one writer's changes numbered
 * `from` to `to`.
 */
export interface Undoes {
  readonly from: number;
  readonly to: number;
  readonly writer: string;
}

/**
 * Which text a position counts: the text as it reads now, or the entry's base.
 */
type View = "alive" | "atBase";

/**
 * Marks a piece that is in the text.
 */
const NO_RUN = -1;

/**
 * The length of the piece standing for the text before the first change read: longer than any
 * text the board keeps, so every position falls inside it.
 */
const UNKNOWN_TEXT = 2 ** 40;

/**
 * Thrown when reading the sequence costs more than its budget; the caller refuses the move. A
 * LimitExceededError (`board.text-budget`), with the budget as its `limit`.
 */
export class SequenceBudgetError extends LimitExceededError {
  constructor(limit: number) {
    super({ code: "board.text-budget", message: "too much to move", context: { limit } });
    this.name = "SequenceBudgetError";
  }
}

/**
 * Counts the pieces visited across every block of one move, against one budget.
 */
export class Work {
  #spent = 0;
  readonly #budget: number;

  constructor(budget: number) {
    this.#budget = budget;
  }

  /**
   * Counts `steps` more, throwing once the budget is spent.
   */
  spend(steps: number): void {
    this.#spent += steps;
    if (this.#spent > this.#budget) throw new SequenceBudgetError(this.#budget);
  }
}

/**
 * True when a piece counts in a view.
 */
function counts(piece: Piece, view: View): boolean {
  return view === "alive" ? piece.alive : piece.atBase;
}

/**
 * One block's text with its deleted characters kept in place.
 */
export class TextSequence {
  readonly #pieces: Piece[] = [{ length: UNKNOWN_TEXT, alive: true, atBase: true, run: NO_RUN }];
  readonly #runs: Run[] = [];
  readonly #work: Work;
  /**
   * True while reading the changes up to the entry's base, whose edits change the base too.
   */
  #beforeBase = true;

  constructor(work: Work) {
    this.#work = work;
  }

  /**
   * Ends the changes up to the entry's base: later changes leave the base as it is.
   */
  reachedBase(): void {
    this.#beforeBase = false;
  }

  /**
   * Reads one insertion a change applied at `at` in the text as it read then. When the change
   * undid `undoes` and that writer's deletion of the same length sat exactly there, the deleted
   * characters are back in place; otherwise new ones go straight after the character before.
   */
  inserted(at: number, length: number, undoes: Undoes | null): void {
    if (length <= 0) return;
    const run = undoes === null ? null : this.#deletedAt(at, length, undoes, "alive");
    if (run !== null) {
      this.#revive(run.first, run.last, run.id);
      return;
    }
    this.#add(this.#after(at, "alive"), length, this.#beforeBase);
  }

  /**
   * Reads one deletion a change applied: `length` characters at `at` in the text as it read then
   * are marked gone, kept in place for an undo to put back.
   */
  deleted(at: number, length: number, seq: number, writer: string): void {
    if (length <= 0) return;
    const id = this.#runs.push({ seq, writer }) - 1;
    const first = this.#before(at, "alive");
    const end = this.#before(at + length, "alive");
    for (let index = first; index < end; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined || !piece.alive) continue;
      piece.alive = false;
      piece.run = id;
      if (this.#beforeBase) piece.atBase = false;
    }
    this.#work.spend(end - first);
  }

  /**
   * The entry's insertion of `text` at `at` in its base, as insertions at today's positions.
   * Text one of `undoes`'s deletions took out of that place goes back where it sat, split
   * around anything typed in between since; otherwise the text goes straight after the base's
   * character before it.
   */
  restore(at: number, text: string, undoes: Undoes | null): { at: number; text: string }[] {
    if (text.length === 0) return [];
    const run = undoes === null ? null : this.#deletedAt(at, text.length, undoes, "atBase");
    if (run === null) {
      const index = this.#after(at, "atBase");
      const position = this.#aliveBefore(index);
      this.#add(index, text.length, true);
      return [{ at: position, text }];
    }
    // The run's pieces, in order, each put back at the position the text before it leaves.
    const inserts: { at: number; text: string }[] = [];
    let offset = 0;
    let position = 0;
    for (let index = 0; index <= run.last; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined) break;
      if (index >= run.first && piece.run === run.id && !piece.alive) {
        const part = text.slice(offset, offset + piece.length);
        const last = inserts.at(-1);
        if (last !== undefined && last.at + last.text.length === position) {
          inserts[inserts.length - 1] = { at: last.at, text: last.text + part };
        } else inserts.push({ at: position, text: part });
        offset += piece.length;
        piece.alive = true;
        piece.atBase = true;
        piece.run = NO_RUN;
      }
      if (piece.alive) position += piece.length;
    }
    this.#work.spend(run.last + 1);
    return inserts;
  }

  /**
   * The entry's deletion of `length` characters at `at` in its base, as deletions at today's
   * positions: what others typed inside is kept, what they already deleted is passed over, and
   * the later stretches come first so each position still holds when it applies.
   */
  remove(at: number, length: number): { at: number; length: number }[] {
    if (length <= 0) return [];
    const first = this.#before(at, "atBase");
    const end = this.#before(at + length, "atBase");
    const stretches: { at: number; length: number }[] = [];
    let position = this.#aliveBefore(first);
    for (let index = first; index < end; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined) break;
      if (!piece.atBase) {
        if (piece.alive) position += piece.length;
        continue;
      }
      piece.atBase = false;
      if (!piece.alive) continue;
      piece.alive = false;
      const last = stretches.at(-1);
      if (last !== undefined && last.at + last.length === position) last.length += piece.length;
      else stretches.push({ at: position, length: piece.length });
      position += piece.length;
    }
    this.#work.spend(end - first);
    return stretches.reverse();
  }

  /**
   * A run of the base, `from` to `to`, at today's positions: text typed at either edge since is
   * outside it, text typed inside widens it, and deleted text narrows it.
   */
  span(from: number, to: number): { from: number; to: number } {
    const start = this.#aliveBefore(this.#before(from, "atBase"));
    const end = to <= 0 ? 0 : this.#aliveBefore(this.#after(to, "atBase"));
    return { from: start, to: Math.max(start, end) };
  }

  /**
   * The deletion, made by one of `undoes`'s changes, whose characters still deleted between the
   * view's characters `at - 1` and `at` number exactly `length`: its id and the indexes of its
   * first and last pieces there. Null when there is none.
   */
  #deletedAt(
    at: number,
    length: number,
    undoes: Undoes,
    view: View,
  ): { id: number; first: number; last: number } | null {
    const gapStart = this.#after(at, view);
    // The pieces between the two characters, and how much of each run lies there.
    const found = new Map<number, { first: number; last: number; length: number }>();
    let index = gapStart;
    for (; index < this.#pieces.length; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined || counts(piece, view)) break;
      if (piece.alive || piece.run === NO_RUN) continue;
      const seen = found.get(piece.run);
      if (seen === undefined) {
        found.set(piece.run, { first: index, last: index, length: piece.length });
      } else {found.set(piece.run, {
          first: seen.first,
          last: index,
          length: seen.length + piece.length,
        });}
    }
    this.#work.spend(index - gapStart + 1);
    // An undo plays its changes backwards, the latest deletion first, so of two that fit, the
    // later one is the one put back.
    let chosen: { id: number; first: number; last: number } | null = null;
    for (const [id, place] of found) {
      const run = this.#runs[id];
      // Text put back since may sit between a deletion's characters, so an undo puts it back in
      // stretches: the part of the deletion between the two characters is what fits.
      if (run === undefined || place.length !== length) continue;
      if (run.writer !== undoes.writer || !(run.seq >= undoes.from && run.seq <= undoes.to)) {
        continue;
      }
      if (chosen === null || id > chosen.id) chosen = { id, ...place };
    }
    return chosen;
  }

  /**
   * Puts `length` new characters in the text at `index`, into the piece before when it is alike,
   * so a stretch of typing stays one piece.
   */
  #add(index: number, length: number, atBase: boolean): void {
    const previous = this.#pieces[index - 1];
    if (
      previous !== undefined && previous.alive && previous.atBase === atBase &&
      previous.run === NO_RUN
    ) {
      previous.length += length;
      return;
    }
    this.#pieces.splice(index, 0, { length, alive: true, atBase, run: NO_RUN });
  }

  /**
   * Marks a run's pieces from `first` to `last` as in the text again.
   */
  #revive(first: number, last: number, id: number): void {
    for (let index = first; index <= last; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined || piece.run !== id) continue;
      piece.alive = true;
      piece.run = NO_RUN;
      if (this.#beforeBase) piece.atBase = true;
    }
  }

  /**
   * The index of the piece that starts with the view's character `position`, splitting the
   * piece it falls inside.
   */
  #before(position: number, view: View): number {
    let seen = 0;
    for (let index = 0; index < this.#pieces.length; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined) break;
      if (!counts(piece, view)) continue;
      if (seen + piece.length > position) {
        this.#work.spend(index + 1);
        return this.#split(index, position - seen);
      }
      seen += piece.length;
    }
    this.#work.spend(this.#pieces.length);
    return this.#pieces.length;
  }

  /**
   * The index just after the view's character `position - 1`, splitting the piece it falls
   * inside; 0 for the start of the text.
   */
  #after(position: number, view: View): number {
    if (position <= 0) return 0;
    let seen = 0;
    for (let index = 0; index < this.#pieces.length; index++) {
      const piece = this.#pieces[index];
      if (piece === undefined) break;
      if (!counts(piece, view)) continue;
      if (seen + piece.length >= position) {
        this.#work.spend(index + 1);
        // At the piece's end the place is after it; inside, it is the part the split starts.
        if (seen + piece.length === position) return index + 1;
        return this.#split(index, position - seen);
      }
      seen += piece.length;
    }
    this.#work.spend(this.#pieces.length);
    return this.#pieces.length;
  }

  /**
   * Splits the piece at `index` after `offset` characters, answering the index of the part that
   * starts there: the piece itself when `offset` is 0 or its whole length.
   */
  #split(index: number, offset: number): number {
    const piece = this.#pieces[index];
    if (piece === undefined || offset <= 0 || offset >= piece.length) return index;
    this.#pieces.splice(index + 1, 0, { ...piece, length: piece.length - offset });
    piece.length = offset;
    return index + 1;
  }

  /**
   * How many characters of the text now come before the piece at `index`.
   */
  #aliveBefore(index: number): number {
    let count = 0;
    for (let at = 0; at < index; at++) {
      const piece = this.#pieces[at];
      if (piece?.alive === true) count += piece.length;
    }
    this.#work.spend(index);
    return count;
  }
}
