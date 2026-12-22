/**
 * @module
 * Where a card's element goes on the board and how it looks while its block enters (rule P4 of
 * ADR-0417): the CSS transform to its place, turned about its block's middle, and scaled about
 * that middle while it enters, and the opacity that fades it in. A transform and an opacity move
 * and fade a card without laying the page out again, which keeps a drag and an enter smooth.
 */
import type { CSSProperties } from "react";
import { turns } from "@notorious/model/blocks";
import type { DrawnCard } from "@notorious/canvas";
import { viewOf } from "./blocks/registry.ts";

/**
 * The largest scale a card is drawn at while it is picked up: a little over `scale-pickup`, so a
 * hostile number is never written.
 */
const MOST_SCALE = 1.2;

/**
 * Where a card's element goes: a CSS transform to its place on the board, `offsetTop` board
 * units above the block (a frame's card starts at its name band, 24 above the region the block
 * is). The offset is the kind's, looked up when not given. A card whose block enters is scaled
 * about its middle from `ENTER_FROM` to whole, and one picked up a little larger than whole.
 */
export function cardPlacement(
  card: DrawnCard,
  offsetTop: number = viewOf(card.block.kind)?.card.offsetTop ?? 0,
): string {
  const { rect } = card;
  const place = `translate(${rect.x}px, ${rect.y + offsetTop}px)`;
  const middle = { x: rect.w / 2, y: offsetTop + rect.h / 2 };
  const about = `translate(${middle.x}px, ${middle.y}px)`;
  const back = `translate(${-middle.x}px, ${-middle.y}px)`;
  // A turned card turns about its block's middle (ADR-0104); the element's origin is its top left.
  const degrees = card.block.rotation;
  const turned = turns(degrees) ? `${place} ${about} rotate(${degrees}deg) ${back}` : place;
  const scale = card.enter?.scale;
  // A block entering is smaller than it will be and one picked up is a little larger (#1820, at
  // most `MOST_SCALE`); 1 is neither, and anything past those is no scale at all.
  return scale === undefined || scale === 1 || !(scale > 0) || !(scale <= MOST_SCALE)
    ? turned
    : `${turned} ${about} scale(${scale}) ${back}`;
}

/**
 * The opacity a card's element is drawn at while its block enters, or the empty string once it is
 * whole, so the element's own style (a dimmed card's) applies.
 */
export function cardOpacity(card: DrawnCard): string {
  const alpha = card.enter?.alpha;
  return alpha === undefined || !Number.isFinite(alpha)
    ? ""
    : String(Math.min(1, Math.max(0, alpha)));
}

/**
 * The attributes a card's element carries beyond its style: `data-editing` while it is edited, and
 * `aria-hidden` while its block leaves the board (a removed block fading out, #3031), as the
 * screen reader mirror already no longer holds it.
 */
export function cardFlags(
  card: DrawnCard,
  editing: boolean,
): { readonly "data-editing"?: "true"; readonly "aria-hidden"?: true } {
  const flags: { "data-editing"?: "true"; "aria-hidden"?: true } = {};
  if (editing) flags["data-editing"] = "true";
  if (card.enter?.leaving === true) flags["aria-hidden"] = true;
  return flags;
}

/**
 * The style that dims a card and fades it: a card the eraser has marked or a find does not match
 * is drawn at `dim-unmatched`, and goes there and comes back over `duration-fast` on
 * `ease-standard` (#1827), at once under reduced motion. A card that enters keeps the opacity its
 * enter sets frame by frame, so it takes no transition.
 */
export function cardDimStyle(dimmed: boolean, entering: boolean, reduced: boolean): CSSProperties {
  if (entering) return {};
  const dim: CSSProperties = dimmed ? { opacity: "var(--dim-unmatched)" } : {};
  return reduced
    ? dim
    : { ...dim, transition: "opacity var(--duration-fast) var(--ease-standard)" };
}
