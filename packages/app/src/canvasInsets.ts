/**
 * @module
 * The parts of the chrome that float over the canvas (the tool rail, the history and zoom group,
 * the minimap), each registered with its rectangle so the context toolbar keeps clear of them
 * (#178). A part along an edge (the rail on the left) narrows the safe area on that edge; a part
 * that floats in a corner is an obstacle the toolbar slides away from. Rectangles are in the
 * canvas's own pixels, from its top left corner. The registry is plain data with listeners, so
 * a part moving never draws anything in React.
 */
import type { Rect } from "@notorious/canvas";

/**
 * The edge a chrome part runs along, or `none` for one that floats in a corner.
 */
export type InsetEdge = "left" | "right" | "top" | "bottom" | "none";

/**
 * The side of the canvas a part along `edge` sits on when the page is written in `direction`. The
 * panels and the rail are placed by their start and end (`start-3`, `end-2`), so a part declared
 * `left` (the start) sits on the right of a right to left page, and `right` (the end) on its left
 * (#1185). Top, bottom and `none` are the same in both directions; any direction that is not
 * `rtl` is read as left to right.
 */
export function physicalEdge(edge: InsetEdge, direction: string): InsetEdge {
  if (direction !== "rtl") return edge;
  if (edge === "left") return "right";
  if (edge === "right") return "left";
  return edge;
}

/**
 * One chrome part over the canvas.
 */
export interface CanvasInset {
  readonly rect: Rect;
  readonly edge: InsetEdge;
}

/**
 * Whether a rectangle has finite numbers and a size not below 0.
 */
export function usableRect(rect: Rect | null | undefined): rect is Rect {
  if (rect === null || rect === undefined || typeof rect !== "object") return false;
  const numbers = [rect.x, rect.y, rect.w, rect.h];
  return numbers.every((value) => typeof value === "number" && Number.isFinite(value)) &&
    rect.w >= 0 && rect.h >= 0;
}

/**
 * The rectangle a part rests at: `rect` less a translation that is only the part's motion, so a
 * panel sliding in registers the place it is sliding to, not the place the slide starts at
 * (#2636). A shift that is not finite is taken as none.
 */
export function restingRect(rect: Rect, shiftX: number, shiftY: number): Rect {
  const x = Number.isFinite(shiftX) ? shiftX : 0;
  const y = Number.isFinite(shiftY) ? shiftY : 0;
  return { x: rect.x - x, y: rect.y - y, w: rect.w, h: rect.h };
}

/**
 * The smallest rectangle that holds every usable rectangle of `rects` that has an area, or null
 * when none has. A rectangle that is not finite, is negative or is empty (a hidden part measures
 * 0 by 0) is left out, so a banner lane with nothing in it holds nothing.
 */
