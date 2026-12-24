/**
 * @module
 * The minimap (#141, ADR-0094): every block of the board, drawn into the minimap's own small
 * canvas at the device's pixel ratio, frames as outlines under the cards as tiles in their fill,
 * each collaborator's view as a thin outline in their color (#152, ADR-0150), and the view as a
 * quiet 1 px `foreground` line at 60% over them, with no fill (ADR-0419 V64, the reference whiteboard's dark outline). The board keeps its shape: one scale for both
 * directions, the board and the view centered in the map with 5% padding.
 *
 * The blocks are drawn once into a picture, again only when they change, and a camera frame
 * draws that picture scaled into place and the ring over it: a few draw calls whatever the size
 * of the board, which keeps the `canvas.minimap.frame` budget (1 ms). On a board of more than
 * SLICED_BLOCKS blocks the picture is drawn a slice at a time between frames, so a change never
 * stalls a frame; the last picture stays on show meanwhile.
 *
 * ```mermaid
 * flowchart LR
 *   BLOCKS["The board's blocks, on a change"] --> ITEMS["minimapItems: valid, frames first"]
 *   ITEMS --> PICTURE["The picture, drawn once (in slices on a large board)"]
 *   CAMERA["A camera frame"] --> LAYOUT["minimapLayout: blocks and view, one scale"]
 *   PICTURE & LAYOUT --> FRAME["drawImage the picture, then the view's line"]
 * ```
 */
import { isGroupKind } from "@notorious/model/blocks";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { Point, Rect } from "./camera.ts";
import type { MapLook } from "./blocks/drawing.ts";
import { drawingOf } from "./blocks/registry.ts";
import { cssColor } from "./overlay/overlayShapes.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * The share of the map left empty on each side.
 */
export const MINIMAP_PADDING = 0.05;

/**
 * The furthest from the board's origin a block may sit and still be drawn: beyond it a block is
 * taken as damaged rather than shrink every other block to nothing.
 */
export const MINIMAP_REACH = 1e9;

/**
 * The smallest the view's ring is drawn, in CSS pixels, so it never vanishes.
 */
export const MIN_VIEW_SIZE = 4;

/**
 * The width of the view's line, in CSS pixels: one, drawn on whole device pixels.
 */
export const VIEW_RING = 1;

/**
 * How strongly the view's line is drawn: `foreground` at 60%, quiet over the blocks (V64).
 */
export const VIEW_LINE_OPACITY = 0.6;

/**
 * From how many blocks the picture is drawn a slice at a time.
 */
export const SLICED_BLOCKS = 20_000;

/**
 * How many blocks one slice of the picture draws.
 */
export const SLICE_BLOCKS = 8_000;

/**
 * The block fields the minimap reads.
 */
export type MinimapBlock = Pick<SceneBlock, "kind" | "x" | "y" | "w" | "h" | "style">;

/**
 * One block as the minimap draws it: its rectangle, its color, whether it is drawn as an outline
 * (`frame`, a frame or a block with no body of its own), and whether that outline is drawn over
 * the cards instead of under them (`over`, #4115).
 */
export interface MinimapItem {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly frame: boolean;
  readonly over?: boolean;
}

/**
 * The blocks to draw, frames first, then the cards, then the outlines drawn over them, and the
 * board rectangle they cover (null for none).
 */
export interface MinimapItems {
  readonly items: readonly MinimapItem[];
  readonly extent: Rect | null;
}

/**
 * How the board maps into the map: a board point is drawn at `offset`, plus `scale` times how far
 * it is from `origin`.
 */
export interface MinimapLayout {
  readonly scale: number;
  readonly origin: Point;
  readonly offset: Point;
}

/**
 * A map's size in CSS pixels.
 */
export interface MapSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Whether a block can be drawn: finite, larger than nothing, and within reach.
 */
