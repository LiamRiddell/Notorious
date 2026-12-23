/**
 * @module
 * Where a block made with no press point goes (a key, the add menu, the rail's Enter, a board
 * link made from More blocks): a place that is wholly in view, clear of every part that floats
 * over the board (the tool rail, the board's name, the chat's bar, the zoom card, the minimap, the
 * banners) and clear of the cards already there, right of the last block first, then below it
 * (#4086). The room is the canvas less the parts along its edges (`safeArea`); the floating parts
 * are obstacles inside it. When nothing in view is free the block goes to the nearest free spot
 * outside it (`freeSpot`) and the view follows it, which `cameraShowing` works out.
 *
 * ```mermaid
 * flowchart TD
 *   START["No press point"] --> BESIDE{"A selection or a last block?"}
 *   BESIDE -->|"yes"| TIER1["Right of it, below it, above, left of it:<br/>each wholly in the room, clear of parts and cards"]
 *   BESIDE -->|"no"| MIDDLE["The middle of the room, then the same steps round it"]
 *   TIER1 -->|"none free"| SCAN["Every place of the room, row by row from its top start"]
 *   MIDDLE -->|"none free"| SCAN
 *   SCAN -->|"none free"| OUT["Nearest free spot outside; the view follows it"]
 * ```
 */
import type { Camera, Point, Rect, SceneBlock } from "@notorious/canvas";
import { blockDefinition, type BlockKind } from "@notorious/model/blocks";
import { type AddPlacement, clearOfCards, placedSize } from "./edits.ts";
import { FREE_GAP, type FreeBox, freeSpot, meets } from "./freeSpot.ts";

/**
 * How far a block is kept from the room's edge and from every floating part, in screen pixels, so
 * its outline and corner handles are whole in view.
 */
export const PLACE_MARGIN = 16;

/**
 * The most steps out from the starting place the search takes along one line.
 */
const MOST_STEPS = 64;

/**
 * What the placement reads of the board on screen: the camera, the room the canvas leaves after
 * the parts along its edges, and the parts that float inside it; both in the canvas's own pixels.
 */
export interface ClearView {
  readonly camera: Camera;
  readonly room: Rect;
  readonly parts: readonly Rect[];
}

/**
 * Where a block was placed: its box on the board, and whether the box is wholly in view and clear
 * of the floating parts. A box that is not in view asks the view to follow it.
 */
export interface ClearPlace {
  readonly box: FreeBox;
  readonly inView: boolean;
}

/**
 * Whether a view can be placed in: a camera with a zoom above zero, every number finite and a room
 * with an area.
 */
export function usableView(view: ClearView | null | undefined): view is ClearView {
  if (view === null || view === undefined) return false;
  const { camera, room } = view;
  return [camera.x, camera.y, camera.zoom, room.x, room.y, room.w, room.h].every(Number.isFinite) &&
    camera.zoom > 0 && room.w > 0 && room.h > 0;
}

/**
 * A rectangle in the canvas's pixels as a box on the board, grown by `grow` pixels on every side
 * (a negative number shrinks it).
 */
function onBoard(camera: Camera, rect: Rect, grow = 0): FreeBox {
  const { x, y, zoom } = camera;
  return {
    x: x + (rect.x - grow) / zoom,
    y: y + (rect.y - grow) / zoom,
    w: (rect.w + 2 * grow) / zoom,
    h: (rect.h + 2 * grow) / zoom,
  };
}

/**
 * The room a block may be placed in, on the board: the canvas less the parts along its edges, held
 * `PLACE_MARGIN` pixels in. A room too small to hold the margin has no area.
 */
function placingRoom(view: ClearView): FreeBox {
  return onBoard(view.camera, view.room, -PLACE_MARGIN);
}

/**
 * The floating parts on the board, each grown by `PLACE_MARGIN` pixels, the ones that are
 * finite and have an area.
 */
function placingParts(view: ClearView): FreeBox[] {
  return view.parts.filter((part) =>
    [part.x, part.y, part.w, part.h].every(Number.isFinite) && part.w > 0 && part.h > 0
  ).map((part) => onBoard(view.camera, part, PLACE_MARGIN));
}

/**
 * The box round the blocks of `ids` that are on the board with a position and a size, or null
 * when there are none: what a block with no press point goes beside. The blocks inside a frame
 * count as themselves; a block that is not finite is left out.
 */
export function besideBox(
  blocks: readonly (FreeBox & { readonly id: string })[],
  ids: readonly string[],
): FreeBox | null {
  const wanted = new Set(ids);
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const block of blocks) {
    if (!wanted.has(block.id) || ![block.x, block.y, block.w, block.h].every(Number.isFinite)) {
      continue;
    }
    if (!(block.w > 0 && block.h > 0)) continue;
    left = Math.min(left, block.x);
    top = Math.min(top, block.y);
    right = Math.max(right, block.x + block.w);
    bottom = Math.max(bottom, block.y + block.h);
  }
  return right < left ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

