/**
 * @module
 * Blocks brought close together joined (#508, ADR-0247): `board.block.connect_near` draws a
 * connector between each block named and the nearest block within `distance` of it, as one change
 * and one undo step, as React Flow's proximity connect example does when a dragged node comes near
 * another.
 *
 * - Distance is the gap between the two boxes in board units; boxes that touch or overlap have a
 *   gap of nought. Only the nearest block within `distance` is joined, so a crowded board does
 *   not grow a connector to everything around a block. Ties go to the block first in the board's
 *   order.
 * - A frame is never joined (it frames, it does not flow), and neither is a block to itself, to
 *   the frame that holds it, or to a block it is already joined to in either direction.
 * - The connector runs from the block further left to the block further right, from its right
 *   side to the other's left, or, when the blocks sit more above and below each other than beside
 *   each other, from the upper block's bottom to the lower block's top.
 * - A pair found from both of its blocks is joined once.
 * - Locks do not stop it. A connector is not a change to the blocks it joins, so a block locked
 *   in place or held by someone else can be joined, as the lock rule allows `connect` on one.
 * - More than `MAX_NEAR_BLOCKS` blocks are refused `too_large` before the board is read, a block
 *   that is not there `missing`, and a frame or a distance past `MAX_NEAR_DISTANCE` `invalid` or
 *   `bad_block`. A block that is not named by a word it typed (`constructor`) is an id that is
 *   either on the board or missing.
 *
 * ```mermaid
 * flowchart LR
 *   A["Moved block"] -->|"nearest within distance"| B["Neighbor"]
 *   A -. "too far or already joined" .-> C["Left alone"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import { blockDefinition } from "@notorious/model/blocks";
import { newCopyId } from "@notorious/model/fragment";
import type { BoardOperation, ConnectorSide } from "@notorious/protocol";
import { CommandError, type PlanBoard as Board } from "@notorious/commands";

/**
 * The most blocks one `board.block.connect_near` reads.
 */
export const MAX_NEAR_BLOCKS = 1_000;

/**
 * The furthest apart, in board units, two blocks may be to count as near.
 */
export const MAX_NEAR_DISTANCE = 10_000;

/**
 * The gap, in board units, two blocks may be apart when `distance` is left out.
 */
export const DEFAULT_NEAR_DISTANCE = 40;

/**
 * What `board.block.connect_near` reads, after its schema.
 */
export interface ConnectNearInput {
  readonly ids: readonly string[];
  readonly distance?: number;
}

/**
 * A block as proximity reads it.
 */
export interface NearBlock {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
}

/**
 * A board as proximity reads it.
 */
export interface NearSource {
  /**
   * Block `id`, or nothing when the board has none.
   */
  block(id: string): NearBlock | undefined;
  /**
   * Every block, in the board's order.
   */
  blocks(): Iterable<NearBlock>;
  /**
   * The ends of every connector joining two blocks.
   */
  joins(): Iterable<{ readonly from: unknown; readonly to: unknown }>;
  /**
   * Whether a connector `id` is on the board, so a new one takes another id.
   */
  hasConnector(id: string): boolean;
}

/**
 * `board` as proximity reads it.
 */
export function boardNearSource(board: Board): NearSource {
  return {
    block: (id) => board.block(id),
    blocks: () => board.blocks().values(),
    joins: () => board.connectors().values(),
    hasConnector: (id) => board.hasConnector(id),
  };
}

/**
 * The gap between two boxes on one axis: nought when they overlap or touch.
 */
function axisGap(
  firstStart: number,
  firstSize: number,
  secondStart: number,
  secondSize: number,
): number {
  return Math.max(
    0,
    secondStart - (firstStart + firstSize),
    firstStart - (secondStart + secondSize),
  );
}

/**
 * The distance between the nearest points of two blocks' boxes.
 */
export function boxGap(first: NearBlock, second: NearBlock): number {
  return Math.hypot(
    axisGap(first.x, first.w, second.x, second.w),
    axisGap(first.y, first.h, second.y, second.h),
  );
}

