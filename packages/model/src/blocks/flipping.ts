/**
 * @module
 * Flipping a selection (#163, ADR-0218), worked out without the CRDT so the commands, the canvas
 * and the story harness flip one way: the blocks named (a block whose frame or group is named too
 * goes with it) and everything their frames and groups hold mirror their places across the center
 * line of the box around them, upright as the screen draws it, so a horizontal flip of two blocks
 * at x 0 and x 200, each 100 wide, swaps them. A block of a kind that flips (`flips` in its
 * definition: a shape, an image) turns its own flag over and its rotation becomes its negative; any
 * other block only moves, keeping its text the right way round. A block that is the only one moved
 * stays where it is. A block locked in place is left out, as every edit leaves it.
 *
 * Connectors keep their ends where they were on the mirrored picture: an end on a mirrored block
 * that names a side or a point takes the mirrored one (left becomes right on a horizontal flip, top
 * becomes bottom on a vertical one, a point's fraction `x` becomes `1 - x`), and a line whose two
 * ends are both on mirrored blocks has its bends mirrored too. A lone block of a kind that does not
 * flip is not mirrored at all, so a lone sticky changes nothing.
 *
 * ```mermaid
 * flowchart LR
 *   IDS["ids, axis"] --> UNITS["Units: named, unlocked, frame not named"]
 *   UNITS --> SET["Units and what they hold"]
 *   SET --> LINE["The box around the units: its center line"]
 *   LINE --> BLOCKS["Each block: mirrored place; a kind that flips turns its flag, -rotation"]
 *   BLOCKS --> ENDS["Ends on mirrored blocks: mirrored anchors; bends between them mirrored"]
 * ```
 */
import {
  type ConnectorAnchor,
  type ConnectorTarget,
  type FlipAxis,
  flipField,
  normalizeRotation,
  sameAnchor,
  type Waypoint,
} from "@notorious/protocol";
import { blockDefinition } from "./registry.ts";
import { turnedBounds } from "./turning.ts";

/**
 * A block as a flip reads it.
 */
export interface FlipBlock {
  readonly id: string;
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly parent: string | null;
  readonly rotation?: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly locked?: boolean;
}

/**
 * A connector as a flip reads it: its two ends with their anchors, and its bends.
 */
export interface FlipConnector {
  readonly id: string;
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
  readonly fromAnchor: ConnectorAnchor;
  readonly toAnchor: ConnectorAnchor;
  readonly waypoints?: readonly Waypoint[];
}

/**
 * The board as a flip reads it: its blocks by id, what each frame or group holds, and its
 * connectors.
 */
export interface FlipSource {
  block(id: string): FlipBlock | undefined;
  childrenOf(id: string): readonly string[];
  connectors(): Iterable<FlipConnector>;
}

/**
 * What a flip changes on one block: its new top left corner when it moves (`x` and `y` both), its
 * new flag when its kind flips, and its new angle when that changes. A field left out stays as it
 * is.
 */
export interface FlippedBlock {
  readonly id: string;
  readonly x?: number;
  readonly y?: number;
  readonly flipX?: boolean;
  readonly flipY?: boolean;
  readonly rotation?: number;
}

/**
 * An end of a connector whose anchor a flip mirrors, on the block it stays attached to.
 */
export interface FlippedEnd {
  readonly connector: string;
  readonly end: "from" | "to";
  readonly block: string;
  readonly anchor: ConnectorAnchor;
}

/**
 * A connector whose bends a flip mirrors, with the bends it then has.
 */
export interface FlippedLine {
  readonly connector: string;
  readonly points: readonly Waypoint[];
}

/**
 * Everything one flip changes; every list is empty when it changes nothing.
 */
export interface FlipPlan {
  readonly blocks: readonly FlippedBlock[];
  readonly ends: readonly FlippedEnd[];
  readonly lines: readonly FlippedLine[];
}

