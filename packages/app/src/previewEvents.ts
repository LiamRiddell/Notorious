/**
 * @module
 * Tells Home's cards that a board has a new preview picture (#160, ADR-0280). The core paints the
 * previews of boards nobody opens in the background and says so with a `vault.preview` event; the
 * page's event handler calls `previewChanged`, and the cards that show the board read it again.
 */

/**
 * Listens for the board ids whose preview changed.
 */
export type PreviewChangeListener = (board: string) => void;

const listeners = new Set<PreviewChangeListener>();

/**
 * A board has a new preview picture.
 */
export function previewChanged(board: string): void {
  for (const listener of [...listeners]) {
    try {
      listener(board);
    } catch (error) {
      // One card failing to refresh never stops the others; the failure goes to the watchdog.
      reportError(error);
    }
  }
}

/**
 * Calls `listener` for each board whose preview changes from now on. Answers the function that
 * stops listening.
 */
export function onPreviewChanged(listener: PreviewChangeListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
