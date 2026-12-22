/**
 * @module
 *
 * What the kit cards share: the edit and held sources, the motion constants, the pin values, the clip and the sameness checks.
 */
import type { EditLink, EditSession } from "../blocks/shared/contract.ts";
import { clipPathOf, type DrawnCard, type SceneBlock } from "@notorious/canvas";
import { DURATION } from "@notorious/ui";
import { viewOf } from "../blocks/registry.ts";
import { type LinkFieldSource } from "../editing/linkFieldPopover.tsx";
import { type SlashMenuSource } from "../editing/slashMenuLayer.tsx";

/**
 * The edit open now, as the card layer draws it: its session and the link its editor talks to.
 */
export interface DrawnEdit {
  readonly session: EditSession;
  readonly link: EditLink;
}

/**
 * Where the layer learns of the edit open now: the board's edit controller.
 */
export interface EditSource {
  subscribe(listener: () => void): () => void;
  current(): DrawnEdit | null;
  /**
   * The element the edit draws in, or null when it leaves the page.
   */
  surface(element: HTMLElement | null): void;
  /**
   * The edit's link field (Ctrl+K, #170), drawn over the cards.
   */
  readonly links?: LinkFieldSource;
  /**
   * The edit's slash menu (`/` alone on a line, #489), drawn over the cards.
   */
  readonly slash?: SlashMenuSource;
}

/**
 * Where the layer learns of a block held in place by something other than a text edit (a
 * table's selected cell, #1409): drawn in the edit's slot at every zoom by its own card.
 */
export interface HeldSource {
  subscribe(listener: () => void): () => void;
  /**
   * The id of the block held, or null.
   */
  held(): string | null;
}

/**
 * No block held.
 */
export const NO_HELD: HeldSource = Object.freeze({
  subscribe: () => () => {},
  held: () => null,
});

/**
 * How many cards the layer draws for the first time in one frame. A kit card costs about two
 * milliseconds to draw, so four keep a frame at 120 Hz; a zoom that brings many cards into
 * view draws them over a few frames while the scene shows its own drawing of the rest.
 */
export const NEW_CARDS_PER_FRAME = 4;

/**
 * How many new cards one frame mounts in all while the camera moves (#159): the scene's frame and
 * the layer's own next frame may both hand cards over in one frame, and together they never
 * mount more than this. A camera that has kept still for MOTION_MS lets each hand over mount
 * NEW_CARDS_PER_FRAME, as before.
 */
export const NEW_CARDS_IN_MOTION = 6;

/**
 * How long after the camera last moved it still counts as moving, in ms: `duration-fast`.
 */
export const MOTION_MS: number = DURATION["duration-fast"];

/**
 * The CSS variable an edited card is told the zoom in.
 */
export const ZOOM_PROPERTY = "--board-zoom";

/**
 * The CSS variables an edited frame is told where its name field sits, in screen pixels, so the
 * field stays on the part of the frame that is on screen (#1116): how far right and down it
 * slides from the frame's corner, and how wide it is.
 */
export const PIN_X_PROPERTY = "--board-pin-x";

/**
 * The pin's three variables and what each is set to, empty to take it off.
 */
export function pinValues(
  pin: { readonly dx: number; readonly dy: number; readonly width: number } | null,
): readonly (readonly [string, string])[] {
  return [
    [PIN_X_PROPERTY, pin === null ? "" : `${pin.dx}px`],
    [PIN_Y_PROPERTY, pin === null ? "" : `${pin.dy}px`],
    [PIN_WIDTH_PROPERTY, pin === null ? "" : `${pin.width}px`],
  ];
}

/**
 * The zoom from which the kit's cards are drawn; below it the scene draws plain cards. Once
 * drawing them the layer keeps on down to 90% of it, so a zoom that hovers there never swaps the
 * cards back and forth (#159).
 */
export const KIT_CARD_ZOOM = 0.35;

/**
 * The time of the frame being drawn, the same for every animation frame callback of one frame,
 * or null where the page keeps no timeline.
 */
