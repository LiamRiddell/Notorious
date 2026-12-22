/**
 * @module
 * The kit's Sticky as paper (ADR-0442), measured from the reference whiteboard on 19 November 2026:
 * square corners (`radius-sticky`), no edge, one soft lift below it (`shadow-sticky`), a light wash
 * over its lower half (`sticky-wash`) and `sticky-padding` round its text, in every state.
 * Hovering, selecting or editing a sticky changes none of it, as the reference whiteboard's paper
 * keeps its shadow selected and the board draws the selection line outside the paper (ADR-0418), so
 * the lift never meets the line. Each selector names the item class too, one step more specific
 * than the kit's item rules and the board's flat card rule (`BOARD_ITEM_EDGE`), so the paper wins
 * wherever the sheet sits (ADR-0410).
 */
import { STICKY_PALETTE_NAMES } from "./boardPalette.ts";
import { stickyPaperEdgeToken, stickyPaperToken } from "./stickyPaper.ts";

/**
 * The sticky flyout's swatches, each edged in its own paper's edge token (ADR-0461): the kit sets
 * each swatch cell's `data-color` to the token's name, so one rule a color draws its 1 px edge, in
 * the reference whiteboard's measured hue in light and a derived one in dark.
 */
export const STICKY_SWATCH_EDGE_CSS: string = STICKY_PALETTE_NAMES.map((name) =>
  `:root .nui-tool-flyout__swatch-cell[data-color="${
    stickyPaperToken(name)
  }"] .nui-tool-flyout__swatch { box-shadow: inset 0 0 0 1px var(--${
    stickyPaperEdgeToken(name)
  }); }`
).join("\n");

/**
 * The states a sticky's paper holds through: at rest, hovered, selected and being edited.
 */
const STATES = [
  "",
  ":hover",
  '[data-selected="true"]',
  '[data-editing="true"]',
] as const;

/**
 * The sticky's paper as CSS: the corners, the clear edge, the lift and the wash; under forced
 * colors, where the paper is the page's Canvas and casts no lift, a 1px CanvasText edge, as the
 * canvas draws it there, so a sticky's edge still shows (#2176).
 */
export const STICKY_PAPER_CSS: string = `${
  STATES.map((state) => `:root .nui-sticky.nui-item${state}`).join(", ")
} { --nui-item-radius: var(--radius-sticky); border-width: 0; padding: var(--sticky-padding); box-shadow: var(--shadow-sticky); background-image: linear-gradient(to bottom, transparent 50%, var(--sticky-wash)); }
@media (forced-colors: active) {
  ${
  STATES.map((state) => `:root .nui-sticky.nui-item${state}`).join(", ")
} { border: 1px solid CanvasText; }
}`;
