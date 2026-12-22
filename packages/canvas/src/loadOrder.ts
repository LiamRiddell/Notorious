/**
 * @module
 * The order a board is loaded in (#160, ADR-0253): what is on screen first, then the rest by how
 * far it is from the middle of the view. A board that opens at a restored view draws the blocks
 * that meet that view, and the frames that hold them, in the first stage; every other block waits
 * in `rest`, nearest the middle of the view first, and is put on the board a slice a frame.
 *
 * The functions are pure and take any value shaped like a placed block, so they run in tests
 * without a scene. Hostile boards are handled, not trusted: a block that names itself or a cycle
 * as its parent, a parent that is not on the board, and coordinates that are not numbers never
 * throw and never loop.
 */
import type { Rect } from "./camera.ts";

/**
 * The part of a block the order reads.
 */
export interface Placed {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
}

/**
 * The most frames above a block walked to bring them into the first stage: deeper than any board
 * nests frames, and a stop for a parent cycle.
 */
export const MAX_ANCESTORS = 64;

/**
 * A board in two parts: the blocks to draw at once, and the rest in the order to load them.
 */
export interface LoadOrder<T> {
  readonly first: readonly T[];
  readonly rest: readonly T[];
}

/**
 * Whether a block's rectangle meets the view's. A block or view with a rectangle that is not
 * finite never meets.
 */
function meets(block: Placed, view: Rect): boolean {
  if (![block.x, block.y, block.w, block.h].every(Number.isFinite)) return false;
  return block.x <= view.x + view.w && block.x + block.w >= view.x &&
    block.y <= view.y + view.h && block.y + block.h >= view.y;
}

/**
 * Whether `view` is a rectangle the order can use.
 */
function usable(view: Rect | null): view is Rect {
  return view !== null && [view.x, view.y, view.w, view.h].every(Number.isFinite) &&
    view.w >= 0 && view.h >= 0;
}

/**
 * How far a block's middle is from the view's middle, squared; infinite for a block with no
 * position, so it loads last.
 */
function distance(block: Placed, view: Rect): number {
  const x = block.x + block.w / 2 - (view.x + view.w / 2);
  const y = block.y + block.h / 2 - (view.y + view.h / 2);
  const squared = x * x + y * y;
  return Number.isFinite(squared) ? squared : Infinity;
}

/**
 * Splits `blocks` for a view: the blocks that meet it, and the frames that hold them, in the board's
 * own order, and the others nearest the middle of the view first (ties keep the board's order).
 * With no usable view everything is in the first stage, which is how a board with no restored
 * view loads: whole, then fitted.
 */
export function loadOrder<T extends Placed>(
  blocks: readonly T[],
  view: Rect | null,
): LoadOrder<T> {
  if (!usable(view)) return { first: blocks, rest: [] };
  const byId = new Map<string, T>();
  for (const block of blocks) byId.set(block.id, block);
  const wanted = new Set<string>();
  for (const block of blocks) {
    if (!meets(block, view)) continue;
    // The frames above a block come with it, so it is clipped and nested as it will be.
    let at: Placed | undefined = block;
    for (let steps = 0; at !== undefined && steps <= MAX_ANCESTORS; steps++) {
      if (wanted.has(at.id) && at !== block) break;
      wanted.add(at.id);
      at = at.parent === null ? undefined : byId.get(at.parent);
    }
  }
  const first: T[] = [];
  const later: { readonly block: T; readonly far: number; readonly at: number }[] = [];
  blocks.forEach((block, at) => {
    if (wanted.has(block.id)) first.push(block);
    else later.push({ block, far: distance(block, view), at });
  });
  later.sort((left, right) => compare(left.far, right.far) || left.at - right.at);
  return { first, rest: later.map((each) => each.block) };
}

/**
 * Orders two distances, an infinite one after any other and two infinite ones equal.
 */
function compare(left: number, right: number): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