/**
 * Whether `inner` lies wholly inside `outer`.
 */
function inside(outer: FreeBox, inner: FreeBox): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h;
}

/**
 * The cards that could stand in the way, held by the cell of the board they start in so a place is
 * checked against the few near it and not the whole board. A card wider than a few cells is kept
 * apart and read every time.
 */
class CardCells {
  readonly #cells = new Map<string, FreeBox[]>();
  readonly #large: FreeBox[] = [];
  readonly #cell: { readonly w: number; readonly h: number };

  constructor(cards: readonly FreeBox[], cell: { readonly w: number; readonly h: number }) {
    this.#cell = cell;
    for (const card of cards) {
      const columns = this.#span(card.x - FREE_GAP, card.x + card.w + FREE_GAP, cell.w);
      const rows = this.#span(card.y - FREE_GAP, card.y + card.h + FREE_GAP, cell.h);
      if ((columns[1] - columns[0] + 1) * (rows[1] - rows[0] + 1) > 16) {
        this.#large.push(card);
        continue;
      }
      for (let column = columns[0]; column <= columns[1]; column++) {
        for (let row = rows[0]; row <= rows[1]; row++) {
          const key = `${column},${row}`;
          const held = this.#cells.get(key);
          if (held === undefined) this.#cells.set(key, [card]);
          else held.push(card);
        }
      }
    }
  }

  /**
   * The first and last cell a stretch from `from` to `to` reaches, in cells of `size`.
   */
  #span(from: number, to: number, size: number): [number, number] {
    return [Math.floor(from / size), Math.floor(to / size)];
  }

  /**
   * Whether `box`, with the gap kept round it, meets any card.
   */
  meets(box: FreeBox): boolean {
    if (this.#large.some((card) => meets(card, box, FREE_GAP))) return true;
    const columns = this.#span(box.x - FREE_GAP, box.x + box.w + FREE_GAP, this.#cell.w);
    const rows = this.#span(box.y - FREE_GAP, box.y + box.h + FREE_GAP, this.#cell.h);
    for (let column = columns[0]; column <= columns[1]; column++) {
      for (let row = rows[0]; row <= rows[1]; row++) {
        if (this.#cells.get(`${column},${row}`)?.some((card) => meets(card, box, FREE_GAP))) {
          return true;
        }
      }
    }
    return false;
  }
}

/**
 * The card of `cards` that `box` meets, with the gap kept, nearest to its middle, or undefined
 * when it meets none.
 */
function cardAt(cards: readonly FreeBox[], box: FreeBox): FreeBox | undefined {
  const middle = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  const distance = (card: FreeBox) =>
    Math.hypot(card.x + card.w / 2 - middle.x, card.y + card.h / 2 - middle.y);
  let nearest: FreeBox | undefined;
  for (const card of cards) {
    if (
      meets(card, box, FREE_GAP) && (nearest === undefined || distance(card) < distance(nearest))
    ) {
      nearest = card;
    }
  }
  return nearest;
}

/**
 * The places round `base` a block of `size` is tried at, nearest in the order a person reads:
 * right of it, then below it (under it first, then to the right and left of that), then above
 * it, then left of it. With `startAt` the place level with `base` itself comes first.
 */
function* placesRound(
  base: FreeBox,
  size: { readonly w: number; readonly h: number },
  room: FreeBox,
  startAt: boolean,
): Generator<FreeBox> {
  const stepX = size.w + FREE_GAP;
  const stepY = size.h + FREE_GAP;
  const columns = Math.max(1, Math.min(MOST_STEPS, Math.ceil(room.w / stepX) + 1));
  const rows = Math.max(1, Math.min(MOST_STEPS, Math.ceil(room.h / stepY) + 1));
  // Column 0 and row 0 are level with the base; positive ones run right and down from its edges.
  const across = (column: number) =>
    column === 0
      ? base.x + (base.w - size.w) / 2
      : column > 0
      ? base.x + base.w + FREE_GAP + (column - 1) * stepX
      : base.x - FREE_GAP - size.w + (column + 1) * stepX;
  const down = (row: number) =>
    row === 0
      ? base.y + (base.h - size.h) / 2
      : row > 0
      ? base.y + base.h + FREE_GAP + (row - 1) * stepY
      : base.y - FREE_GAP - size.h + (row + 1) * stepY;
  const at = (column: number, row: number): FreeBox => ({
    x: Math.round(across(column)),
    y: Math.round(down(row)),
    w: size.w,
    h: size.h,
  });
  if (startAt) yield at(0, 0);
  for (let column = 1; column <= columns; column++) yield at(column, 0);
  for (const row of [...rangeOf(1, rows), ...rangeOf(-1, -rows)]) {
    yield at(0, row);
    for (let step = 1; step <= columns; step++) {
      yield at(step, row);
      yield at(-step, row);
    }
  }
  for (let column = -1; column >= -columns; column--) yield at(column, 0);
}

