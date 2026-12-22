/**
 * @module
 * The board drawn far out (#159): below FAR_ZOOM every block is a plain tile in its fill, and
 * the scene draws them not as one Pixi object a block but as a few Graphics a square of the
 * board (TILE board units a side), each holding the far drawing of every block whose top left
 * corner is in it, frames first and then cards, each in stacking order. A zoom or a pan far out
 * then changes which squares show, a handful of objects, instead of which of 10,000 blocks do,
 * which made Pixi gather its draw list again every frame. Every square's Graphics is batched,
 * so the whole board draws in a few draw calls. The scene says which blocks changed since the
 * last frame, and only the squares they were drawn in or move into are looked at again; such a
 * square is drawn again only when the blocks it holds are not the very ones it drew, where it
 * drew them. The blocks a gesture moves are drawn
 * in a Graphics of their own over every square, so a drag redraws one small drawing a frame and
 * a dragged block is never under another square's blocks.
 *
 * ```mermaid
 * flowchart LR
 *   ZOOM{"zoom under FAR_ZOOM?"} -->|"yes"| TILES["FarTiles: a Graphics a square, batched"]
 *   ZOOM -->|"no"| SPRITES["BlockSprite a block, culled"]
 *   TILES --> MOVING["moving blocks, one Graphics on top"]
 * ```
 */
import { turns } from "@notorious/model/blocks";
import { Container, Graphics } from "pixi.js";
import type { BlockDrawing } from "./blocks/drawing.ts";
import { drawable, type SceneBlock } from "./blockSprite/spriteTypes.ts";
import type { Rect } from "./camera.ts";
import { sameClip } from "./frameClip.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * The side of one square of the board, in board units.
 */
export const FAR_TILE = 4_096;

/**
 * How long one frame spends drawing squares, in milliseconds: at least one square a frame is
 * drawn, the nearest the middle of the screen first, and the rest wait for later frames, so
 * the first time the whole board is far out it fills in over a few frames instead of stalling.
 */
export const FILL_MS = 4;

/**
 * How one block is drawn far out: the block as shown, the rectangle it is drawn in, its kind's
 * drawing, its layer (0 for frames, 1 for cards) and where it stacks.
 */
export interface FarBlock {
  readonly block: SceneBlock;
  readonly rect: Rect;
  readonly drawing: BlockDrawing;
  readonly layer: number;
  readonly stack: number;
  /**
   * The part of the block the frames clipping it leave (#134): far out a block is a plain shape,
   * so it is drawn in that part alone. Absent when it shows whole.
   */
  readonly clip?: Rect;
}

/**
 * Where the far tiles read the board: the blocks meeting an area, and how each is drawn, or null
 * for a block drawn elsewhere (the one being edited, which its editor draws) or not at all.
 */
export interface FarSource {
  blocksIn(area: Rect): Iterable<string>;
  farBlock(id: string): FarBlock | null;
  /**
   * The blocks a gesture moves now, drawn on top; empty when none moves.
   */
  moving(): readonly FarBlock[];
}

/**
 * One square's drawings and what they were drawn from.
 */
interface Tile {
  readonly frames: Graphics;
  readonly cards: Graphics;
  drawn: readonly FarBlock[];
  theme: SceneTheme | null;
  shown: boolean;
  /**
   * Whether a block it holds, or one moving into it, changed since it was drawn.
   */
  stale: boolean;
}

/**
 * The key of the square a rectangle's top left corner is in.
 */
export function tileKey(rect: Rect): string {
  const column = Number.isFinite(rect.x) ? Math.floor(rect.x / FAR_TILE) : 0;
  const row = Number.isFinite(rect.y) ? Math.floor(rect.y / FAR_TILE) : 0;
  return `${column},${row}`;
}

/**
 * The squares an area covers, as their column and row.
 */
export function tilesCovering(area: Rect): { column: number; row: number }[] {
  const numbers = [area.x, area.y, area.w, area.h];
  if (!numbers.every(Number.isFinite) || area.w < 0 || area.h < 0) return [];
  const first = { column: Math.floor(area.x / FAR_TILE), row: Math.floor(area.y / FAR_TILE) };
  const last = {
    column: Math.floor((area.x + area.w) / FAR_TILE),
    row: Math.floor((area.y + area.h) / FAR_TILE),
  };
  // A view so wide it would cover more squares than any board holds is refused.
  if ((last.column - first.column + 1) * (last.row - first.row + 1) > 65_536) return [];
  const covered: { column: number; row: number }[] = [];
  for (let row = first.row; row <= last.row; row++) {
    for (let column = first.column; column <= last.column; column++) {
      covered.push({ column, row });
    }
  }
  return covered;
}

