/**
 * @module
 * The rectangle a block takes on the board as it is drawn, which culling, hit testing, the
 * outline, connector ends and the minimap all read. A collapsed card (ADR-0002, ADR-0159) is only
 * its summary strip, at the card's own width; its stored size is never changed, so expanding it
 * gives back exactly the card it was. Once the card layer has drawn a card, the size it drew wins:
 * a kind whose stored height is a minimum (a note, ADR-0087) takes the larger of the two while it
 * is expanded, any other kind the drawn height.
 */
import type { Rect } from "./camera.ts";

/**
 * The height of a folded block's summary strip: the kit's `control-lg`, 40 board units, 4 above and
 * below one 32 row (design specification §3.7, ADR-0456). The block header above the block holds
 * the chevron and the title, so the strip holds only the summary, and the GPU's drawing and the
 * card layer's agree.
 */
export const FOLDED_STRIP_HEIGHT = 40;

/**
 * What the rectangle is worked out from: the block's stored place, size and fold.
 */
export interface RenderedBlock {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly collapsed: boolean;
}

/**
 * What the card layer measured for a block, when it has drawn it, and whether its kind's stored
 * height is a minimum it grows past with its content.
 */
export interface DrawnSize {
  readonly height?: number | undefined;
  readonly width?: number | undefined;
  readonly growsWithContent: boolean;
}

/**
 * A measured side that can be used: a finite length above zero, otherwise none.
 */
function measuredSide(side: number | undefined): number | undefined {
  return side !== undefined && Number.isFinite(side) && side > 0 ? side : undefined;
}

/**
 * The height a collapsed card is drawn at before the card layer has measured it: its strip,
 * never taller than the card itself, so collapsing a card smaller than a header never grows it.
 */
export function collapsedHeight(h: number): number {
  return Number.isFinite(h) && h > 0 ? Math.min(FOLDED_STRIP_HEIGHT, h) : FOLDED_STRIP_HEIGHT;
}

/**
 * The block's rectangle as drawn. A collapsed card is its header, as measured or as
 * `collapsedHeight` gives it; an expanded card that grows with its content is at least its stored
 * height; any other card is as tall as it was drawn, or its stored height before it is drawn.
 */
export function renderedRect(block: RenderedBlock, drawn: DrawnSize): Rect {
  const height = measuredSide(drawn.height);
  let h: number;
  if (block.collapsed) h = height ?? collapsedHeight(block.h);
  else if (drawn.growsWithContent) h = Math.max(block.h, height ?? 0);
  else h = height ?? block.h;
  return { x: block.x, y: block.y, w: measuredSide(drawn.width) ?? block.w, h };
}

/**
 * The stored height a collapsed card keeps when it is resized. The gestures resize what is drawn,
 * and a collapsed card is drawn as its header (`drawnHeader` high), so the height they ask for
 * (`resizedHeader`) is the header's, never the card's: the stored height is kept, scaled only by
 * as much as the header was (a group scaled together), and at least 1, so expanding the card gives
 * back the card it was (#1377). A height that is not a usable size, or one that would scale the
 * card past any number, keeps the stored one.
 */
export function collapsedResizeHeight(
  stored: number,
  drawnHeader: number,
  resizedHeader: number,
): number {
  if (!Number.isFinite(stored) || stored <= 0) return stored;
  const height = Math.round(stored * (resizedHeader / drawnHeader));
  if (!Number.isFinite(height) || !(resizedHeader > 0)) return stored;
  return Math.max(1, height);
}