/**
 * A flip that changes nothing.
 */
const NOTHING: FlipPlan = Object.freeze({
  blocks: Object.freeze([]),
  ends: Object.freeze([]),
  lines: Object.freeze([]),
});

/**
 * Whether a block's kind flips, read from its definition; a kind this build does not know does
 * not.
 */
export function kindFlips(kind: string): boolean {
  return blockDefinition(kind)?.flips === true;
}

/**
 * The named blocks a flip takes as units: each one on the board, not locked, and not inside a
 * frame or group that is named too, read once, in the order named.
 */
function flipUnits(ids: readonly string[], source: FlipSource): FlipBlock[] {
  const named = new Set(ids);
  const units: FlipBlock[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const block = source.block(id);
    if (block === undefined || block.locked === true || seen.has(id)) continue;
    seen.add(id);
    if (!insideNamed(block, named, source)) units.push(block);
  }
  return units;
}

/**
 * Whether a block's frame or group, at any depth, is named, so it moves with that one.
 */
function insideNamed(block: FlipBlock, named: ReadonlySet<string>, source: FlipSource): boolean {
  let parent = block.parent;
  const passed = new Set<string>();
  while (parent !== null && !passed.has(parent)) {
    if (named.has(parent)) return true;
    passed.add(parent);
    parent = source.block(parent)?.parent ?? null;
  }
  return false;
}

/**
 * The units and everything their frames and groups hold at any depth, each once, a locked one
 * left out with what it holds.
 */
function flipSet(units: readonly FlipBlock[], source: FlipSource): FlipBlock[] {
  const found = [...units];
  const seen = new Set(units.map((unit) => unit.id));
  for (let at = 0; at < found.length; at++) {
    for (const child of source.childrenOf(found[at]?.id ?? "")) {
      if (seen.has(child)) continue;
      seen.add(child);
      const block = source.block(child);
      if (block !== undefined && block.locked !== true) found.push(block);
    }
  }
  return found;
}

/**
 * Twice the center line of the box around `units` on `axis`: the sum of its two edges, so a
 * mirrored place is that sum less the far edge, exact for whole numbers.
 */
function doubledCenter(units: readonly FlipBlock[], axis: FlipAxis): number {
  let low = Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  for (const unit of units) {
    const box = turnedBounds(unit, unit.rotation);
    const start = axis === "horizontal" ? box.x : box.y;
    const size = axis === "horizontal" ? box.w : box.h;
    low = Math.min(low, start);
    high = Math.max(high, start + size);
  }
  return low + high;
}

/**
 * What a flip changes on one block of the set: its mirrored place when more than one block moves,
 * and, for a kind that flips, its flag turned over and its angle made negative. Null when nothing
 * changes.
 */
function flippedBlock(
  block: FlipBlock,
  axis: FlipAxis,
  doubled: number | null,
): FlippedBlock | null {
  const changed: {
    id: string;
    x?: number;
    y?: number;
    flipX?: boolean;
    flipY?: boolean;
    rotation?: number;
  } = { id: block.id };
  // A block that moves names both coordinates, the one across the axis kept.
  if (doubled !== null) {
    const x = axis === "horizontal" ? doubled - block.x - block.w : block.x;
    const y = axis === "vertical" ? doubled - block.y - block.h : block.y;
    if (x !== block.x || y !== block.y) {
      changed.x = x;
      changed.y = y;
    }
  }
  if (kindFlips(block.kind)) {
    const field = flipField(axis);
    changed[field] = block[field] !== true;
    const rotation = block.rotation ?? 0;
    const turned = normalizeRotation(-rotation);
    if (turned !== normalizeRotation(rotation)) changed.rotation = turned;
  }
  return Object.keys(changed).length > 1 ? changed : null;
}

/**
 * An anchor mirrored on `axis`: a side swapped for the opposite one across that axis, a point's
 * fraction on it taken from the other edge, and `auto` as it is.
 */
