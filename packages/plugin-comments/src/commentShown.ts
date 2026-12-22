/**
 * @module
 * The comments of the board on screen (#208), kept by the comments plugin itself (ADR-0364): the
 * open board's part sets itself here as it is made, and the pins, the panel and the Comments
 * button read the board's comments from it. Only the part that set it can clear it, so a board
 * closing after the next one opened never takes the next board's comments away.
 */
import { useSyncExternalStore } from "react";
import type { BoardComments } from "./boardComments.ts";

/**
 * What the views read of the open board's part: its comments, made when first asked for.
 */
export interface ShownCommentsSource {
  readonly comments: BoardComments;
}

/**
 * The open board's comments and who set them, with the views that draw them.
 */
export class ShownCommentsStore {
  #shown: ShownCommentsSource | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The open board's part, or null while no board is open.
   */
  get shown(): ShownCommentsSource | null {
    return this.#shown;
  }

  /**
   * Shows the comments of the board part `by`.
   */
  set(by: ShownCommentsSource): void {
    if (by === this.#shown) return;
    this.#shown = by;
    this.#tell();
  }

  /**
   * Shows no comments, when `by` is the part that set the ones shown.
   */
  clear(by: ShownCommentsSource): void {
    if (this.#shown !== by) return;
    this.#shown = null;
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
 * The page's one shown board's comments: one board is on screen at a time.
 */
export const SHOWN_COMMENTS: ShownCommentsStore = new ShownCommentsStore();

/**
 * The open board's part, drawn again as another board opens or the open one closes.
 */
export function useShownComments(
  store: ShownCommentsStore = SHOWN_COMMENTS,
): ShownCommentsSource | null {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown,
    () => store.shown,
  );
}