export function joinedRect(rects: readonly Rect[]): Rect | null {
  const drawn = rects.filter((rect) =>
    usableRect(rect) && rect.w > 0 && rect.h > 0 && Number.isFinite(rect.x + rect.w) &&
    Number.isFinite(rect.y + rect.h)
  );
  if (drawn.length === 0) return null;
  const left = Math.min(...drawn.map((rect) => rect.x));
  const top = Math.min(...drawn.map((rect) => rect.y));
  const right = Math.max(...drawn.map((rect) => rect.x + rect.w));
  const bottom = Math.max(...drawn.map((rect) => rect.y + rect.h));
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * The chrome parts over one board's canvas, by id.
 */
export class CanvasInsets {
  readonly #parts = new Map<string, CanvasInset>();
  readonly #listeners = new Set<() => void>();
  #list: readonly CanvasInset[] = [];

  /**
   * Registers a part's rectangle under `id`, or takes it away with null. A rectangle that is not
   * finite is taken away, so a part measured while hidden never blocks the toolbar.
   */
  register(id: string, inset: CanvasInset | null): void {
    const usable = inset !== null && usableRect(inset.rect);
    const known = this.#parts.get(id);
    if (!usable) {
      if (known === undefined) return;
      this.#parts.delete(id);
    } else {
      const same = known !== undefined && known.edge === inset.edge &&
        known.rect.x === inset.rect.x && known.rect.y === inset.rect.y &&
        known.rect.w === inset.rect.w && known.rect.h === inset.rect.h;
      if (same) return;
      this.#parts.set(id, { rect: { ...inset.rect }, edge: inset.edge });
    }
    this.#list = Object.freeze([...this.#parts.values()]);
    for (const listener of this.#listeners) listener();
  }

  /**
   * Every part registered now.
   */
  list(): readonly CanvasInset[] {
    return this.#list;
  }

  /**
   * The part registered under `id`, or undefined. The same object until the part changes, so a
   * reader that compares by identity redraws only for a change.
   */
  get(id: string): CanvasInset | undefined {
    return this.#parts.get(id);
  }

  /**
   * Hears every change; answers the function that stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/**
 * The canvas less the parts along its edges: a part on the left moves the safe area's left edge
 * to its right side, and so on. Parts that float are not taken off here; the toolbar slides away
 * from them instead. A viewport that cannot be measured gives an empty area.
 */
export function safeArea(
  viewport: { readonly width: number; readonly height: number },
  insets: readonly CanvasInset[],
): Rect {
  const width = Number.isFinite(viewport.width) ? Math.max(0, viewport.width) : 0;
  const height = Number.isFinite(viewport.height) ? Math.max(0, viewport.height) : 0;
  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;
  for (const inset of insets) {
    if (!usableRect(inset.rect)) continue;
    const rect = inset.rect;
    if (inset.edge === "left") left = Math.max(left, rect.x + rect.w);
    if (inset.edge === "right") right = Math.min(right, rect.x);
    if (inset.edge === "top") top = Math.max(top, rect.y + rect.h);
    if (inset.edge === "bottom") bottom = Math.min(bottom, rect.y);
  }
  return { x: left, y: top, w: Math.max(0, right - left), h: Math.max(0, bottom - top) };
}

/**
 * How far a panel that rests on the canvas's foot must rise to clear a part along the foot, in
 * pixels: the distance from the foot to the part's top when the part is a short one reaching the
 * foot (the chat's ask bar), else 0. A tall part (a docked column) is a side, not a floor, and a
 * part not at the foot is not in the way.
 */
export function riseAboveFoot(
  canvasHeight: number,
  part: CanvasInset | undefined,
): number {
  if (part === undefined || !usableRect(part.rect) || !Number.isFinite(canvasHeight)) return 0;
  const { rect } = part;
  const reachesFoot = rect.y + rect.h >= canvasHeight - CORNER_ZONE * 2;
  const short = rect.h <= canvasHeight / 3;
  return reachesFoot && short ? Math.max(0, canvasHeight - rect.y) : 0;
}

/**
 * How far above the canvas's foot a part may rest and still be at its bottom corner, in pixels:
 * `chrome-inset` 8 with room for a rounded edge and a border.
 */
export const CORNER_ZONE = 16;

/**
 * How far the floating parts at the canvas's bottom end corner (the zoom card and its minimap) reach
 * in from the canvas's right edge, in pixels, or 0 where none is there. A part is at the corner
 * when it floats (no edge), rests within `CORNER_ZONE` of the canvas's foot and starts in the
 * canvas's right half; what is not finite or has no area is left out. A layer centered along the
 * bottom (the chat's bar) keeps left of this reach so it never covers the zoom controls.
 */
export function footEndReach(
  viewport: { readonly width: number; readonly height: number },
  insets: readonly CanvasInset[],
): number {
  const { width, height } = viewport;
  if (![width, height].every(Number.isFinite) || width <= 0 || height <= 0) return 0;
  let reach = 0;
  for (const { rect, edge } of insets) {
    if (edge !== "none" || !usableRect(rect) || rect.w <= 0 || rect.h <= 0) continue;
    if (height - (rect.y + rect.h) > CORNER_ZONE || rect.x < width / 2) continue;
    reach = Math.max(reach, width - rect.x);
  }
  return reach;
}

/**
 * What the zoom to read needs of a scene: the size of its canvas, and the zoom itself, which keeps
 * the block inside the room it is given.
 */
export interface ReadingScene {
  readonly viewport: { readonly width: number; readonly height: number };
  readable(id: string, textSize: number, room?: Rect): void;
}

/**
 * Brings an edit's text on block `id` to a size it can be read, keeping the block inside the
 * canvas less the parts along its edges (#1577), so the zoom never leaves the editor under the
 * tool rail or a panel. With no insets the whole canvas is the room; with no scene nothing moves.
 */
export function readClearOfChrome(
  scene: ReadingScene | null | undefined,
  insets: CanvasInsets | undefined,
  id: string,
  textSize: number,
): void {
  if (scene === null || scene === undefined) return;
  scene.readable(id, textSize, safeArea(scene.viewport, insets?.list() ?? []));
}

/**
 * The least room, in pixels across and high, a floating part may leave when the fit steps round it:
 * a part that would leave less (a small window, a card wider than the board) is left to cover what
 * it covers, since a room too small to frame anything in is worse than a corner under a card.
 */
export const LEAST_FIT_ROOM = 160;

/**
 * Whether two rectangles share any area.
 */
function sharesArea(one: Rect, other: Rect): boolean {
  return one.x < other.x + other.w && other.x < one.x + one.w && one.y < other.y + other.h &&
    other.y < one.y + one.h;
}

/**
 * The rooms `room` leaves when every floating part that covers some of it is stepped round
 * (#3978): the zoom card with its minimap, the board's name, the banners. A part in the way gives
 * the room's side above it, below it, left of it and right of it, each at least `LEAST_FIT_ROOM`
 * across and high; the next part cuts each of those in turn, and a room that lies inside another is
 * dropped. The result is the largest first. A part that does not touch a room, has no area or is
 * not finite changes nothing, and a part that no side of a room could clear (a small window, a
 * card wider than the board) is left to cover what it covers. Parts along an edge are not here:
 * `safeArea` took them off already. The fit tries each room and keeps the one that shows its
 * content largest (`fitCamera`), so a wide grid is not narrowed to make room under a card it
 * would clear by height, nor a tall one the other way.
 */
export function roomsClearOfFloating(room: Rect, insets: readonly CanvasInset[]): Rect[] {
  const floating = floatingRects(insets).sort((one, other) => other.w * other.h - one.w * one.h);
  let rooms: Rect[] = [room];
  for (const part of floating) {
    rooms = rooms.flatMap((kept) => sidesClearOf(kept, part));
    rooms = withoutContained(rooms);
  }
  return rooms.sort((one, other) => other.w * other.h - one.w * one.h);
}

/**
 * The rectangles of the parts that float over the canvas (edge `none`): the zoom card with its
 * minimap, the board's name, the chat's bar, the banners. A part that is not finite or has no
 * area is left out. Parts along an edge are not here: `safeArea` takes them off.
 */
export function floatingRects(insets: readonly CanvasInset[]): Rect[] {
  return insets.filter((inset) =>
    inset.edge === "none" && usableRect(inset.rect) && inset.rect.w > 0 && inset.rect.h > 0 &&
    Number.isFinite(inset.rect.x + inset.rect.w) && Number.isFinite(inset.rect.y + inset.rect.h)
  ).map((inset) => inset.rect);
}

/**
 * The sides of `room` that clear `part`: `room` itself when the part does not touch it or no side
 * is big enough, else the sides of it above, below, left and right of the part that are at least
 * `LEAST_FIT_ROOM` across and high.
 */
function sidesClearOf(room: Rect, part: Rect): Rect[] {
  if (!sharesArea(room, part)) return [room];
  const right = room.x + room.w;
  const bottom = room.y + room.h;
  const sides = [
    { x: room.x, y: room.y, w: room.w, h: part.y - room.y },
    { x: room.x, y: part.y + part.h, w: room.w, h: bottom - (part.y + part.h) },
    { x: room.x, y: room.y, w: part.x - room.x, h: room.h },
    { x: part.x + part.w, y: room.y, w: right - (part.x + part.w), h: room.h },
  ].filter((side) => side.w >= LEAST_FIT_ROOM && side.h >= LEAST_FIT_ROOM);
  return sides.length === 0 ? [room] : sides;
}

/**
 * `rooms` less every room that lies wholly inside another (or repeats one).
 */
function withoutContained(rooms: readonly Rect[]): Rect[] {
  return rooms.filter((room, index) =>
    !rooms.some((other, at) =>
      at !== index && other.x <= room.x && other.y <= room.y &&
      other.x + other.w >= room.x + room.w && other.y + other.h >= room.y + room.h &&
      (at < index || other.w * other.h > room.w * room.h)
    )
  );
}

/**
 * `room` less every floating part that covers some of it, as the one room with the most area
 * (the largest of `roomsClearOfFloating`).
 */
export function roomClearOfFloating(room: Rect, insets: readonly CanvasInset[]): Rect {
  return roomsClearOfFloating(room, insets)[0] ?? room;
}

/**
 * The room a camera move that frames content gives it (design specification §4.18.8, #1705): the
 * canvas less the parts along its edges, in the canvas's own pixels, so a fit, a zoom to the
 * selection or a link's glide never leaves a block, or its header, under the rail or a panel.
 */
export function fitRoom(scene: ReadingScene, insets: CanvasInsets): Rect {
  return safeArea(scene.viewport, insets.list());
}

/**
 * The rooms a fit may frame its content in (#3978): the room of `fitRoom` stepped round every
 * floating part, each way round it that leaves room (`roomsClearOfFloating`). The scene frames the
 * content in the one that shows it largest, so the last stickies are not under the minimap and a
 * hidden minimap, which registers nothing, gives its space back.
 */
export function fitRooms(scene: ReadingScene, insets: CanvasInsets): Rect[] {
  const list = insets.list();
  return roomsClearOfFloating(safeArea(scene.viewport, list), list);
}
