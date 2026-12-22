/**
 * @module
 * How the gestures treat a kind, derived once per kind from its definition in the model and
 * its drawing in the canvas, so the two layers can never disagree: which Pixi layer it sits in,
 * what a marquee needs to select it, its smallest size, which handles it offers, whether a
 * dropped block joins a frame, and whether it holds blocks (docs/architecture/block-modules.md).
 */
import type {
  BlockDefinition,
  DotsRule,
  DrawToAdd,
  MarqueeRule,
  ResizeRule,
  Size,
} from "@notorious/model/blocks";
import { type Handle, HANDLES } from "../selectionGeometry.ts";
import type { AddDrag, BlockDrawing, Grip, SelectionOffset } from "./drawing.ts";

/**
 * How a block resizes: a definition's rule, or `none` for a kind this build does not know,
 * which offers no handles.
 */
export type HandleRule = ResizeRule | "none";

/**
 * How the gestures treat a kind, derived once per kind.
 */
export interface BlockRules {
  /**
   * 0 under every card (containers), 1 for cards.
   */
  readonly layer: 0 | 1;
  readonly marquee: MarqueeRule;
  /**
   * The smallest a handle may make the block.
   */
  readonly minimumSize: Size;
  readonly resize: HandleRule;
  /**
   * Whether a dropped block joins the frame under its center: every card does.
   */
  readonly joinsFrames: boolean;
  /**
   * Whether other blocks sit inside it.
   */
  readonly canContain: boolean;
  /**
   * Whether a click on the block, when it is the only one selected, starts editing.
   */
  readonly clickEdits: boolean;
  /**
   * The band outside the block that grabs it, or null for none.
   */
  readonly grip: Grip | null;
  /**
   * What a drag with the kind's add tool draws, from its interaction row (rule P2, ADR-0417): a
   * width (a text block, #171), a box (a shape or a frame, #58), ink, or nothing, the tool adding
   * at the point pressed.
   */
  readonly addDrag: AddDrag | null;
  /**
   * When the block shows its connection dots, from its interaction row (rule D1, ADR-0417).
   */
  readonly dots: DotsRule;
  /**
   * Whether the block is outlined while hovered, from its interaction row (ADR-0442).
   */
  readonly hoverOutline: boolean;
  /**
   * Whether the block, selected alone, shows only its resize rule's corners (rule R1): a note, a
   * link card and a frame, as the reference whiteboard draws them.
   */
  readonly cornersOnly: boolean;
  /**
   * The cursor over the board with the kind's add tool.
   */
  readonly addCursor: string;
  /**
   * Whether the block turns (ADR-0104): selected alone, it shows the rotate handle (#97).
   */
  readonly rotatable: boolean;
  /**
   * Whether the block is a group (ADR-0126): it draws nothing and is never hit, and its members,
   * the blocks naming it as their parent, are what show.
   */
  readonly gathers: boolean;
  /**
   * Where its selection line sits, on its edge or outside it (ADR-0418).
   */
  readonly selectionOffset: SelectionOffset;
  /**
   * Its corners' radius in board units, which its selection line follows; 0 for square ones.
   */
  readonly selectionRadius: number;
}

/**
 * Where a kind's selection line sits and its corners' radius, as the selection summary reads them
 * (ADR-0418): on the edge with square corners for a kind this build does not know.
 */
export function outlineOf(
  rules: BlockRules | undefined,
): { readonly offset: SelectionOffset; readonly radius: number } {
  return { offset: rules?.selectionOffset ?? "inset", radius: rules?.selectionRadius ?? 0 };
}

/**
 * A corner radius a drawing gives, as the rules keep it: a finite number at or above 0, else 0.
 */
export function cornerRadius(radius: number | undefined): number {
  return radius !== undefined && Number.isFinite(radius) && radius > 0 ? radius : 0;
}

/**
 * The smallest a block of a kind this build does not know may be, and a scaled group's box.
 */
export const GROUP_MINIMUM: Size = Object.freeze({ w: 80, h: 40 });

/**
 * The handles each resize rule offers when one block is selected: all eight for any size and
 * for a height that is a minimum (a note, ADR-0087), the corners for the same proportions, the
 * two sides for the width alone, the sides and the corners for a text block (the sides set its
 * width, the corners scale it), and none at all.
 */