export function drawableBlock(block: Pick<MinimapBlock, "x" | "y" | "w" | "h">): boolean {
  const { x, y, w, h } = block;
  if (![x, y, w, h].every(Number.isFinite) || !(w > 0) || !(h > 0)) return false;
  return Math.abs(x) <= MINIMAP_REACH && Math.abs(y) <= MINIMAP_REACH &&
    w <= MINIMAP_REACH && h <= MINIMAP_REACH;
}

/**
 * How a block shows on the map, as its kind's drawing says (`mapLook`): a tile in its fill, or
 * an outline for a frame. A kind this build does not know is a tile in the border gray.
 */
export function minimapLook(block: MinimapBlock, theme: SceneTheme): MapLook {
  return drawingOf(block.kind).mapLook(block, theme);
}

/**
 * The blocks the minimap draws from the board's blocks: the ones that can be drawn, frames
 * first so cards sit over them, the outlines of pen drawings and text last so they hide nothing
 * (#4115), and the rectangle they cover.
 */
export function minimapItems(
  blocks: Iterable<MinimapBlock>,
  theme: SceneTheme,
): MinimapItems {
  const frames: MinimapItem[] = [];
  const cards: MinimapItem[] = [];
  const marks: MinimapItem[] = [];
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const block of blocks) {
    // A group draws nothing; its members show on the map (ADR-0126).
    if (!drawableBlock(block) || isGroupKind(block.kind)) continue;
    const look = minimapLook(block, theme);
    const item = { x: block.x, y: block.y, w: block.w, h: block.h, frame: look.outline };
    const over = look.outline && look.over === true;
    (over ? marks : look.outline ? frames : cards).push(
      over ? { ...item, color: look.color, over } : { ...item, color: look.color },
    );
    left = Math.min(left, block.x);
    top = Math.min(top, block.y);
    right = Math.max(right, block.x + block.w);
    bottom = Math.max(bottom, block.y + block.h);
  }
  const extent = frames.length + cards.length + marks.length === 0
    ? null
    : { x: left, y: top, w: right - left, h: bottom - top };
  return { items: [...frames, ...cards, ...marks], extent };
}

/**
 * The smallest rectangle holding both, or the one that is there.
 */
export function unionRect(one: Rect | null, other: Rect | null): Rect | null {
  if (one === null) return other;
  if (other === null) return one;
  const x = Math.min(one.x, other.x), y = Math.min(one.y, other.y);
  const right = Math.max(one.x + one.w, other.x + other.w);
  const bottom = Math.max(one.y + one.h, other.y + other.h);
  return { x, y, w: right - x, h: bottom - y };
}

/**
 * Whether a rectangle is finite and not negative in size.
 */
function usableRect(rect: Rect | null): rect is Rect {
  return rect !== null && [rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) &&
    rect.w >= 0 && rect.h >= 0;
}

/**
 * How `area` fits a map of `size`: one scale for both directions, centered, with `padding` of
 * the map left on each side. An area of no size is taken as one board unit, so a single point
 * still lands in the middle; an area or a map that is not usable gives scale 1 at the middle.
 */
export function minimapLayout(
  area: Rect | null,
  size: MapSize,
  padding = MINIMAP_PADDING,
): MinimapLayout {
  const width = Number.isFinite(size.width) && size.width >= 1 ? size.width : 1;
  const height = Number.isFinite(size.height) && size.height >= 1 ? size.height : 1;
  const middle = { x: width / 2, y: height / 2 };
  const plain = { scale: 1, origin: { x: 0, y: 0 }, offset: middle };
  if (!usableRect(area)) return plain;
  const pad = Number.isFinite(padding) ? Math.min(0.45, Math.max(0, padding)) : MINIMAP_PADDING;
  const spanX = Math.max(1, area.w), spanY = Math.max(1, area.h);
  const scale = Math.min((width * (1 - 2 * pad)) / spanX, (height * (1 - 2 * pad)) / spanY);
  const origin = { x: area.x + area.w / 2, y: area.y + area.h / 2 };
  // An area too large to work with (its middle past the largest number) is drawn as none.
  if (!(scale > 0) || !Number.isFinite(origin.x) || !Number.isFinite(origin.y)) return plain;
  return { scale, origin, offset: middle };
}

