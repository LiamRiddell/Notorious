/**
 * @module
 * Using a board's view once it has opened: the core keeps each view as the promise of its opening,
 * and these wait for it to settle without losing its failure, which the caller that asked for the
 * view hears from the same promise.
 */
import type { BoardView } from "./boardView.ts";

/**
 * Runs `use` with the view `opening` opens. An opening that fails leaves nothing to use, and its
 * failure is not lost here: `#view` hands the same promise to the caller that asked for the
 * view, which hears it.
 */
export function whenOpened(opening: Promise<BoardView>, use: (view: BoardView) => void): void {
  void openedView(opening).then((view) => {
    if (view !== null) use(view);
  });
}

/**
 * The view `opening` opens, or null when it fails to open. The failure is heard by the caller
 * of `#view`, which gets the same promise; this only waits for it to settle.
 */
export async function openedView(opening: Promise<BoardView>): Promise<BoardView | null> {
  const [opened] = await Promise.allSettled([opening]);
  return opened.status === "fulfilled" ? opened.value : null;
}