export function mirroredAnchor(anchor: ConnectorAnchor, axis: FlipAxis): ConnectorAnchor {
  if (typeof anchor !== "string") {
    return axis === "horizontal"
      ? { x: 1 - anchor.x + 0, y: anchor.y }
      : { x: anchor.x, y: 1 - anchor.y + 0 };
  }
  if (axis === "horizontal") {
    return anchor === "left" ? "right" : anchor === "right" ? "left" : anchor;
  }
  return anchor === "top" ? "bottom" : anchor === "bottom" ? "top" : anchor;
}

/**
 * The ends and bends of connectors joined to mirrored blocks, mirrored with them.
 */
function flippedConnectors(
  mirrored: ReadonlySet<string>,
  axis: FlipAxis,
  doubled: number,
  source: FlipSource,
): { ends: FlippedEnd[]; lines: FlippedLine[] } {
  const ends: FlippedEnd[] = [];
  const lines: FlippedLine[] = [];
  for (const connector of source.connectors()) {
    // Each end on a mirrored block takes its mirrored anchor, unless that is the same one.
    const from = mirroredEnd(connector, "from", mirrored, axis);
    const to = mirroredEnd(connector, "to", mirrored, axis);
    if (from !== null && from !== true) ends.push(from);
    if (to !== null && to !== true) ends.push(to);
    // A line between two mirrored blocks bends through the mirrored points.
    const bends = connector.waypoints ?? [];
    if (from !== null && to !== null && bends.length > 0) {
      const points = bends.map((point) =>
        axis === "horizontal"
          ? { x: doubled - point.x + 0, y: point.y }
          : { x: point.x, y: doubled - point.y + 0 }
      );
      lines.push({ connector: connector.id, points });
    }
  }
  return { ends, lines };
}

/**
 * One end of a connector as a flip leaves it: null when it is not on a mirrored block, true when
 * it is but its anchor mirrors to itself (`auto`, a middle), and the end with its mirrored anchor
 * otherwise.
 */
function mirroredEnd(
  connector: FlipConnector,
  end: "from" | "to",
  mirrored: ReadonlySet<string>,
  axis: FlipAxis,
): FlippedEnd | true | null {
  const block = end === "from" ? connector.from : connector.to;
  if (typeof block !== "string" || !mirrored.has(block)) return null;
  const anchor = end === "from" ? connector.fromAnchor : connector.toAnchor;
  const turned = mirroredAnchor(anchor, axis);
  return sameAnchor(turned, anchor)
    ? true
    : { connector: connector.id, end, block, anchor: turned };
}

/**
 * What flipping blocks `ids` on `axis` changes (#163, ADR-0218). A block named that is not on the
 * board, or is locked in place, is left out; the plan is empty when nothing would change, so a
 * lone sticky flips to nothing and makes no change.
 */
export function planFlip(ids: readonly string[], axis: FlipAxis, source: FlipSource): FlipPlan {
  const units = flipUnits(ids, source);
  if (units.length === 0) return NOTHING;
  const set = flipSet(units, source);
  // A lone block stays where it is; more than one mirror their places across the center line.
  const doubled = set.length > 1 ? doubledCenter(units, axis) : null;
  const blocks = set.flatMap((block) => {
    const changed = flippedBlock(block, axis, doubled);
    return changed === null ? [] : [changed];
  });
  // A block is mirrored when its kind flips or it moves among others; a lone sticky is not.
  const mirrored = new Set(
    set.filter((block) => doubled !== null || kindFlips(block.kind)).map((block) => block.id),
  );
  if (mirrored.size === 0) return NOTHING;
  const lines = flippedConnectors(mirrored, axis, doubled ?? doubledCenter(units, axis), source);
  if (blocks.length === 0 && lines.ends.length === 0 && lines.lines.length === 0) return NOTHING;
  return { blocks, ends: lines.ends, lines: lines.lines };
}