/**
 * The map point a board point is drawn at.
 */
export function boardToMap(layout: MinimapLayout, point: Point): Point {
  return {
    x: (point.x - layout.origin.x) * layout.scale + layout.offset.x,
    y: (point.y - layout.origin.y) * layout.scale + layout.offset.y,
  };
}

/**
 * The board point under a map point.
 */
export function mapToBoard(layout: MinimapLayout, point: Point): Point {
  return {
    x: (point.x - layout.offset.x) / layout.scale + layout.origin.x,
    y: (point.y - layout.offset.y) / layout.scale + layout.origin.y,
  };
}

/**
 * A board rectangle on the map, at least `least` wide and tall, grown about its middle.
 */
export function rectOnMap(layout: MinimapLayout, rect: Rect, least = 0): Rect {
  const corner = boardToMap(layout, rect);
  const w = rect.w * layout.scale, h = rect.h * layout.scale;
  const width = Math.max(least, w), height = Math.max(least, h);
  return {
    x: corner.x - (width - w) / 2,
    y: corner.y - (height - h) / 2,
    w: width,
    h: height,
  };
}

/**
 * The layout the map shows: the blocks and the view together, so the view stays on the map
 * however far it is from the blocks.
 */
export function shownLayout(extent: Rect | null, view: Rect | null, size: MapSize): MinimapLayout {
  const area = unionRect(usableRect(extent) ? extent : null, usableRect(view) ? view : null);
  return minimapLayout(area, size);
}

/**
 * Draws `items` from `from` up to `to` into `context`, at `layout` scaled by `ratio`, each at
 * least one device pixel; frames as outlines, cards as tiles. Returns where it stopped.
 */
export function drawItems(
  context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  items: readonly MinimapItem[],
  layout: MinimapLayout,
  ratio: number,
  from = 0,
  to = items.length,
): number {
  const end = Math.min(items.length, to);
  let color = -1;
  for (let at = from; at < end; at += 1) {
    const item = items[at];
    if (item === undefined) continue;
    const rect = rectOnMap(layout, item);
    const x = rect.x * ratio, y = rect.y * ratio;
    const w = Math.max(1, rect.w * ratio), h = Math.max(1, rect.h * ratio);
    if (item.color !== color) {
      color = item.color;
      context.fillStyle = cssColor(color);
      context.strokeStyle = cssColor(color);
    }
    if (item.frame && w > 3 && h > 3) context.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    else context.fillRect(x, y, w, h);
  }
  return end;
}

/**
 * A canvas the map draws into: the page's, or one made off screen for the picture.
 */
type MapCanvas = HTMLCanvasElement;

/**
 * The picture of the blocks: a canvas, the layout it was drawn at, and how many items it holds.
 */
interface Picture {
  readonly canvas: MapCanvas;
  layout: MinimapLayout;
  drawn: number;
}

/**
 * The width of a collaborator's view's outline on the map, in CSS pixels (#152).
 */
export const PEER_VIEW_LINE = 1.5;

/**
 * The dashes of an agent's view's outline, in CSS pixels: a person's is solid.
 */
const AGENT_DASH = [4, 3];

/**
 * Another person's or agent's view, as the map outlines it: the part of the board on their
 * screen, in their color, dashed for an agent.
 */
export interface MinimapPeerView {
  readonly session: string;
  readonly rect: Rect;
  readonly color: number;
  readonly agent: boolean;
}

/**
 * The collaborator's view under a map point at `layout`, the last drawn (the topmost) first, or
 * undefined; a view too small to see is found at its least size on the map.
 */
export function peerViewAt(
  layout: MinimapLayout,
  peers: readonly MinimapPeerView[],
  point: Point,
): MinimapPeerView | undefined {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;
  for (let at = peers.length - 1; at >= 0; at--) {
    const peer = peers[at];
    if (peer === undefined || !usableRect(peer.rect)) continue;
    const box = rectOnMap(layout, peer.rect, MIN_VIEW_SIZE);
    const inside = point.x >= box.x && point.x <= box.x + box.w && point.y >= box.y &&
      point.y <= box.y + box.h;
    if (inside) return peer;
  }
  return undefined;
}