/**
 * The whole numbers from `from` to `to`, counting up or down.
 */
function rangeOf(from: number, to: number): number[] {
  const step = from <= to ? 1 : -1;
  const numbers: number[] = [];
  for (let value = from; value !== to + step; value += step) numbers.push(value);
  return numbers;
}

/**
 * The most cards whose edges the places of `placesAtEdges` are taken from.
 */
const MOST_EDGES = 24;

/**
 * The places of `room` a block of `size` could rest against: flush with the room's edges and with
 * the edges of the nearest `cards` (the gap kept) and of the floating `parts`, nearest to `base`
 * first, the right before the left and below before above where alike. Every free place the
 * grid of `placesOfRoom` would miss, because the blocks already there are not on its steps, is
 * one of these.
 */
function placesAtEdges(
  room: FreeBox,
  size: { readonly w: number; readonly h: number },
  parts: readonly FreeBox[],
  cards: readonly FreeBox[],
  base: FreeBox,
): FreeBox[] {
  const middle = { x: base.x + base.w / 2, y: base.y + base.h / 2 };
  const distance = (card: FreeBox) =>
    Math.hypot(card.x + card.w / 2 - middle.x, card.y + card.h / 2 - middle.y);
  const nearest = [...cards].sort((one, other) => distance(one) - distance(other))
    .slice(0, MOST_EDGES);
  // After an edge the block starts at it, rounded up; before one it ends at it, rounded down.
  const xs = new Set([Math.ceil(room.x), Math.floor(room.x + room.w - size.w)]);
  const ys = new Set([Math.ceil(room.y), Math.floor(room.y + room.h - size.h)]);
  for (const card of nearest) {
    xs.add(Math.ceil(card.x + card.w + FREE_GAP)).add(Math.floor(card.x - FREE_GAP - size.w));
    ys.add(Math.ceil(card.y + card.h + FREE_GAP)).add(Math.floor(card.y - FREE_GAP - size.h));
    xs.add(Math.round(card.x));
    ys.add(Math.round(card.y));
  }
  for (const part of parts) {
    xs.add(Math.ceil(part.x + part.w)).add(Math.floor(part.x - size.w));
    ys.add(Math.ceil(part.y + part.h)).add(Math.floor(part.y - size.h));
  }
  const places: FreeBox[] = [];
  for (const x of xs) {
    for (const y of ys) places.push({ x, y, w: size.w, h: size.h });
  }
  return places.filter((box) => inside(room, box)).sort((one, other) =>
    distance(one) - distance(other) || other.x - one.x || other.y - one.y
  );
}

/**
 * Every place of `room` a block of `size` fits, row by row from its top start, a step of the
 * block's size and the gap apart: the last resort inside the view on a crowded board, where the
 * nearest cards' edges are not the whole picture.
 */
function* placesOfRoom(
  room: FreeBox,
  size: { readonly w: number; readonly h: number },
): Generator<FreeBox> {
  const stepX = size.w + FREE_GAP;
  const stepY = size.h + FREE_GAP;
  for (let row = 0; row < MOST_STEPS; row++) {
    const y = Math.round(room.y + row * stepY);
    if (y + size.h > room.y + room.h) return;
    for (let column = 0; column < MOST_STEPS; column++) {
      const x = Math.round(room.x + column * stepX);
      if (x + size.w > room.x + room.w) break;
      yield { x, y, w: size.w, h: size.h };
    }
  }
}

/**
 * Places a block of `size` in `view`: wholly inside the room, clear of every floating part and,
 * with `FREE_GAP` kept, of every one of `cards`. It goes right of `beside` first, then under it,
 * then above it, then left of it; with no `beside` it starts at the middle of the room and steps
 * round that. Failing every one it takes the free place nearest to it that rests against the room's
 * edges, the cards' or the parts', and then the first place of the room, row by row, that is free.
 * With none free in view it takes the nearest free spot outside it, `inView` false, and asks the
 * view to follow. Null when the view or the size cannot be placed in, which the caller answers as
 * it did before.
 */