/**
 * How far a square's middle is from a point, squared, in board units.
 */
function distance(tile: { column: number; row: number }, point: { x: number; y: number }): number {
  const x = (tile.column + 0.5) * FAR_TILE - point.x;
  const y = (tile.row + 0.5) * FAR_TILE - point.y;
  return x * x + y * y;
}

/**
 * Whether a block's top left corner is in a square, so each block is drawn in one square only.
 */
export function ownedBy(rect: Rect, column: number, row: number): boolean {
  return Math.floor(rect.x / FAR_TILE) === column && Math.floor(rect.y / FAR_TILE) === row;
}

/**
 * Whether two lists of far blocks draw the same: the same blocks, at the same places and sizes,
 * in the same order.
 */
export function sameFarBlocks(one: readonly FarBlock[], other: readonly FarBlock[]): boolean {
  if (one.length !== other.length) return false;
  for (let index = 0; index < one.length; index++) {
    const first = one[index];
    const second = other[index];
    if (
      first === undefined || second === undefined || first.block !== second.block ||
      first.drawing !== second.drawing || first.rect.x !== second.rect.x ||
      first.rect.y !== second.rect.y || first.rect.w !== second.rect.w ||
      first.rect.h !== second.rect.h || !sameClip(first.clip, second.clip)
    ) return false;
  }
  return true;
}

/**
 * Draws far blocks into a Graphics, each moved to its place.
 */
