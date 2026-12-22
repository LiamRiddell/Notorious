/**
 * @module
 * The tag highlight the board on screen shows (#987, ADR-0236), kept by the tags plugin itself
 * (ADR-0364) rather than in the app's board store: the open board's part sets the board's tags
 * and the tags its highlight picks whenever either changes, and the pill and the main menu's
 * Highlight tags read them. Only the part that set them can clear them, so a board closing after
 * the next one opened never takes the next board's highlight away.
 */
import { useSyncExternalStore } from "react";
import type { Tag } from "@notorious/protocol";

/**
 * What the board on screen shows of its tags: all of them, in name order, and the picked ones.
 */
export interface ShownHighlight {
  readonly tags: readonly Tag[];
  readonly picked: readonly Tag[];
}

/**
 * Nothing shown: no board, or a board with no tags.
 */
export const NO_HIGHLIGHT: ShownHighlight = Object.freeze({
  tags: Object.freeze([]),
  picked: Object.freeze([]),
});

/**
 * The shown highlight and who set it, with the views that draw it.
 */
export class ShownHighlightStore {
  #shown: ShownHighlight = NO_HIGHLIGHT;
  #setBy: object | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * What is shown now.
   */
  get shown(): ShownHighlight {
    return this.#shown;
  }

  /**
   * Shows `shown` for the board part `by`; the same tags and pick as now change nothing.
   */
  set(by: object, shown: ShownHighlight): void {
    this.#setBy = by;
    if (shown.tags === this.#shown.tags && shown.picked === this.#shown.picked) return;
    this.#shown = shown;
    this.#tell();
  }

  /**
   * Shows nothing, when `by` is the part that set what is shown.
   */
  clear(by: object): void {
    if (this.#setBy !== by) return;
    this.#setBy = null;
    if (this.#shown === NO_HIGHLIGHT) return;
    this.#shown = NO_HIGHLIGHT;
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
 * The page's one shown highlight: one board is on screen at a time.
 */
export const SHOWN_HIGHLIGHT: ShownHighlightStore = new ShownHighlightStore();

/**
 * The tags a highlight picks now, drawn again as they change.
 */
export function useHighlighted(store: ShownHighlightStore = SHOWN_HIGHLIGHT): readonly Tag[] {
  return useSyncExternalStore(
    (listener) => store.subscribe(listener),
    () => store.shown.picked,
    () => store.shown.picked,
  );
}
