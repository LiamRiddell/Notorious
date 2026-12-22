/**
 * @module
 * The slide on screen (#235, ADR-0258), kept by the presentations plugin itself (ADR-0396) rather
 * than in the app's board store, as the timers plugin keeps its shown timer: the open board's
 * presentation sets it on every slide and clears it on leaving, and the presentation layer reads
 * it. The board store keeps only whether the board is presented, which the shared screens read to
 * hide their chrome.
 */
import { useSyncExternalStore } from "react";
import { useBoardStore } from "@notorious/app/plugin";
import type { PresentView } from "./presentation.ts";

/**
 * The slide on screen, with the views that draw it.
 */
export class SlideShownStore {
  #shown: PresentView | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The slide on screen now, or null when nothing is presented.
   */
  get shown(): PresentView | null {
    return this.#shown;
  }

  /**
   * Shows `shown`, or no slide with null, and tells the board store whether the board is
   * presented. The slide is set first, so the layer drawn as the chrome hides finds it.
   */
  set(shown: PresentView | null): void {
    if (shown !== this.#shown) {
      this.#shown = shown;
      for (const listener of [...this.#listeners]) listener();
    }
    useBoardStore.getState().setPresenting(shown !== null);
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
}

/**
 * The page's one slide on screen: one board is on screen at a time.
 */
export const SLIDE_SHOWN = new SlideShownStore();

/**
 * The slide on screen, drawn again whenever it changes.
 */
export function useSlideShown(): PresentView | null {
  return useSyncExternalStore(
    (listener) => SLIDE_SHOWN.subscribe(listener),
    () => SLIDE_SHOWN.shown,
    () => SLIDE_SHOWN.shown,
  );
}
