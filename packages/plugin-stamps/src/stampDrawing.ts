/**
 * @module
 * How the canvas draws a stamp (#1310, ADR-0330): a round mark. Far out it is a disc in its stamp's
 * tone. At the middle level of detail and in an image of the board, an emoji stamp (a thumbs up, a
 * heart) is its emoji on a disc of the card's color ringed in its tone, and a label stamp (a +1, a
 * number) is its label in white on a disc of its tone, as the reference whiteboard draws its
 * numbers. Close up the card layer draws the same disc in the DOM. The mark is the stamp's own
 * fixed text, never anything a writer typed, so nothing in it is markup.
 *
 * A press hits it only inside its disc, so a press in a corner of its box falls through to what is
 * under it. It never edits on a click; its add tool places one at each click and stays in use.
 * The stamps plugin hands this drawing to the canvas when the page is composed (ADR-0364
 * addendum), so the scene reads it from its table of drawings as it reads every kind's.
 */
import { STAMPS } from "@notorious/model/blocks";
import { STAMP, type StampFace, stampFace, stampMarkShare, stampOf } from "./stampDefinition.ts";
import type {
  BlockDrawing,
  MapLook,
  SceneBlock,
  SceneTheme,
  ShapePen,
  TextLook,
} from "@notorious/canvas/plugin";

/**
 * A `#rrggbb` tone as the number the GPU takes; the stamps' tones are fixed and well formed.
 */
function toneNumber(tone: string): number {
  return Number.parseInt(tone.slice(1), 16);
}

/**
 * Each stamp's tone as a number, worked out once when the module loads, never per block.
 */
const TONE_NUMBERS: ReadonlyMap<string, number> = new Map(
  STAMPS.map((name) => [name, toneNumber(stampFace(name).tone)]),
);

/**
 * The tone of a block's stamp, as a number.
 */
function toneOf(block: Pick<SceneBlock, "style">): number {
  return TONE_NUMBERS.get(stampOf(block)) ?? toneNumber(stampFace(undefined).tone);
}

/**
 * How wide the ring round an emoji stamp is, for a disc `diameter` across: a twelfth of it, and at
 * least one unit.
 */
export function stampRing(diameter: number): number {
  return Number.isFinite(diameter) && diameter > 0 ? Math.max(1, diameter / 12) : 0;
}

/**
 * The mark's type size on a disc `diameter` across, its share of it (`stampMarkShare`) to a
 * hundredth of a unit; 0 for a diameter that is not a size.
 */
export function markSize(face: StampFace, diameter: number): number {
  if (!Number.isFinite(diameter) || diameter <= 0) return 0;
  return Math.round(diameter * stampMarkShare(face) * 100) / 100;
}

/**
 * The disc's diameter in a box `w` by `h`: its shorter side, so a stamp resized out of square by
 * an agent still draws round inside its box.
 */
export function stampDiameter(w: number, h: number): number {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 0;
  return Math.min(w, h);
}

/**
 * Whether a board point falls on the stamp's disc, or within `reach` of its edge.
 */
export function stampHits(
  block: Pick<SceneBlock, "x" | "y" | "w" | "h">,
  at: { readonly x: number; readonly y: number },
  reach: number,
): boolean {
  if (!Number.isFinite(at.x) || !Number.isFinite(at.y)) return false;
  const radius = stampDiameter(block.w, block.h) / 2;
  const slack = Number.isFinite(reach) && reach > 0 ? reach : 0;
  const distance = Math.hypot(at.x - (block.x + block.w / 2), at.y - (block.y + block.h / 2));
  return distance <= radius + slack;
}

/**
 * The stamp's drawing.
 */
export const STAMP_DRAWING: BlockDrawing = Object.freeze({
  kind: STAMP.kind,
  grip: null,
  nameLabel: null,
  clickEdits: false,
  drawShape(
    card: ShapePen,
    block: SceneBlock,
    height: number,
    theme: SceneTheme,
    far: boolean,
  ): void {
    const diameter = stampDiameter(block.w, height);
    if (diameter <= 0) return;
    const radius = diameter / 2;
    const x = block.w / 2;
    const y = height / 2;
    const tone = toneOf(block);
    if (far || stampFace(stampOf(block)).drawn === "label") {
      card.circle(x, y, radius).fill({ color: tone, alpha: 1 });
      return;
    }
    // An emoji keeps its own colors, so it sits on the card's color with its tone as a ring.
    const ring = stampRing(diameter);
    card.circle(x, y, radius).fill({ color: theme.card, alpha: 1 });
    card.circle(x, y, radius - ring / 2).stroke({ width: ring, color: tone, alpha: 1 });
  },
  textLook(block: SceneBlock, theme: SceneTheme): TextLook {
    const face = stampFace(stampOf(block));
    const size = markSize(face, stampDiameter(block.w, block.h));
    if (size <= 0) return { title: null, body: null };
    return {
      title: {
        text: face.mark,
        x: 0,
        // The mark's line box is about 1.2 of its size tall; its middle goes at the disc's.
        y: Math.round((block.h / 2 - size * 0.6) * 100) / 100,
        fill: face.drawn === "label" ? 0xffffff : theme.cardForeground,
        alpha: 1,
        fontFamily: theme.fontSans,
        fontSize: size,
        align: "center",
        fontWeight: "600",
      },
      body: null,
    };
  },
  mapLook: (block: Pick<SceneBlock, "style">): MapLook => ({
    color: toneOf(block),
    outline: false,
  }),
  hits: stampHits,
  originalSize: () => ({ ...STAMP.defaultSize }),
});
