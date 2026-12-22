/**
 * @module
 * The dot vote the board on screen shows (#1010, ADR-0243), kept by the voting plugin itself
 * (ADR-0364) rather than in the app's board store: the open board's part sets it whenever the
 * vote or a badge changes, and the bar and the badges read it. Only the part that set it can clear
 * it, so a board closing after the next one opened never takes the next board's vote away.
 */
import { useSyncExternalStore } from "react";
import type { VoteView } from "./boardVotes.ts";

/**
 * What shows while no board has said: no vote and no badge.
 */
export const NO_VOTE: VoteView = Object.freeze({ vote: null, badges: Object.freeze([]) });

/**
 * The shown vote and who set it, with the views that draw it.
 */
export class ShownVoteStore {
  #shown: VoteView = NO_VOTE;
  #setBy: object | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The vote and badges shown now.
   */
  get shown(): VoteView {
    return this.#shown;
  }

  /**
   * Shows `shown` for the board part `by`.
   */
  set(by: object, shown: VoteView): void {
    this.#setBy = by;
    if (shown === this.#shown) return;
    this.#shown = shown;
    this.#tell();
  }

  /**
   * Shows no vote, when `by` is the part that set the one shown.
   */
  clear(by: object): void {
    if (this.#setBy !== by) return;
    this.#setBy = null;
    if (this.#shown === NO_VOTE) return;
    this.#shown = NO_VOTE;
    this.#tell();
  }

  /**
   * Calls `listener` after each change; answers how to stop.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #tell(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * The page's one shown vote: one board is on screen at a time.
 */
export const SHOWN_VOTE: ShownVoteStore = new ShownVoteStore();

/**
 * The vote and badges shown now, drawn again as they change.
 */
export function useShownVote(store: ShownVoteStore = SHOWN_VOTE): VoteView {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown,
    () => store.shown,
  );
}
