/**
 * @module
 * A board's first paint from its index (ADR-0414 §1, ADR-0404 §9, #1663): `boxes` read once as
 * its shallow value, culled to the view, only the view's blocks read whole, and every other block
 * handed on as a tile, its id and its box, drawn from `boxes` alone. A block whose box does not
 * read is left out of the cull and drawn once its full read comes.
 */
import type { Block } from "./blocks/block.ts";
import type { Board } from "./board.ts";
import { boxesInView, readBoxes } from "./blockBoxes.ts";
import { loroOf } from "./crdt.ts";

/**
 * A rectangle of the board, in board units.
 */
export interface PaintView {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * A block outside the view, as first paint hands it on: its id and its box.
 */
export interface PaintTile {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * What first paint reads: the view's blocks whole, and every other block with a box as a tile.
 */
export interface FirstPaint {
  readonly blocks: readonly Block[];
  readonly tiles: readonly PaintTile[];
}

/**
 * The first paint of `board` at `view`.
 */
export function firstPaintOf(board: Board, view: PaintView): FirstPaint {
  const boxes = readBoxes(loroOf(board.document));
  const inView = new Set(boxesInView(boxes, view));
  const blocks: Block[] = [];
  for (const id of inView) {
    const block = board.block(id);
    if (block !== undefined) blocks.push(block);
  }
  const tiles: PaintTile[] = [];
  for (const [id, { place, size }] of boxes) {
    if (inView.has(id) || place === null || size === null || !board.hasBlock(id)) continue;
    tiles.push({ id, ...place, ...size });
  }
  return { blocks, tiles };
}
