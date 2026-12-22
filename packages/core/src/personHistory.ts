/**
 * @module
 * The person's undo and redo over a board and the content its blocks point at, in the order they
 * were made (#1668, ADR-0404 A12, ADR-0477). A change to a pointed table's cells is a plan in the
 * dataset's own actor, so it has no step on the board's history, yet Ctrl+Z must take back the
 * last thing the person did whichever of the two it was. The board's history answers its depth
 * with every write; each content step is remembered here with the board's undo depth at the time
 * it was made (`at`), which says how many board steps lie below it. The next undo is the content
 * step on top when no board step has been made above it, and the board's own otherwise; a redo
 * mirrors it. A new change ends the redo, as the board's history ends its own.
 *
 * ```mermaid
 * flowchart TD
 *   UNDO["undo asked"] --> TOP{"a content step with at >= the board's undo depth?"}
 *   TOP -->|"yes"| CONTENT["step its documents back"]
 *   TOP -->|"no"| BOARD["the board's undo"]
 *   REDO["redo asked"] --> NEXT{"an undone step with at = the board's undo depth?"}
 *   NEXT -->|"yes"| AGAIN["make its documents again"]
 *   NEXT -->|"no"| BREDO["the board's redo"]
 * ```
 */
import { randomHex } from "@notorious/common";

/**
 * The most content steps one board remembers; the board's own history keeps 200 steps per writer.
 */
export const MAX_CONTENT_STEPS = 200;

/**
 * One document a content step wrote: the token it was written through and the id that names its
 * undo entry in the document's actor.
 */
export interface StepHalf {
  readonly document: string;
  readonly token: string;
  readonly tag: string;
}

/**
 * One change the person made to the content of a block, which may have written several documents.
 */
export interface ContentStep {
  /**
   * How many of the board's own steps lay below it when it was made.
   */
  readonly at: number;
  /**
   * The block whose content it changed, which an undo or redo selects.
   */
  readonly block: string;
  /**
   * The edit session it belongs to, so the keystrokes of one edit are one step, or null.
   */
  readonly session: string | null;
  readonly halves: readonly StepHalf[];
}

/**
 * How many steps can be undone and redone from here.
 */
export interface StepDepth {
  readonly undo: number;
  readonly redo: number;
  /**
   * What the next undo and redo would take (#1738), when the board's own history names it.
   */
  readonly undoLabel?: string;
  readonly redoLabel?: string;
}

/**
 * A board's content steps: those that can be undone and those undone that can be made again.
 */
export class PersonHistory {
  #done: ContentStep[] = [];
  #undone: ContentStep[] = [];

  /**
   * How many content steps can be undone and redone.
   */
  get depth(): StepDepth {
    return { undo: this.#done.length, redo: this.#undone.length };
  }

  /**
   * The id a plan on `document` of edit `session` made now is kept under: the id of the step on
   * top when it is of the same session at the same place on the board's history, which makes the
   * plan part of that step, or a new one.
   */
  tagFor(session: string | null, at: number, document: string): string {
    const top = this.#done.at(-1);
    if (session !== null && top?.session === session && top.at === at) {
      const half = top.halves.find((each) => each.document === document);
      if (half !== undefined) return half.tag;
    }
    return randomHex(16);
  }

  /**
   * Remembers `step`, which ends the redo. A step of the same session at the same place as the
   * one on top, which names the same tags, is that step: nothing is added.
   */
  record(step: ContentStep): void {
    this.#undone = [];
    const top = this.#done.at(-1);
    if (step.session !== null && top?.session === step.session && top.at === step.at) {
      const known = new Set(top.halves.map((half) => half.tag));
      const added = step.halves.filter((half) => !known.has(half.tag));
      this.#done[this.#done.length - 1] = { ...top, halves: [...top.halves, ...added] };
      return;
    }
    this.#done.push(step);
    if (this.#done.length > MAX_CONTENT_STEPS) this.#done.shift();
  }

  /**
   * Ends the redo: a change to the board, which the board's own history takes as new.
   */
  endRedo(): void {
    this.#undone = [];
  }

  /**
   * The step the next undo takes when it is a content step: the one on top, unless a board step
   * was made after it (the board's undo depth is above its place).
   */
  nextUndo(boardUndo: number): ContentStep | undefined {
    const top = this.#done.at(-1);
    return top !== undefined && top.at >= boardUndo ? top : undefined;
  }

  /**
   * The step the next redo makes again when it is a content step: the latest one undone, when the
   * board's steps below it are all back, or the board has none left to redo. A step the board has
   * left behind (it was undone below its place) can no longer be made again and is dropped.
   */
  nextRedo(boardUndo: number, boardRedo: number): ContentStep | undefined {
    for (let top = this.#undone.at(-1); top !== undefined; top = this.#undone.at(-1)) {
      if (top.at >= boardUndo) return top.at === boardUndo || boardRedo === 0 ? top : undefined;
      this.#undone.pop();
    }
    return undefined;
  }

  /**
   * `step`, the one on top of the undo list, was undone.
   */
  undone(step: ContentStep): void {
    if (this.#done.at(-1) !== step) return;
    this.#done.pop();
    this.#undone.push(step);
  }

  /**
   * `step`, the latest undone, was made again.
   */
  redone(step: ContentStep): void {
    if (this.#undone.at(-1) !== step) return;
    this.#undone.pop();
    this.#done.push(step);
  }

  /**
   * Drops a step that can no longer be stepped (its document was let go, or changed version).
   */
  drop(step: ContentStep): void {
    this.#done = this.#done.filter((each) => each !== step);
    this.#undone = this.#undone.filter((each) => each !== step);
  }
}