/**
 * Outlines each collaborator's view on the map at `layout`, scaled by `ratio`: a thin line in
 * their color on the view's edge, dashed for an agent.
 */
export function drawPeerViews(
  context: Pick<
    CanvasRenderingContext2D,
    "strokeStyle" | "lineWidth" | "setLineDash" | "strokeRect"
  >,
  peers: readonly MinimapPeerView[],
  layout: MinimapLayout,
  ratio: number,
): void {
  if (peers.length === 0) return;
  context.lineWidth = PEER_VIEW_LINE * ratio;
  const inset = (PEER_VIEW_LINE * ratio) / 2;
  for (const peer of peers) {
    if (!usableRect(peer.rect)) continue;
    const rect = rectOnMap(layout, peer.rect, MIN_VIEW_SIZE);
    context.strokeStyle = cssColor(peer.color);
    context.setLineDash(peer.agent ? AGENT_DASH.map((length) => length * ratio) : []);
    context.strokeRect(
      rect.x * ratio + inset,
      rect.y * ratio + inset,
      Math.max(0, rect.w * ratio - inset * 2),
      Math.max(0, rect.h * ratio - inset * 2),
    );
  }
  context.setLineDash([]);
}

/**
 * The map's canvas painter. It keeps a picture of the blocks, drawn again only when they change
 * (in slices on a large board, into a second picture so a half-drawn one is never shown), and a
 * frame draws the finished picture in place and the view's ring: a few draw calls at any size.
 */
export class MinimapPainter {
  readonly #canvas: MapCanvas;
  #items: MinimapItems = { items: [], extent: null };
  #theme: SceneTheme;
  #size: MapSize;
  #ratio: number;
  /**
   * The picture on show, and the one being drawn.
   */
  #shown: Picture | null = null;
  #next: Picture | null = null;
  readonly #spare: MapCanvas[] = [];

  constructor(canvas: MapCanvas, theme: SceneTheme, size: MapSize, ratio = 1) {
    this.#canvas = canvas;
    this.#theme = theme;
    this.#size = size;
    this.#ratio = usableRatio(ratio);
    this.#fitCanvas(canvas);
  }

  /**
   * The blocks to draw from now on: a new picture is started, the last one kept on show until
   * it is finished.
   */
  setBlocks(items: MinimapItems): void {
    this.#items = items;
    this.#startPicture();
  }

  /**
   * The theme the view's ring is drawn in; the caller makes the items again with it.
   */
  setTheme(theme: SceneTheme): void {
    this.#theme = theme;
  }

  /**
   * The map's size and the device's pixel ratio; a change starts a new picture.
   */
  resize(size: MapSize, ratio: number): void {
    const usable = usableRatio(ratio);
    if (
      size.width === this.#size.width && size.height === this.#size.height &&
      usable === this.#ratio
    ) return;
    this.#size = size;
    this.#ratio = usable;
    this.#fitCanvas(this.#canvas);
    this.#shown = null;
    this.#startPicture();
  }

  /**
   * Whether a picture is still being drawn.
   */
  get drawing(): boolean {
    return this.#next !== null;
  }

  /**
   * How many blocks the map draws.
   */
  get blocks(): number {
    return this.#items.items.length;
  }

  /**
   * The board rectangle the blocks cover, or null for none.
   */
  get extent(): Rect | null {
    return this.#items.extent;
  }

