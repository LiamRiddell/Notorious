/**
 * @module
 * The notes of one open board as Solve has them worked out, kept by the board's view (boardView.ts):
 * the text each note was last sent with, so only a changed text is worked out again; its results,
 * with the text they are of; and the ones still waiting for an answer. The view says which notes to
 * work out and how soon, and is told each answer as it comes; an export and an agent's read are lent
 * the results of a text already worked out here (noteWork.ts).
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["BoardView: a note's text changed"] --> WORK["work: only a new text"]
 *   WORK --> SOLVE["Solve"]
 *   SOLVE -->|"results, with their text"| KEPT["Kept by note"]
 *   KEPT --> PAGE["The page is told"]
 *   KEPT -->|"the very text asked for"| LENT["workedOut: an export, an agent's read"]
 * ```
 */
import type { NoteText } from "@notorious/model";
import { ProtocolError } from "@notorious/protocol";
import type { NoteWorkedOut, SolvePriority } from "@notorious/solve-engine";
import { isExpected } from "@notorious/validation/errors";
import type { NoteResults } from "./boardEvents.ts";
import type { Solve } from "./boardView.ts";
import { logFailure } from "./failureLog.ts";

/**
 * One board's notes as Solve has them worked out.
 */
export class WorkedNotes {
  readonly #solve: Solve;
  readonly #told: (results: NoteResults) => void;
  /**
   * Each note's text as last sent, so only a changed text is worked out again.
   */
  readonly #sent = new Map<string, string>();
  /**
   * Each note's results and the text they are of, which is older than the one sent while that
   * waits, and stays older when Solve could not work the newer one out.
   */
  readonly #results = new Map<string, { readonly text: string; readonly worked: NoteWorkedOut }>();
  /**
   * The notes sent and not yet answered, which a new view can move up, each with what settles once
   * it is.
   */
  readonly #waiting = new Map<string, Promise<void>>();

  /**
   * Notes worked out by `solve`, each answer handed to `told`.
   */
  constructor(solve: Solve, told: (results: NoteResults) => void) {
    this.#solve = solve;
    this.#told = told;
  }

  /**
   * Works a note out as soon as `priority` says, when its text is not the one last sent.
   */
  work({ id, text }: NoteText, priority: SolvePriority): void {
    if (this.#sent.get(id) === text) return;
    this.#sent.set(id, text);
    const working = this.#solve.work(id, text, priority).then((worked) => {
      if (worked === null) return;
      this.#waiting.delete(id);
      this.#results.set(id, { text, worked });
      this.#told({ block: id, ...worked });
    }, (error) => {
      // A note Solve cannot work out shows no results; the board itself is unaffected. A Solve
      // worker that stopped is its pool's to log, and anything else is logged here.
      this.#waiting.delete(id);
      if (!isExpected(error, [ProtocolError])) logFailure(error);
    });
    this.#waiting.set(id, working);
  }

  /**
   * The results of `notes`, by note, waiting for the ones being worked out now. A note whose text
   * here is not the one given, or that Solve has no answer for, is left out: whoever asks works that
   * one out itself.
   */
  async workedOut(notes: readonly NoteText[]): Promise<Map<string, NoteWorkedOut>> {
    const found = new Map<string, NoteWorkedOut>();
    for (const { id, text } of notes) {
      if (this.#sent.get(id) !== text) continue;
      await this.#waiting.get(id);
      const result = this.#results.get(id);
      if (result?.text === text) found.set(id, result.worked);
    }
    return found;
  }

  /**
   * Whether note `id` still waits for its answer.
   */
  waits(id: string): boolean {
    return this.#waiting.has(id);
  }

  /**
   * The notes that still wait for their answers.
   */
  get waiting(): Iterable<string> {
    return this.#waiting.keys();
  }

  /**
   * Every note's results so far.
   */
  get results(): NoteResults[] {
    return [...this.#results].map(([block, { worked }]) => ({ block, ...worked }));
  }

  /**
   * Forgets a note the board no longer has.
   */
  forget(id: string): void {
    this.#sent.delete(id);
    this.#results.delete(id);
    this.#waiting.delete(id);
  }

  /**
   * Forgets which texts were sent, so each note is worked out again when it is next asked for; the
   * results stay until the new ones come.
   */
  sendAgain(): void {
    this.#sent.clear();
  }

  /**
   * Forgets everything, telling of each note that it has no results now.
   */
  clear(): void {
    for (const block of this.#results.keys()) this.#told({ block, lines: [] });
    this.#results.clear();
    this.#sent.clear();
    this.#waiting.clear();
  }
}