export const HANDLES_FOR: Readonly<Record<HandleRule, ReadonlySet<Handle>>> = Object.freeze({
  "free": new Set<Handle>(HANDLES),
  "grows-with-content": new Set<Handle>(HANDLES),
  "keep-ratio": new Set<Handle>(["nw", "ne", "se", "sw"]),
  "width-reflow": new Set<Handle>(["e", "w"]),
  "width-or-scale": new Set<Handle>(["e", "w", "nw", "ne", "se", "sw"]),
  "none": new Set<Handle>(),
});

/**
 * The handles a block with `rule` offers, its corners alone when `cornersOnly` (rule R1); a rule
 * with no corners (a folded note's sides) keeps the handles it has.
 */
export function handlesFor(rule: HandleRule, cornersOnly: boolean): ReadonlySet<Handle> {
  const offered = HANDLES_FOR[rule];
  if (!cornersOnly) return offered;
  const corners = [...offered].filter((handle) => handle.length === 2);
  return corners.length === 0 ? offered : (CORNERS_OF.get(rule) ?? offered);
}

/**
 * Each rule's corners, made once.
 */
const CORNERS_OF = new Map<HandleRule, ReadonlySet<Handle>>(
  Object.entries(HANDLES_FOR).flatMap(([rule, set]) =>
    isHandleRule(rule) ? [[rule, new Set([...set].filter((handle) => handle.length === 2))]] : []
  ),
);

/**
 * Whether a name is one of the resize rules a handle set is kept for.
 */
function isHandleRule(name: string): name is HandleRule {
  return Object.hasOwn(HANDLES_FOR, name);
}

/**
 * Whether a handle of a block with `rule` scales it whole, its type with it: a text block's
 * corner (ADR-0079).
 */
export function scalesType(rule: HandleRule | undefined, handle: Handle): boolean {
  return rule === "width-or-scale" && handle.length === 2;
}

/**
 * The handle a press takes on a block with `rule`, from the handle under the pointer: that
 * handle when the rule offers it, a corner as the side it is on when only the width changes,
 * and otherwise none.
 */
export function offeredHandle(rule: HandleRule, handle: Handle | undefined): Handle | undefined {
  if (handle === undefined) return undefined;
  if (HANDLES_FOR[rule].has(handle)) return handle;
  if (rule === "width-reflow" && handle.length === 2) return handle.endsWith("e") ? "e" : "w";
  return undefined;
}

/**
 * The rules for a kind from its definition and its drawing; with no definition, the fallback's:
 * a card selected by touch, never resized, holding nothing.
 */
export function rulesOf(
  definition: BlockDefinition | undefined,
  drawing: BlockDrawing,
): BlockRules {
  // A name this build does not know: a card that only moves, added nowhere.
  if (definition === undefined) {
    return Object.freeze({
      layer: 1,
      marquee: "touch",
      minimumSize: GROUP_MINIMUM,
      resize: "none",
      joinsFrames: true,
      canContain: false,
      clickEdits: false,
      grip: null,
      addDrag: null,
      dots: "hover",
      hoverOutline: true,
      cornersOnly: false,
      addCursor: "crosshair",
      rotatable: false,
      gathers: false,
      selectionOffset: "inset",
      selectionRadius: 0,
    });
  }
  const card = definition.layer === "card";
  return Object.freeze({
    layer: card ? 1 : 0,
    marquee: definition.marquee,
    minimumSize: definition.minimumSize,
    resize: definition.resize,
    joinsFrames: card,
    canContain: definition.canContain,
    clickEdits: drawing.clickEdits,
    grip: drawing.grip,
    addDrag: addDragOf(definition.interaction.drawToAdd),
    dots: definition.interaction.dots,
    hoverOutline: definition.interaction.hoverOutline !== false,
    cornersOnly: definition.interaction.handles === "corners",
    addCursor: drawing.addTool?.cursor ?? "crosshair",
    rotatable: definition.rotatable,
    gathers: definition.fields.members === true,
    selectionOffset: drawing.selectionOffset ?? "inset",
    selectionRadius: cornerRadius(drawing.selectionRadius),
  });
}

/**
 * What a drag with a kind's add tool draws, from its row's `drawToAdd`: null for none.
 */
export function addDragOf(drawToAdd: DrawToAdd): AddDrag | null {
  return drawToAdd === "none" ? null : drawToAdd;
}

/**
 * Whether a block with `dots` shows its connection dots (rule D1): `hover` when hovered or
 * selected alone, `selected` only when selected alone, `none` never.
 */
export function showsDots(dots: DotsRule, hovered: boolean, selectedAlone: boolean): boolean {
  if (dots === "none") return false;
  return selectedAlone || (dots === "hover" && hovered);
}