  /**
   * The layout the map shows for `view`, the part of the board on screen.
   */
  layout(view: Rect | null): MinimapLayout {
    return shownLayout(this.#items.extent, view, this.#size);
  }

  /**
   * Draws the next part of the picture being drawn: all of it on a board of up to SLICED_BLOCKS
   * blocks, SLICE_BLOCKS of it on a larger one. Returns whether the picture is finished, which
   * puts it on show.
   */
  paint(): boolean {
    const next = this.#next;
    if (next === null) return true;
    const context = next.canvas.getContext("2d");
    const items = this.#items.items;
    if (context !== null) {
      const slice = items.length > SLICED_BLOCKS ? SLICE_BLOCKS : items.length;
      next.drawn = drawItems(
        context,
        items,
        next.layout,
        this.#ratio,
        next.drawn,
        next.drawn + slice,
      );
    } else next.drawn = items.length;
    if (next.drawn < items.length) return false;
    if (this.#shown !== null) this.#spare.push(this.#shown.canvas);
    this.#shown = next;
    this.#next = null;
    return true;
  }

  /**
   * Draws the map for `view`: the finished picture in place, each collaborator's view in
   * `peers`, and the view's ring over them. Returns how long it took, in milliseconds.
   */
  frame(view: Rect | null, peers: readonly MinimapPeerView[] = []): number {
    const start = performance.now();
    const context = this.#canvas.getContext("2d");
    if (context === null) return performance.now() - start;
    const ratio = this.#ratio;
    context.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
    const layout = this.layout(view);
    const shown = this.#shown;
    if (shown !== null && shown.drawn > 0) {
      // The picture was drawn with its blocks filling the map; it goes where they are now.
      const place = rectOnMap(layout, pictureArea(shown.layout, this.#size));
      context.drawImage(
        shown.canvas,
        place.x * ratio,
        place.y * ratio,
        place.w * ratio,
        place.h * ratio,
      );
    }
    drawPeerViews(context, peers, layout, ratio);
    if (usableRect(view)) this.#drawView(context, rectOnMap(layout, view, MIN_VIEW_SIZE));
    return performance.now() - start;
  }

  /**
   * Starts a picture of the blocks as they are now, on a spare canvas.
   */
  #startPicture(): void {
    const canvas = this.#next?.canvas ?? this.#spare.pop() ??
      document.createElement("canvas");
    this.#fitCanvas(canvas);
    canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    this.#next = { canvas, layout: minimapLayout(this.#items.extent, this.#size), drawn: 0 };
  }

  /**
   * The view's line: `foreground` at VIEW_LINE_OPACITY, VIEW_RING wide, with no fill (V64). The
   * line is a whole number of device pixels and its edges sit on device pixels, so it is crisp at
   * 100%, 125%, 150% and 200%; it follows the theme, the contrast theme's text included.
   */
  #drawView(context: CanvasRenderingContext2D, rect: Rect): void {
    const ratio = this.#ratio;
    const width = Math.max(1, Math.round(VIEW_RING * ratio));
    const left = Math.round(rect.x * ratio);
    const top = Math.round(rect.y * ratio);
    const right = Math.round((rect.x + rect.w) * ratio);
    const bottom = Math.round((rect.y + rect.h) * ratio);
    context.strokeStyle = cssColor(this.#theme.stickyForeground, VIEW_LINE_OPACITY);
    context.lineWidth = width;
    context.strokeRect(
      left + width / 2,
      top + width / 2,
      Math.max(0, right - left - width),
      Math.max(0, bottom - top - width),
    );
  }

  /**
   * Sizes a canvas to the map at the device's pixel ratio.
   */
  #fitCanvas(canvas: MapCanvas): void {
    const width = Math.max(1, Math.round(this.#size.width * this.#ratio));
    const height = Math.max(1, Math.round(this.#size.height * this.#ratio));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
}

/**
 * The board rectangle a picture drawn at `layout` covers: the whole map.
 */
export function pictureArea(layout: MinimapLayout, size: MapSize): Rect {
  const corner = mapToBoard(layout, { x: 0, y: 0 });
  return { x: corner.x, y: corner.y, w: size.width / layout.scale, h: size.height / layout.scale };
}

/**
 * A device pixel ratio from 1 to 4; anything else is 1.
 */
function usableRatio(ratio: number): number {
  return Number.isFinite(ratio) && ratio > 0 ? Math.min(4, Math.max(1, ratio)) : 1;
}