function drawFar(graphics: Graphics, blocks: readonly FarBlock[], theme: SceneTheme): void {
  graphics.clear();
  // Each rectangle is the one the block is drawn in (a folded card's header, a measured card's
  // height), so it is the height drawn.
  for (const { block, rect: whole, drawing, clip } of blocks) {
    const rect = clip ?? whole;
    const placed = { ...block, x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    if (!drawable(placed, rect.h)) continue;
    // A turned block turns about its middle (ADR-0104); one a frame clips is drawn upright.
    const degrees = clip === undefined || clip === null ? block.rotation : undefined;
    if (turns(degrees)) {
      const radians = (degrees * Math.PI) / 180;
      const cos = Math.cos(radians);
      const sin = Math.sin(radians);
      const middle = { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 };
      const x = middle.x - (cos * rect.w / 2 - sin * rect.h / 2);
      const y = middle.y - (sin * rect.w / 2 + cos * rect.h / 2);
      graphics.setTransform(cos, sin, -sin, cos, x, y);
    } else {
      graphics.setTransform(1, 0, 0, 1, rect.x, rect.y);
    }
    drawing.drawShape(graphics, placed, rect.h, theme, true);
  }
  graphics.resetTransform();
}

/**
 * The board's blocks far out, a square at a time.
 */
export class FarTiles {
  readonly container = new Container();
  readonly #frames = new Container();
  readonly #cards = new Container();
  readonly #moving = new Graphics();
  readonly #tiles = new Map<string, Tile>();
  /**
   * The square each block was last drawn in.
   */
  readonly #owner = new Map<string, string>();
  #movingDrawn: readonly FarBlock[] = [];
  #movingTheme: SceneTheme | null = null;
  /**
   * How many squares were drawn so far, for tests.
   */
  #drawnTiles = 0;

  constructor() {
    this.#moving.context.batchMode = "batch";
    this.container.addChild(this.#frames, this.#cards, this.#moving);
  }

  /**
   * Shows the squares meeting `view` and hides the rest. `touched` are the blocks that changed
   * since the last call: each square one of them was drawn in or now belongs in is looked at
   * again, when it shows, as is each square a block starts or stops moving in. Answers whether
   * some square in view is still to be drawn, on a later frame. `now` reads the clock.
   */
  show(
    view: Rect,
    source: FarSource,
    theme: SceneTheme,
    touched: Iterable<string>,
    now: () => number = () => performance.now(),
  ): boolean {
    this.container.visible = true;
    // A block that starts or stops moving leaves or joins its square.
    const moving = source.moving();
    const before = new Set(this.#movingDrawn.map((far) => far.block.id));
    const after = new Set(moving.map((far) => far.block.id));
    for (const id of before) if (!after.has(id)) this.#touch(id, source);
    for (const id of after) if (!before.has(id)) this.#touch(id, source);
    for (const id of touched) this.#touch(id, source);
    // The squares in view, nearest the middle first, each drawn while the frame has time.
    const wanted = new Set<string>();
    const middle = { x: view.x + view.w / 2, y: view.y + view.h / 2 };
    const covered = tilesCovering(view).sort((one, other) =>
      distance(one, middle) - distance(other, middle)
    );
    const deadline = now() + FILL_MS;
    let filled = 0;
    let owed = false;
    for (const { column, row } of covered) {
      const key = `${column},${row}`;
      wanted.add(key);
      const tile = this.#tiles.get(key) ?? this.#tile(key);
      if (tile.stale || tile.theme !== theme) {
        if (filled > 0 && now() > deadline) owed = true;
        else {
          this.#fill(tile, column, row, source, theme);
          filled++;
        }
      }
      this.#setShown(tile, true);
    }
    for (const [key, tile] of this.#tiles) if (!wanted.has(key)) this.#setShown(tile, false);
    // The moving blocks, over every square.
    if (!sameFarBlocks(moving, this.#movingDrawn) || this.#movingTheme !== theme) {
      drawFar(this.#moving, moving, theme);
      this.#movingDrawn = moving;
      this.#movingTheme = theme;
    }
    return owed;
  }

  /**
   * Marks the square a block was drawn in, and the one it now belongs in, to be looked at again.
   */
  #touch(id: string, source: FarSource): void {
    const was = this.#owner.get(id);
    if (was !== undefined) {
      const tile = this.#tiles.get(was);
      if (tile !== undefined) tile.stale = true;
    }
    const far = source.farBlock(id);
    if (far === null) return;
    const tile = this.#tiles.get(tileKey(far.rect));
    if (tile !== undefined) tile.stale = true;
  }

  /**
   * Hides every square, keeping them for the next time the board is far out.
   */
  hide(): void {
    this.container.visible = false;
  }

  /**
   * Lets go of every square.
   */
  clear(): void {
    for (const tile of this.#tiles.values()) {
      tile.frames.destroy();
      tile.cards.destroy();
    }
    this.#tiles.clear();
    this.#owner.clear();
    this.#moving.clear();
    this.#movingDrawn = [];
  }

  /**
   * How many squares were drawn so far.
   */
  get drawnTiles(): number {
    return this.#drawnTiles;
  }

  /**
   * How many squares are kept.
   */
  get tiles(): number {
    return this.#tiles.size;
  }

  /**
   * A new square's two Graphics, batched, frames under cards.
   */
  #tile(key: string): Tile {
    const tile: Tile = {
      frames: new Graphics(),
      cards: new Graphics(),
      drawn: [],
      theme: null,
      shown: true,
      stale: true,
    };
    tile.frames.context.batchMode = "batch";
    tile.cards.context.batchMode = "batch";
    this.#frames.addChild(tile.frames);
    this.#cards.addChild(tile.cards);
    this.#tiles.set(key, tile);
    return tile;
  }

  /**
   * Draws a square again when the blocks it holds changed.
   */
  #fill(tile: Tile, column: number, row: number, source: FarSource, theme: SceneTheme): void {
    const area = { x: column * FAR_TILE, y: row * FAR_TILE, w: FAR_TILE, h: FAR_TILE };
    const held: FarBlock[] = [];
    for (const id of source.blocksIn(area)) {
      const far = source.farBlock(id);
      if (far !== null && ownedBy(far.rect, column, row)) held.push(far);
    }
    held.sort((one, other) => one.layer - other.layer || one.stack - other.stack);
    tile.stale = false;
    const key = `${column},${row}`;
    for (const far of tile.drawn) {
      if (this.#owner.get(far.block.id) === key) this.#owner.delete(far.block.id);
    }
    for (const far of held) this.#owner.set(far.block.id, key);
    if (tile.theme === theme && sameFarBlocks(held, tile.drawn)) return;
    drawFar(tile.frames, held.filter((far) => far.layer === 0), theme);
    drawFar(tile.cards, held.filter((far) => far.layer !== 0), theme);
    tile.drawn = held;
    tile.theme = theme;
    this.#drawnTiles++;
  }

  /**
   * Shows or hides one square, touching Pixi only when that changes.
   */
  #setShown(tile: Tile, shown: boolean): void {
    if (tile.shown === shown) return;
    tile.shown = shown;
    tile.frames.visible = shown;
    tile.cards.visible = shown;
  }
}