/**
 * The connector between `one` and `other`: from the one further left to the other, side to facing
 * side, or top to bottom when they sit more above and below each other than beside.
 */
function between(id: string, one: NearBlock, other: NearBlock): BoardOperation {
  const dx = (other.x + other.w / 2) - (one.x + one.w / 2);
  const dy = (other.y + other.h / 2) - (one.y + one.h / 2);
  const beside = Math.abs(dx) >= Math.abs(dy);
  const [first, second] = (beside ? dx >= 0 : dy >= 0) ? [one, other] : [other, one];
  const fromAnchor: ConnectorSide = beside ? "right" : "bottom";
  const toAnchor: ConnectorSide = beside ? "left" : "top";
  return { action: "connect", id, from: first.id, to: second.id, fromAnchor, toAnchor };
}

/**
 * The ordered pairs already joined, as `from` then `to` keyed together, in either direction.
 */
function joinedPairs(source: NearSource): Set<string> {
  const pairs = new Set<string>();
  for (const { from, to } of source.joins()) {
    if (typeof from !== "string" || typeof to !== "string") continue;
    pairs.add(`${from}\u0000${to}`);
    pairs.add(`${to}\u0000${from}`);
  }
  return pairs;
}

/**
 * Refuses a list that is too long, a block that is not there and a frame, and answers the blocks.
 */
function namedBlocks(source: NearSource, input: ConnectNearInput): NearBlock[] {
  if (input.ids.length > MAX_NEAR_BLOCKS) {
    throw new CommandError(
      "too_large",
      `${input.ids.length} blocks to join, more than ${MAX_NEAR_BLOCKS}`,
    );
  }
  return input.ids.map((id) => {
    const block = source.block(id);
    if (block === undefined) throw new CommandError("missing", `ids: no block ${id}`);
    if (blockDefinition(block.kind)?.canContain === true) {
      throw new CommandError("bad_block", `ids: ${id} is a frame, which is not joined`);
    }
    return block;
  });
}

/**
 * The block nearest `block` within `distance` that it may be joined to, or nothing.
 */
function nearest(
  block: NearBlock,
  candidates: readonly NearBlock[],
  distance: number,
  joined: ReadonlySet<string>,
): NearBlock | undefined {
  let best: NearBlock | undefined;
  let bestGap = Infinity;
  for (const other of candidates) {
    if (other.id === block.id || other.id === block.parent || block.id === other.parent) continue;
    if (joined.has(`${block.id}\u0000${other.id}`)) continue;
    const gap = boxGap(block, other);
    if (gap <= distance && gap < bestGap) {
      best = other;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The connectors that join each of `input.ids` to its nearest neighbor within `distance`, as the
 * module describes; none when nothing is near.
 */
export function planConnectNear(source: NearSource, input: ConnectNearInput): BoardOperation[] {
  const distance = input.distance ?? DEFAULT_NEAR_DISTANCE;
  if (!(distance >= 0) || distance > MAX_NEAR_DISTANCE) {
    throw new CommandError("invalid", `distance: from 0 to ${MAX_NEAR_DISTANCE} board units`);
  }
  const named = namedBlocks(source, input);
  const candidates = [...source.blocks()].filter((block) =>
    blockDefinition(block.kind)?.canContain !== true
  );
  const joined = joinedPairs(source);
  const made = new Set<string>();
  const taken = (candidate: string) => made.has(candidate) || source.hasConnector(candidate);
  const operations: BoardOperation[] = [];
  for (const block of named) {
    const other = nearest(block, candidates, distance, joined);
    if (other === undefined) continue;
    // Joined now, so the pair is not found again from the other block.
    joined.add(`${block.id}\u0000${other.id}`);
    joined.add(`${other.id}\u0000${block.id}`);
    const id = newCopyId("c", taken);
    made.add(id);
    operations.push(between(id, block, other));
  }
  return operations;
}
