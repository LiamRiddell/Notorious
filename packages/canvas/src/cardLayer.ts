/**
 * @module
 * The card layer: what draws the board's cards when they are close enough to read. The scene
 * draws every card itself on the GPU when the board is zoomed out (one rectangle per card, at
 * any count), and hands the cards on screen to a card layer once they are big enough to read,
 * so the app can draw them as the kit's own Note, Sticky and Frame parts. The scene keeps
 * everything else: hit tests, gestures, connectors and locks, and where others' cursors are, which
 * the layer draws over its cards. The layer reports back the height each card was drawn at, so a
 * card is hit where it is seen.
 *
 * ```mermaid
 * flowchart LR
 *   SCENE["Scene: camera, culling, gestures"] -->|"zoomed in: cards on screen"| LAYER["Card layer (the app's kit cards)"]
 *   SCENE -->|"zoomed out"| GPU["GPU rectangles"]
 *   LAYER -->|"drawn heights"| SCENE
 * ```
 */
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { EnterLook } from "./blockEnters.ts";
import type { Camera, Rect } from "./camera.ts";
import { sameClip } from "./frameClip.ts";
import type { LineMarks } from "./lineMarks.ts";
import type { LineResult } from "./noteLayout.ts";

/**
 * One card on screen, where it is drawn now (a dragged card where the drag has it).
 */
export interface DrawnCard {
  readonly block: SceneBlock;
  readonly rect: Rect;
  readonly results: readonly LineResult[];
  /**
   * The note's Total as its Solve worker worked it out (ADR-0165); absent when it has none.
   */
  readonly total?: string;
  readonly selected: boolean;
  /**
   * How many times larger the card is drawn while a corner scales it whole (a text block,
   * ADR-0079); absent when it is not.
   */
  readonly scale?: number;
  /**
   * Whether the card is drawn at its box's width while a side sets it (a text block whose width
   * followed its text, ADR-0079); absent when it is not.
   */
  readonly fixesWidth?: boolean;
  /**
   * The part of the card the frames clipping it leave, in board units (#134); absent when it
   * shows whole. The layer cuts the rest off with a `clip-path`.
   */
  readonly clip?: Rect;
  /**
   * Whether the card is drawn faint: a drawing the eraser has marked and will remove when it is
   * let go (#201); absent when it is not.
   */
  readonly dimmed?: boolean;
  /**
   * How the card is drawn while its block enters (rule P4): how opaque and how large; absent when
   * it is whole.
   */
  readonly enter?: EnterLook | undefined;
  /**
   * Whether someone else changed the card since the person last looked, while it was collapsed
   * (ADR-0166): its header shows the activity dot. Absent when not.
   */
  readonly activity?: boolean;
}

/**
 * The peek of a collapsed card (#771, ADR-0189): its body shown read-only over the board while
 * the pointer rests on its header. The card is drawn open, as the snapshot holds it, and `screen`
 * is where the collapsed card's box is on the canvas in pixels, so the layer places the peek at
 * the header whatever the zoom and whether or not it draws cards.
 */
export interface DrawnPeek {
  readonly card: DrawnCard;
  readonly screen: Rect;
  readonly zoom: number;
}

/**
 * The cards on screen in one frame, frames first so they sit under the cards in them, and the
 * card being edited where it sits, which is never among them: it is handed over in every frame
 * at any zoom, on screen or not, so the layer keeps its editor mounted in one place.
 */
export interface CardFrame {
  readonly camera: Camera;
  readonly cards: readonly DrawnCard[];
  readonly editing?: DrawnCard | null;
  /**
   * The canvas's size in screen pixels, from which the layer keeps an edited name inside it
   * (#1116); absent when the scene does not say.
   */
  readonly viewport?: { readonly width: number; readonly height: number };
}

/**
 * A buried connector the card layer draws between its cards (#187, ADR-0125): one a card stacked
 * above it covers, so it cannot draw over every card as the rest do. It names the card on screen
 * it draws directly above, or null to draw under every card, and its marks in board units.
 */
export interface DrawnLine {
  readonly id: string;
  readonly above: string | null;
  readonly marks: LineMarks;
}

/**
 * Someone else's cursor the card layer draws over its cards (#147, ADR-0144): their session,
 * name as the cursor shows it, whether they are an agent, their color, where the cursor is drawn
 * now in board units, whether it is idle (drawn faint, without its name), and whether it is
 * dimmed (drawn faint with its name: an agent's while cursors are hidden, #154).
 */
export interface DrawnPeer {
  readonly session: string;
  readonly label: string;
  readonly agent: boolean;
  readonly color: number;
  readonly x: number;
  readonly y: number;
  readonly idle: boolean;
  readonly dimmed?: boolean;
  /**
   * The short message shown next to the cursor now (#985, ADR-0238), already cleaned to plain
   * text; none when absent.
   */
  readonly chat?: string;
}

/**
 * The card a connector stacking at `stack` draws directly above: of `ids`, the cards on screen in
 * stacking order, and `stacks`, where each stacks, the last stacking under it; null when none is.
 * Found by binary search, so placing a line among 10,000 cards costs 14 comparisons.
 */
