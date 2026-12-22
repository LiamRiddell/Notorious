/**
 * @module
 * Zooming to a card (fiveStars parity/linkCard.md): what a double click on a link card or a board
 * link, or Enter with it selected alone, runs, as the reference whiteboard zooms the camera to fit
 * the card. The card is selected by the press before it, so the view fits the selection: one
 * registered command, and so one MCP tool, with nothing the card itself moves. Opening the page or
 * the board stays on the card's own open control, its toolbar and its menu.
 */
import type { CommandCallOf } from "./contract.ts";

/**
 * The call that zooms the view to fit the selected card, `app.view.fit_selection`.
 */
export const ZOOM_TO_CARD: CommandCallOf = Object.freeze({
  command: "app.view.fit_selection",
  input: Object.freeze({}),
});

/**
 * What a double click on a card that zooms to itself runs: the zoom, whichever card it is.
 */
export function zoomToCard(): CommandCallOf {
  return ZOOM_TO_CARD;
}