/**
 * The rules made from a kind's with the resize that keeps proportions, one frozen object per
 * kind's rules.
 */
const KEPT_RATIO = new WeakMap<BlockRules, BlockRules>();

/**
 * `rules` with the resize of an image: corners only, proportions held (#182, ADR-0270). A link
 * card shown as an embed resizes this way, so the player over it, 16:9, always fits. Asking again
 * allocates nothing.
 */
export function keepingRatio(rules: BlockRules): BlockRules {
  const known = KEPT_RATIO.get(rules);
  if (known !== undefined) return known;
  const kept: BlockRules = Object.freeze({ ...rules, resize: "keep-ratio" });
  KEPT_RATIO.set(rules, kept);
  return kept;
}

/**
 * How many board units one of a grip's units is at `zoom`: one for a band in board units, and
 * 1 / zoom for one in screen pixels; 0 for a zoom that is not a number above 0.
 */
export function gripScale(grip: Grip, zoom: number): number {
  if (grip.unit === "board") return 1;
  return Number.isFinite(zoom) && zoom > 0 ? 1 / zoom : 0;
}

/**
 * How many screen pixels the band above a block takes where its header or name is drawn, for a
 * block `width` board units wide seen at `zoom`: the grip's `above`, 0 for a block with no grip
 * or too narrow on screen to show its name. A mark that stands over the block's corner (an
 * agent's name chip) rises by it, so it never covers the header's words.
 */
export function headerBandOnScreen(grip: Grip | null, width: number, zoom: number): number {
  if (grip === null || !Number.isFinite(width * zoom) || width * zoom < grip.minimumWidth) return 0;
  const pixels = grip.unit === "screen" ? grip.above : grip.above * zoom;
  return Number.isFinite(pixels) && pixels > 0 ? pixels : 0;
}

/**
 * How a hold on a block of `rules`, `width` board units wide at `zoom`, is drawn: the radius its
 * outline follows, and how far its name chip rises to clear the header (`chipRaise`).
 */
export function lockLook(
  rules: Pick<BlockRules, "selectionRadius" | "grip"> | undefined,
  width: number,
  zoom: number,
): { readonly radius: number; readonly chipRaise: number } {
  return {
    radius: rules?.selectionRadius ?? 0,
    chipRaise: headerBandOnScreen(rules?.grip ?? null, width, zoom),
  };
}

/**
 * Whether a point is in a grip seen at `zoom`: within the grip's `edge` either side of the
 * rectangle's edge (a frame's border), or inside the band the grip adds around `rect` and outside
 * the rectangle itself, whose inside is the block's own. A block narrower on screen than the
 * grip's `minimumWidth` has no outer band, but keeps its edge. It allocates nothing, since a hit
 * test runs it for every block near the pointer.
 */
export function gripHolds(
  grip: Grip,
  rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  point: { readonly x: number; readonly y: number },
  zoom: number,
): boolean {
  const right = rect.x + rect.w;
  const bottom = rect.y + rect.h;
  // A rectangle that is not finite is held by nothing, rather than by everything.
  if (!Number.isFinite(right) || !Number.isFinite(bottom)) return false;
  const scale = gripScale(grip, zoom);
  if (scale === 0 || !Number.isFinite(scale)) return false;
  if (onEdge(grip.edge * scale, rect, right, bottom, point)) return true;
  if (rect.w * zoom < grip.minimumWidth) return false;
  const inBand = point.x >= rect.x - grip.left * scale && point.x <= right + grip.right * scale &&
    point.y >= rect.y - grip.above * scale && point.y <= bottom + grip.below * scale;
  const inside = point.x >= rect.x && point.x <= right && point.y >= rect.y && point.y <= bottom;
  return inBand && !inside;
}

/**
 * Whether a point lies within `band` board units either side of a rectangle's edge: inside the
 * rectangle grown by the band and not inside it shrunk by the band. A band that is not a number
 * above 0 holds nothing.
 */
function onEdge(
  band: number,
  rect: { readonly x: number; readonly y: number },
  right: number,
  bottom: number,
  point: { readonly x: number; readonly y: number },
): boolean {
  if (!(band > 0) || !Number.isFinite(band)) return false;
  const near = point.x >= rect.x - band && point.x <= right + band && point.y >= rect.y - band &&
    point.y <= bottom + band;
  const deep = point.x > rect.x + band && point.x < right - band && point.y > rect.y + band &&
    point.y < bottom - band;
  return near && !deep;
}