export function cardBelow(
  ids: readonly string[],
  stacks: readonly number[],
  stack: number,
): string | null {
  let low = 0;
  let high = Math.min(ids.length, stacks.length);
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((stacks[middle] ?? Number.POSITIVE_INFINITY) < stack) low = middle + 1;
    else high = middle;
  }
  return low === 0 ? null : ids[low - 1] ?? null;
}

/**
 * What draws the cards when they can be read.
 */
export interface CardLayer {
  /**
   * Whether the layer draws the cards at this zoom; below it the scene draws them, except the
   * card being edited, which the layer always draws. A layer may keep drawing them a little below
   * its zoom while it was drawing them (`layerDraws`), so a zoom that hovers there never swaps.
   */
  draws(zoom: number): boolean;
  /**
   * The cards on screen, after every frame the scene draws while the layer draws them or a card
   * is edited, and an empty frame once it stops.
   */
  update(frame: CardFrame): void;
  /**
   * Whether the layer has drawn this card yet. A layer may draw a few new cards a frame, so
   * a zoom that brings many into view never stalls; until a card is drawn the scene keeps
   * drawing it itself. A layer without this method draws every card it is handed at once.
   */
  shows?(id: string): boolean;
  /**
   * The buried connectors on screen, each above the card it draws over, after every frame the
   * scene draws while the layer draws the cards, and none once it stops. A layer without this
   * method leaves every connector to the scene, which draws them over the cards.
   */
  lines?(lines: readonly DrawnLine[]): void;
  /**
   * Other people's and agents' cursors, after every frame the scene draws while the layer draws
   * the cards and any cursor moves or turns idle, at the camera's `zoom`; none once it stops. A
   * layer without this method draws no cursors, and the scene draws none over its cards either.
   */
  peers?(peers: readonly DrawnPeer[], zoom: number): void;
  /**
   * The peek of a collapsed card (#771), drawn read-only over the board at any zoom, or null once
   * it closes. It is the person's own: it changes nothing on the board. A layer without this
   * method draws no peek.
   */
  peek?(peek: DrawnPeek | null): void;
}

/**
 * The tallest height a card may report, in board pixels.
 */
export const MAX_DRAWN_HEIGHT = 100_000;

/**
 * Whether two cards are drawn alike beyond their box: with the same Total, at the same scale, their
 * width fixed or not.
 */
function sameLook(one: DrawnCard, other: DrawnCard): boolean {
  return one.total === other.total && one.scale === other.scale &&
    one.fixesWidth === other.fixesWidth &&
    one.dimmed === other.dimmed && sameClip(one.clip, other.clip);
}

/**
 * Whether two frames draw the same cards in the same places and at the same scale and opacity, so
 * only the camera moved: a card entering, or picked up, is drawn again each frame it changes.
 */
export function sameCards(first: readonly DrawnCard[], second: readonly DrawnCard[]): boolean {
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    const one = first[index];
    const other = second[index];
    if (
      one === undefined || other === undefined || one.block !== other.block ||
      one.results !== other.results ||
      one.selected !== other.selected || one.rect.x !== other.rect.x ||
      one.rect.y !== other.rect.y || one.rect.w !== other.rect.w ||
      one.rect.h !== other.rect.h || !sameLook(one, other) ||
      one.enter?.alpha !== other.enter?.alpha || one.enter?.scale !== other.enter?.scale ||
      one.enter?.leaving !== other.enter?.leaving
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Whether two frames draw the same cards with the same content and sizes, in the same order,
 * so at most their places changed (a drag or a pan) and a layer can move the cards it already
 * drew instead of drawing them again.
 */
export function sameContent(first: readonly DrawnCard[], second: readonly DrawnCard[]): boolean {
  if (first.length !== second.length) return false;
  for (let index = 0; index < first.length; index++) {
    const one = first[index];
    const other = second[index];
    if (
      one === undefined || other === undefined || one.block !== other.block ||
      one.results !== other.results ||
      one.selected !== other.selected || one.rect.w !== other.rect.w ||
      one.rect.h !== other.rect.h || !sameLook(one, other)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * The card to hand a layer: the one handed last frame when nothing about it changed, so a
 * layer that compares cards by identity (React's memo) skips every card that did not change.
 */
export function reuseCard(previous: DrawnCard | undefined, next: DrawnCard): DrawnCard {
  if (
    previous !== undefined && previous.block === next.block &&
    previous.results === next.results && previous.total === next.total &&
    previous.selected === next.selected &&
    previous.rect.x === next.rect.x && previous.rect.y === next.rect.y &&
    previous.rect.w === next.rect.w && previous.rect.h === next.rect.h &&
    previous.scale === next.scale && previous.fixesWidth === next.fixesWidth &&
    previous.dimmed === next.dimmed && previous.activity === next.activity &&
    previous.enter?.alpha === next.enter?.alpha && previous.enter?.scale === next.enter?.scale &&
    previous.enter?.leaving === next.enter?.leaving &&
    sameClip(previous.clip, next.clip)
  ) {
    return previous;
  }
  return next;
}

/**
 * A height a card layer reported, if it is one a card can have.
 */
export function drawnHeight(height: number): number | undefined {
  if (!Number.isFinite(height) || height <= 0) return undefined;
  return Math.min(MAX_DRAWN_HEIGHT, Math.max(1, Math.round(height)));
}