export function placeClear(
  size: { readonly w: number; readonly h: number },
  view: ClearView,
  cards: readonly FreeBox[],
  beside: FreeBox | null,
): ClearPlace | null {
  if (!usableView(view) || !(size.w > 0 && size.h > 0) || !Number.isFinite(size.w + size.h)) {
    return null;
  }
  const room = placingRoom(view);
  const parts = placingParts(view);
  // Only the cards that reach the room can stand in the way.
  const near = cards.filter((card) =>
    [card.x, card.y, card.w, card.h].every(Number.isFinite) && card.w > 0 && card.h > 0 &&
    meets(card, room, FREE_GAP)
  );
  const cells = new CardCells(near, { w: size.w + FREE_GAP, h: size.h + FREE_GAP });
  // A place is free when it is inside the room, off every part and the gap away from every card.
  const free = (box: FreeBox) =>
    inside(room, box) && !parts.some((part) => meets(part, box, 0)) && !cells.meets(box);
  // With nothing to go beside, the steps start from the middle of the room.
  const middle: FreeBox = {
    x: room.x + (room.w - size.w) / 2,
    y: room.y + (room.h - size.h) / 2,
    w: size.w,
    h: size.h,
  };
  // With no block to go beside, the card that holds the middle is the one to go beside; with none
  // there, the middle itself is the first place tried.
  const base = beside !== null && Number.isFinite(beside.x + beside.y + beside.w + beside.h)
    ? beside
    : cardAt(near, middle) ?? middle;
  const startAt = base === middle;
  // First beside the base, then against the edges nearest to it, then on the room's own grid.
  for (const box of placesRound(base, size, room, startAt)) if (free(box)) return fitted(box, true);
  for (const box of placesAtEdges(room, size, parts, near, base)) {
    if (free(box)) return fitted(box, true);
  }
  for (const box of placesOfRoom(room, size)) if (free(box)) return fitted(box, true);
  // Nothing in view is free: the nearest free spot on the board, which the view then follows.
  const spot = freeSpot(
    { x: base.x + base.w / 2, y: base.y + base.h / 2 },
    size,
    cards.filter((card) => [card.x, card.y, card.w, card.h].every(Number.isFinite)),
  );
  const box = {
    x: Math.round(spot.x - size.w / 2),
    y: Math.round(spot.y - size.h / 2),
    w: size.w,
    h: size.h,
  };
  return fitted(box, free(box));
}

/**
 * A place with whether it is in view.
 */
function fitted(box: FreeBox, inView: boolean): ClearPlace {
  return { box, inView };
}

/**
 * The camera that shows `box` in the middle of the view's room at the zoom it has, or null when
 * the view cannot be placed in or the box has no position. The view follows a block placed out of
 * it with this.
 */
export function cameraShowing(box: FreeBox, view: ClearView): Camera | null {
  if (!usableView(view) || ![box.x, box.y, box.w, box.h].every(Number.isFinite)) return null;
  const { camera, room } = view;
  const middle = {
    x: room.x + room.w / 2,
    y: room.y + room.h / 2,
  };
  return {
    x: box.x + box.w / 2 - middle.x / camera.zoom,
    y: box.y + box.h / 2 - middle.y / camera.zoom,
    zoom: camera.zoom,
  };
}

/**
 * The middle of the view's room on the board: where a block with no size to place yet is
 * centered, clear of the rail and the panels along the edges.
 */
export function roomMiddle(view: ClearView): Point | null {
  if (!usableView(view)) return null;
  const { camera, room } = view;
  return {
    x: camera.x + (room.x + room.w / 2) / camera.zoom,
    y: camera.y + (room.y + room.h / 2) / camera.zoom,
  };
}

/**
 * Where a block of `kind` with no press point goes: the point it is placed at (its placement's
 * origin on the point, as `addBlock` reads it), and whether the view should follow it. A card is
 * placed by `placeClear`; any other kind (a frame, a line, a drawing) is centered in the room, as
 * it was in the middle of the view, taking in or crossing what is there; without a usable view
 * every kind goes where `clearOfCards` puts it from `middle`.
 */
export function placeWithoutPoint(
  kind: BlockKind,
  blocks: readonly SceneBlock[],
  placement: AddPlacement,
  view: ClearView | null,
  beside: FreeBox | null,
  middle: Point,
): { readonly point: Point; readonly follow: boolean } {
  const definition = blockDefinition(kind);
  const room = view === null ? null : roomMiddle(view);
  if (definition === undefined || view === null || room === null) {
    return { point: clearOfCards(kind, middle, blocks, placement), follow: false };
  }
  if (definition.layer !== "card") return { point: room, follow: false };
  const size = placedSize(definition, placement);
  const origin = placement.origin ?? { x: size.w / 2, y: size.h / 2 };
  const cards = blocks.filter((block) => blockDefinition(block.kind)?.layer === "card");
  const placed = placeClear(size, view, cards, beside);
  if (placed === null) {
    return { point: clearOfCards(kind, middle, blocks, placement), follow: false };
  }
  return {
    point: { x: placed.box.x + origin.x, y: placed.box.y + origin.y },
    follow: !placed.inView,
  };
}