export function frameTime(): number | null {
  const time = globalThis.document?.timeline?.currentTime;
  return typeof time === "number" && Number.isFinite(time) ? time : null;
}

/**
 * The `clip-path` cutting off the part of a card outside the frames clipping it (#134), in the
 * card element's own units, which start `offsetTop` above the block; undefined when it shows
 * whole.
 */
export function cardClip(
  card: DrawnCard,
  offsetTop: number = viewOf(card.block.kind)?.card.offsetTop ?? 0,
): string | undefined {
  const { rect } = card;
  const box = { x: rect.x, y: rect.y + offsetTop, w: rect.w, h: rect.h - offsetTop };
  return clipPathOf(box, card.clip, card.block.rotation);
}

/**
 * The props of one card.
 */
export interface KitCardProps {
  readonly card: DrawnCard;
  /**
   * Where a card's drawn height goes, with its drawn width for a card as wide as its text.
   */
  readonly onHeight: (id: string, height: number, width?: number) => void;
  readonly onElement: (id: string, element: HTMLElement | null, offsetTop?: number) => void;
  /**
   * The edit open on the card, drawn by its kind's editor in place of the card.
   */
  readonly editing?: DrawnEdit | undefined;
  /**
   * Where the edited card's element goes, so presses inside it keep the edit open.
   */
  readonly surface?: ((element: HTMLElement | null) => void) | undefined;
}

/**
 * Whether a card would draw the same: the same block, results, size, activity dot and editing.
 * Its place and whether it is selected do not count, since the layer places the element itself
 * and the scene's overlay outlines the selection. The activity dot does (ADR-0166): selecting a
 * folded note someone else edited takes its dot away with nothing else about it changed, so a
 * card that ignored it kept the dot until the next change (#1377).
 */
export function drawsSame(previous: KitCardProps, next: KitCardProps): boolean {
  const one = previous.card, other = next.card;
  return sameButPlace(one.block, other.block) && one.results === other.results &&
    one.total === other.total && one.rect.w === other.rect.w && one.rect.h === other.rect.h &&
    one.scale === other.scale && one.fixesWidth === other.fixesWidth &&
    one.dimmed === other.dimmed && one.activity === other.activity &&
    one.enter?.alpha === other.enter?.alpha && one.enter?.scale === other.enter?.scale &&
    one.enter?.leaving === other.enter?.leaving && cardClip(one) === cardClip(other) &&
    previous.onHeight === next.onHeight && previous.onElement === next.onElement &&
    previous.editing === next.editing && previous.surface === next.surface;
}

/**
 * Whether two blocks are the same but for where they are: every field the same but x and y.
 */
export function sameButPlace(one: SceneBlock, other: SceneBlock): boolean {
  if (one === other) return true;
  const keys = Object.keys(one);
  if (keys.length !== Object.keys(other).length) return false;
  return keys.every((key) =>
    key === "x" || key === "y" || Object.is(Reflect.get(one, key), Reflect.get(other, key))
  );
}

/**
 * Whether two cards draw alike wherever they are (#270): the same block but for its place, the
 * same results, selection, size, scale and width rule. A card that only moved is moved where it
 * is drawn, never drawn again by React.
 */
export function looksSame(one: DrawnCard, other: DrawnCard): boolean {
  return one.results === other.results && one.total === other.total &&
    one.selected === other.selected && one.rect.w === other.rect.w && one.rect.h === other.rect.h &&
    one.scale === other.scale && one.fixesWidth === other.fixesWidth &&
    one.dimmed === other.dimmed && one.enter?.alpha === other.enter?.alpha &&
    one.enter?.scale === other.enter?.scale && one.enter?.leaving === other.enter?.leaving &&
    one.activity === other.activity && cardClip(one) === cardClip(other) &&
    sameButPlace(one.block, other.block);
}

/**
 * The custom property that carries a pinned card's vertical pin.
 */
export const PIN_Y_PROPERTY = "--board-pin-y";

/**
 * The custom property that carries a pinned card's width.
 */
export const PIN_WIDTH_PROPERTY = "--board-pin-width";
