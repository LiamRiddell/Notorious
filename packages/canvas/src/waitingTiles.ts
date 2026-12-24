/**
 * @module
 * Plain tiles for the blocks of a board that are still waiting to be put on it (#160, ADR-0265).
 * A board that opens at a restored view draws the blocks meeting that view at once and the rest a
 * slice a frame (ADR-0253). Until a block's turn comes its place on the board is not empty: it is
 * a flat rectangle in the color its kind's minimap look gives it (`minimapLook`), so a person who
 * pans into the part still to load sees where the board has content, and a board with no cached
 * preview has something to look at the moment its positions are known.
 *
 * The tiles are drawn a chunk of `CHUNK` blocks at a time, nearest the view first (the order the
 * blocks wait in), at most `CHUNKS_PER_FRAME` chunks in a frame, and each chunk is one Graphics
 * whose rectangles are grouped by color so a chunk is a handful of fills. A chunk is let go of
 * once every block in it has landed, so a block's tile is never drawn under its real drawing for
 * long. A tile is not a block: it takes no pointer, cannot be selected or edited, and a patch
 * about a waiting block takes its tile off the same way it takes the block off the queue.
 *
 * ```mermaid
 * flowchart LR
 *   QUEUE["Waiting blocks, nearest first"] --> CHUNKS["Chunks of 1,000"]
 *   CHUNKS -->|"a chunk a frame"| DRAW["One Graphics a chunk, fills by color"]
 *   LANDED["A block lands or is patched"] --> SETTLE["settle: its tile leaves its chunk"]
 *   SETTLE -->|"chunk empty"| GONE["Chunk destroyed"]
 * ```
 */
import { isGroupKind } from "@notorious/model/blocks";
import { Container, Graphics } from "pixi.js";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";
import { drawableBlock, type MinimapBlock, minimapLook } from "./minimap.ts";
import type { SceneTheme } from "./sceneTheme.ts";

/**
 * How many waiting blocks one chunk of tiles holds.
 */
export const CHUNK = 1_000;

/**
 * How many chunks are drawn in one frame.
 */
export const CHUNKS_PER_FRAME = 2;

/**
 * How opaque a frame's tile is: a frame is an outline on the minimap, here a faint wash, so the
 * cards drawn over it read.
 */
export const FRAME_TILE_ALPHA = 0.12;

/**
 * One tile: the rectangle of a waiting block and the color it is drawn in.
 */
export interface Tile {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: number;
  readonly frame: boolean;
}

/**
 * The tiles of a list of waiting blocks, in order, grouped by color and by whether they are
 * frames, so a chunk is drawn as a few fills. A block that cannot be drawn (not finite, empty, or
 * out of reach) and a group, which draws nothing, has no tile.
 */
export function tileRuns(
  blocks: Iterable<MinimapBlock>,
  theme: SceneTheme,
): Map<string, Tile[]> {
  const runs = new Map<string, Tile[]>();
  for (const block of blocks) {
    if (!drawableBlock(block) || isGroupKind(block.kind)) continue;
    const look = minimapLook(block, theme);
    // An outline drawn over the cards on the map (a pen drawing, text) is a plain tile here, where
    // nothing is drawn yet that it could hide.
    const frame = look.outline && look.over !== true;
    const key = `${frame ? "frame" : "card"}:${look.color}`;
    const tile = { x: block.x, y: block.y, w: block.w, h: block.h, color: look.color };
    const run = runs.get(key);
    if (run === undefined) runs.set(key, [{ ...tile, frame }]);
    else run.push({ ...tile, frame });
  }
  return runs;
}

/**
 * One chunk: the waiting blocks it holds, and its Graphics once drawn.
 */
interface Chunk {
  readonly blocks: Map<string, SceneBlock>;
  graphics: Graphics | null;
}

/**
 * The tiles of the blocks still waiting, in a container the scene puts under the real blocks.
 */
export class WaitingTiles {
  readonly container = new Container();
  readonly #chunks = new Set<Chunk>();
  readonly #of = new Map<string, Chunk>();
  #theme: SceneTheme;

  constructor(theme: SceneTheme) {
    this.#theme = theme;
    // A tile is no block: the pointer goes through it, to the board.
    this.container.eventMode = "none";
  }

  /**
   * How many tiles' blocks wait, drawn or not.
   */
  get size(): number {
    return this.#of.size;
  }

  /**
   * How many chunks are still to be drawn.
   */
  get owed(): number {
    let owed = 0;
    for (const chunk of this.#chunks) if (chunk.graphics === null) owed++;
    return owed;
  }

  /**
   * How many chunks are drawn now.
   */
  get drawn(): number {
    return this.container.children.length;
  }

  /**
   * Starts the tiles for `waiting`, in the order they wait in. Whatever was there before goes.
   */
  start(waiting: readonly SceneBlock[]): void {
    this.clear();
    for (let at = 0; at < waiting.length; at += CHUNK) {
      const chunk: Chunk = { blocks: new Map(), graphics: null };
      for (const block of waiting.slice(at, at + CHUNK)) {
        chunk.blocks.set(block.id, block);
        this.#of.set(block.id, chunk);
      }
      this.#chunks.add(chunk);
    }
  }

  /**
   * Takes a block's tile away: it landed, or a patch is about it, or it was removed.
   */
  settle(id: string): void {
    const chunk = this.#of.get(id);
    if (chunk === undefined) return;
    this.#of.delete(id);
    chunk.blocks.delete(id);
    if (chunk.blocks.size === 0) this.#release(chunk);
  }

  /**
   * Draws the next chunks that are owed, at most `CHUNKS_PER_FRAME`; whether any are still owed.
   */
  step(): boolean {
    let made = 0;
    for (const chunk of this.#chunks) {
      if (chunk.graphics !== null) continue;
      if (made >= CHUNKS_PER_FRAME) return true;
      this.#draw(chunk);
      made++;
    }
    return false;
  }

  /**
   * Draws the tiles in another theme's colors.
   */
  setTheme(theme: SceneTheme): void {
    this.#theme = theme;
    for (const chunk of this.#chunks) {
      if (chunk.graphics === null) continue;
      chunk.graphics.destroy();
      chunk.graphics = null;
    }
  }

  /**
   * Lets go of every tile.
   */
  clear(): void {
    for (const chunk of this.#chunks) chunk.graphics?.destroy();
    this.#chunks.clear();
    this.#of.clear();
  }

  /**
   * Draws a chunk's tiles into a Graphics of its own, one fill for each color.
   */
  #draw(chunk: Chunk): void {
    const graphics = new Graphics();
    const runs = [...tileRuns(chunk.blocks.values(), this.#theme).values()];
    // Frames first, so the cards sit over them.
    for (const frames of [true, false]) {
      for (const run of runs) {
        const first = run[0];
        if (first === undefined || first.frame !== frames) continue;
        for (const tile of run) graphics.rect(tile.x, tile.y, tile.w, tile.h);
        graphics.fill({ color: first.color, alpha: frames ? FRAME_TILE_ALPHA : 1 });
      }
    }
    graphics.eventMode = "none";
    chunk.graphics = graphics;
    this.container.addChild(graphics);
  }

  /**
   * Lets go of a chunk whose blocks have all landed.
   */
  #release(chunk: Chunk): void {
    chunk.graphics?.destroy();
    chunk.graphics = null;
    this.#chunks.delete(chunk);
  }
}
