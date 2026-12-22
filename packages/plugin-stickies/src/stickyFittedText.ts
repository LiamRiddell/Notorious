/**
 * @module
 * A sticky's text fitted inside it on the page (#106), from the same `stickyFit` the canvas draws
 * with below 35%, so the kit's card, its editor and Pixi show one size. The kit Sticky grows with
 * its text and sets its own type; until the kit takes a fixed height and a font size, the card
 * holds its height and its text's size here: the sticky's stored height, and the text's size,
 * line height and clip on a box of its own inside the kit's text part. Moved from the app's
 * shared `fittedText.ts` with the stickies plugin (#1544); the page's typefaces are still the
 * app's (`pageFonts`).
 */
import type { CSSProperties } from "react";
import { INK_MUTED_SHARE } from "@notorious/common";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { fade, pageFonts, PARAGRAPH_LOOK, side } from "@notorious/app/plugin";
import {
  STICKY_AUTHOR_SIZE,
  STICKY_INSET,
  STICKY_LEADING,
  STICKY_PADDING,
  stickyAuthorRoom,
  type StickyFit,
  stickyFit,
  stickyTagRoom,
} from "./stickyDrawing.ts";
import { stickyPaperGround } from "./stickyTone.ts";

/**
 * A sticky's text fitted inside it with the page's typefaces: what its card, its editor and its
 * readable size all draw from.
 */
export function fittedSticky(
  block: Pick<SceneBlock, "w" | "h" | "title" | "text" | "style" | "chips">,
): StickyFit {
  return stickyFit(block, pageFonts());
}

/**
 * The CSS of a sticky's root on the page: its stored width and height, whatever the kit's
 * Sticky would grow to or clamp to, and nothing spilling past its edge. A sticky showing tags
 * keeps their row below its padding (ADR-0123), so its text is placed in the room left, as the
 * canvas places it.
 */
export function stickyBoxStyle(block: { readonly w: number; readonly h: number }): CSSProperties {
  const w = side(block.w);
  const h = side(block.h);
  return {
    width: w,
    height: h,
    minHeight: h,
    maxHeight: h,
    aspectRatio: "auto",
    overflow: "hidden",
  };
}

/**
 * The CSS a sticky's root adds while it shows its author (#206, ADR-0185) or its tags (#231,
 * ADR-0123): the room the author line and the row of chips take under the text, as bottom padding, so the text is centered in the room above it as
 * the canvas places it, and a positioned root for the line itself. Nothing while it shows none.
 */
export function stickyAuthorBoxStyle(block: Pick<SceneBlock, "style" | "chips">): CSSProperties {
  const room = stickyAuthorRoom(block.style) + stickyTagRoom(block);
  if (room === 0) return {};
  return { position: "relative", paddingBottom: STICKY_PADDING + room };
}

/**
 * How far a sticky's row of tags sits above its padding: the room of its author line while it
 * shows one (#206), so the chips are above the name (ADR-0123).
 */
export function stickyTagLift(block: Pick<SceneBlock, "style">): number {
  return stickyAuthorRoom(block.style);
}

/**
 * The height a sticky's text has to itself: its stored height less the room of its author line and
 * of its row of tags.
 */
export function stickyTextHeight(block: Pick<SceneBlock, "h" | "style" | "chips">): number {
  return side(block.h) - stickyAuthorRoom(block.style) - stickyTagRoom(block);
}

/**
 * The CSS of a sticky's author line, bottom left inside the padding: 13 px regular type in the
 * text's ink muted toward the paper (a solid color, no opacity), on one line that ends in an ellipsis, its text isolated from the direction
 * of the text round it so a name carrying direction overrides cannot reorder what is near it.
 */
export function stickyAuthorLineStyle(block: Pick<SceneBlock, "w" | "style">): CSSProperties {
  return {
    position: "absolute",
    left: STICKY_INSET,
    bottom: STICKY_INSET,
    maxWidth: Math.max(0, side(block.w) - STICKY_INSET * 2),
    fontSize: `${STICKY_AUTHOR_SIZE}px`,
    lineHeight: STICKY_LEADING,
    fontWeight: 400,
    color: `color-mix(in srgb, currentColor ${INK_MUTED_SHARE * 100}%, ${
      stickyPaperGround(block.style)
    })`,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    unicodeBidi: "isolate",
    pointerEvents: "none",
  };
}

/**
 * The scroll bar an editor's text box shows (#1814): none while the text fits, so the box keeps
 * the width the fit wrapped it at, and a thin one for text clipped at the smallest size, which
 * has more to scroll than the sticky holds.
 */
export function stickyScrollbar(fit: Pick<StickyFit, "fits">): "none" | "thin" {
  return fit.fits ? "none" : "thin";
}

/**
 * The CSS of the box holding a sticky's text: the fitted size and the sticky's line height, no
 * taller than the room inside the padding, and, for text that does not fit, a fade over its last
 * line. `scrolls` lets an editor's text scroll in the box rather than be clipped, so all of it
 * stays reachable. No native scroll bar ever shows inside a sticky (#1814): while the text fits,
 * the editor's bar is hidden, so a line the page lays out a few pixels taller than the fit never
 * brings up a bar that narrows the box and rewraps the text; only text clipped at the smallest
 * size scrolls with a thin bar.
 */
export function stickyTextStyle(
  fit: StickyFit,
  h: number,
  scrolls = false,
): CSSProperties {
  const room = Math.max(0, side(h) - STICKY_INSET * 2);
  const css: CSSProperties = {
    ...PARAGRAPH_LOOK,
    fontSize: `${fit.fontSize}px`,
    lineHeight: STICKY_LEADING,
    maxHeight: room,
    minHeight: 0,
    overflow: scrolls ? "auto" : "hidden",
    overflowWrap: "anywhere",
  };
  if (scrolls) css.scrollbarWidth = stickyScrollbar(fit);
  if (!fit.fits && !scrolls) {
    css.maskImage = fade(fit.lineHeight);
    css.WebkitMaskImage = fade(fit.lineHeight);
  }
  return css;
}
