/**
 * @module
 * The one table of the canvas's drawings, keyed by kind. The kinds the shared packages draw are
 * listed here, each typed over its kind's name; a kind a plugin package owns joins when the page
 * is composed (`joinBlockDrawings`, ADR-0364 addendum), into the same `Map`, so drawing a frame
 * costs one `Map` read per block whoever drew the kind, and nothing is looked up per frame in the
 * plugin host. A name from outside is looked up through the `Map`, so `__proto__` or a look-alike
 * letter finds the fallback, never an inherited property; so does a kind whose plugin was never
 * composed.
 */
import { type BlockKind, indexByKind, isBlockKind } from "@notorious/model/blocks";
import { type BlockDrawing, FALLBACK_DRAWING } from "./drawing.ts";
import { BOARD_LINK_DRAWING } from "./boardLink.ts";
import { LINK_CARD_DRAWING } from "./linkCard.ts";
import { NOTE_DRAWING } from "./note.ts";
import { TEXT_DRAWING } from "./text.ts";

/**
 * The drawings of the kinds the shared packages draw, by kind.
 */
export const BLOCK_DRAWINGS = Object.freeze({
  note: NOTE_DRAWING,
  boardLink: BOARD_LINK_DRAWING,
  textBlock: TEXT_DRAWING,
  linkCard: LINK_CARD_DRAWING,
}) satisfies { readonly [K in BlockKind]?: BlockDrawing };

/**
 * The drawings by kind name, for names from outside: the shared ones, then each one a plugin
 * package handed in.
 */
const DRAWINGS_BY_KIND = new Map<string, BlockDrawing>(
  indexByKind<BlockDrawing>(BLOCK_DRAWINGS, (drawing) => drawing.kind, "block drawings", false),
);

/**
 * A kind's drawing, or the fallback (an outline, no text, no handles) for any other name.
 */
export function drawingOf(kind: unknown): BlockDrawing {
  return (typeof kind === "string" ? DRAWINGS_BY_KIND.get(kind) : undefined) ?? FALLBACK_DRAWING;
}

/**
 * Joins the drawings a plugin package hands in, once, when the page is composed. A drawing of a
 * kind the protocol does not list, or of a kind already drawn by another drawing, is refused, and
 * its kind is in the answer; the same drawing handed in again changes nothing.
 */
export function joinBlockDrawings(drawings: readonly BlockDrawing[]): string[] {
  const refused: string[] = [];
  for (const drawing of drawings) {
    const kind: unknown = drawing.kind;
    const known = typeof kind === "string" ? DRAWINGS_BY_KIND.get(kind) : undefined;
    if (known === drawing) continue;
    if (!isBlockKind(kind) || known !== undefined) {
      refused.push(String(kind));
      continue;
    }
    DRAWINGS_BY_KIND.set(kind, drawing);
  }
  return refused;
}
