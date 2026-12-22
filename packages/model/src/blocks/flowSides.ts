/**
 * @module
 * Choosing the side of a block each connector end uses (#548): after a flow is laid out, a
 * connector leaves its block on the side that faces the block it goes to, and arrives on the
 * side that faces the block it came from, instead of every end sharing one default side. Where
 * several ends meet on one side they are spread along it in the order of the blocks they join,
 * so the lines fan out and do not cross each other at the block.
 *
 * - **Side**: the axis along which the two blocks are further apart, measured against their
 *   sizes, decides between left or right and top or bottom; the sign decides which of the two.
 *   Blocks whose middles are level on both axes use right to left, the way a flow reads.
 * - **Order**: ends on one side are sorted by the angle of the line to the block at the other
 *   end, then by the connector's place in the input, so the order never depends on the run.
 * - **Slot**: with one end on a side the anchor is the name of the side; with several, an exact
 *   point at an even fraction of the side, so no two ends share a point.
 * - **Budget**: more than `MAX_SIDE_BLOCKS` blocks or `MAX_SIDE_CONNECTORS` connectors is
 *   refused by name and every connector keeps its `auto` anchor, so the work stays a sort of the
 *   connectors and a huge board is never made to wait.
 * - **Boundary**: it does not route a line around the blocks it passes (#522), and it does not
 *   count crossings between different blocks' lines; it removes the ones at a shared side.
 *
 * It is pure: it reads boxes and connectors and answers anchors; nothing is moved or saved.
 *
 * ```mermaid
 * flowchart LR
 *   N["laid out blocks and connectors"] --> S["side facing the other block"]
 *   S --> G["group ends by block and side"]
 *   G --> O["order by angle to the other block"]
 *   O --> A["anchor: side name or even slot"]
 * ```
 */
import { AUTO_ANCHOR, type ConnectorAnchor, type ConnectorSide } from "@notorious/protocol";
import { indexEdges, type LayoutNode } from "./flowLayout.ts";

/**
 * The most blocks sides are chosen for; more is refused.
 */
export const MAX_SIDE_BLOCKS = 20_000;

/**
 * The most connectors sides are chosen for; more is refused.
 */
export const MAX_SIDE_CONNECTORS = 100_000;

/**
 * The largest distance from the origin, in board units, a block may sit at. A block further
 * away, or with a size or place that is no number, is passed over and its connectors stay `auto`.
 */
export const MAX_SIDE_COORDINATE = 1e9;

/**
 * Why sides were not chosen: `too-many-blocks` or `too-many-connectors`.
 */
export type SideRefusal = "too-many-blocks" | "too-many-connectors";

/**
 * What one connector uses at each end: the side, and the anchor to store (`auto` when a block
 * could not be measured, then the sides are null).
 */
export interface ConnectorSides {
  readonly from: string;
  readonly to: string;
  readonly fromSide: ConnectorSide | null;
  readonly toSide: ConnectorSide | null;
  readonly fromAnchor: ConnectorAnchor;
  readonly toAnchor: ConnectorAnchor;
}

/**
 * The answer: one entry for each distinct connector between two different blocks, in input
 * order, or none and the reason when the input is over budget.
 */
export interface SideChoices {
  readonly choices: readonly ConnectorSides[];
  readonly refused: SideRefusal | null;
}

/**
 * One end waiting for its slot: which connector and end, and the angle of the line to the other
 * block, measured along the side.
 */
export interface PendingEnd {
  readonly connector: number;
  readonly end: "from" | "to";
  readonly angle: number;
}

/**
 * The ends on one side of one block.
 */
interface SideGroup {
  readonly side: ConnectorSide;
  readonly ends: PendingEnd[];
}

/**
 * Adds an end to the group for `key`, making the group when it is the first.
 */
function joinGroup(
  groups: Map<string, SideGroup>,
  key: string,
  side: ConnectorSide,
  end: PendingEnd,
) {
  const group = groups.get(key);
  if (group === undefined) groups.set(key, { side, ends: [end] });
  else group.ends.push(end);
}

/**
 * Whether a block has a finite place and size within `MAX_SIDE_COORDINATE`.
 */
function isMeasurable(node: LayoutNode): boolean {
  return [node.x, node.y, node.w, node.h].every((value) =>
    Number.isFinite(value) && Math.abs(value) <= MAX_SIDE_COORDINATE
  ) && node.w >= 0 && node.h >= 0;
}

/**
 * The side of `block` that faces `other`, by the axis they are further apart on measured against
 * their sizes. Level middles use right (the start of a flow), and the caller turns it around for
 * the arriving end.
 */
export function facingSide(block: LayoutNode, other: LayoutNode): ConnectorSide {
  const deltaX = other.x + other.w / 2 - (block.x + block.w / 2);
  const deltaY = other.y + other.h / 2 - (block.y + block.h / 2);
  // |dx| / (half widths) against |dy| / (half heights), cross multiplied so a size of 0 holds.
  const horizontal = Math.abs(deltaX) * (block.h + other.h) >=
    Math.abs(deltaY) * (block.w + other.w);
  if (horizontal) return deltaX >= 0 ? "right" : "left";
  return deltaY > 0 ? "bottom" : "top";
}

/**
 * The side opposite `side`.
 */
export function oppositeSide(side: ConnectorSide): ConnectorSide {
  switch (side) {
    case "top":
      return "bottom";
    case "bottom":
      return "top";
    case "left":
      return "right";
    case "right":
      return "left";
  }
}

/**
 * The anchor for the slot `at` of `count` ends on `side`: the side's name when it is the only
 * end, otherwise the point at fraction `(at + 1) / (count + 1)` along the side.
 */
export function slotAnchor(side: ConnectorSide, at: number, count: number): ConnectorAnchor {
  if (count <= 1) return side;
  const fraction = (at + 1) / (count + 1);
  switch (side) {
    case "top":
      return { x: fraction, y: 0 };
    case "bottom":
      return { x: fraction, y: 1 };
    case "left":
      return { x: 0, y: fraction };
    case "right":
      return { x: 1, y: fraction };
  }
}

/**
 * The angle of the line from `block` to `other` measured from the side's normal, signed along
 * the side (left to right on top and bottom, top to bottom on left and right): sorting by it
 * puts the ends in the order their lines leave without crossing.
 */
export function angleAlongSide(block: LayoutNode, other: LayoutNode, side: ConnectorSide): number {
  const deltaX = other.x + other.w / 2 - (block.x + block.w / 2);
  const deltaY = other.y + other.h / 2 - (block.y + block.h / 2);
  const along = side === "top" || side === "bottom" ? deltaX : deltaY;
  const across = side === "top" || side === "bottom" ? deltaY : deltaX;
  return Math.atan2(along, Math.abs(across));
}

/**
 * The ends on one side in the order they are slotted: by angle, then by connector, then from
 * before to.
 */
export function slotOrder(ends: readonly PendingEnd[]): PendingEnd[] {
  return [...ends].sort((first, second) =>
    first.angle - second.angle || first.connector - second.connector ||
    (first.end === second.end ? 0 : first.end === "from" ? -1 : 1)
  );
}

/**
 * The block ids that appear once among `nodes`, with their index; an id given again is left out,
 * so no connector joins it, as in `layOutFlow`.
 */
function uniqueIndex(nodes: readonly LayoutNode[]): Map<string, number> {
  const index = new Map<string, number>();
  const repeated = new Set<string>();
  for (const [at, node] of nodes.entries()) {
    if (index.has(node.id)) repeated.add(node.id);
    else index.set(node.id, at);
  }
  for (const id of repeated) index.delete(id);
  return index;
}

/**
 * Takes up to the connector budget from `edges`, answering null when there are more.
 */
function takeEdges(
  edges: Iterable<{ readonly from: string; readonly to: string }>,
): { from: string; to: string }[] | null {
  const taken: { from: string; to: string }[] = [];
  for (const { from, to } of edges) {
    if (taken.length >= MAX_SIDE_CONNECTORS) return null;
    taken.push({ from, to });
  }
  return taken;
}

/**
 * Chooses, for each connector joining two of the laid out `nodes`, the side of each block it
 * uses and the anchor at each end. An edge naming a block not given, a block given twice or a
 * block to itself is passed over, and a connector given twice is answered once. A connector
 * touching a block with no finite place or size, or further than `MAX_SIDE_COORDINATE` away,
 * is answered with `auto` at both ends. Over `MAX_SIDE_BLOCKS` blocks or `MAX_SIDE_CONNECTORS`
 * connectors nothing is chosen and the refusal is named. The same input always gives the same
 * answer.
 */
export function chooseConnectorSides(
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
): SideChoices {
  // The budget is checked before any work, and the connectors are read only up to their limit.
  if (nodes.length > MAX_SIDE_BLOCKS) return { choices: [], refused: "too-many-blocks" };
  const taken = takeEdges(edges);
  if (taken === null) return { choices: [], refused: "too-many-connectors" };

  // Each end joins the group of its block and side; the slots are given once every group is full.
  const pairs = indexEdges(uniqueIndex(nodes), taken);
  const sides: ({ from: ConnectorSide; to: ConnectorSide } | null)[] = [];
  const groups = new Map<string, SideGroup>();
  for (const [connector, [start, end]] of pairs.entries()) {
    const from = nodes[start];
    const to = nodes[end];
    if (from === undefined || to === undefined || !isMeasurable(from) || !isMeasurable(to)) {
      sides.push(null);
      continue;
    }
    const fromSide = facingSide(from, to);
    const toSide = oppositeSide(fromSide);
    sides.push({ from: fromSide, to: toSide });
    const fromKey = `${start}:${fromSide}`;
    const toKey = `${end}:${toSide}`;
    joinGroup(groups, fromKey, fromSide, {
      connector,
      end: "from",
      angle: angleAlongSide(from, to, fromSide),
    });
    joinGroup(groups, toKey, toSide, {
      connector,
      end: "to",
      angle: angleAlongSide(to, from, toSide),
    });
  }
  return { choices: assemble(nodes, pairs, sides, groups), refused: null };
}

/**
 * Turns the groups of ends into the answer, slotting each side's ends in order.
 */
function assemble(
  nodes: readonly LayoutNode[],
  pairs: readonly [number, number][],
  sides: readonly ({ from: ConnectorSide; to: ConnectorSide } | null)[],
  groups: ReadonlyMap<string, SideGroup>,
): ConnectorSides[] {
  const anchors = new Map<string, ConnectorAnchor>();
  for (const { side, ends } of groups.values()) {
    for (const [at, end] of slotOrder(ends).entries()) {
      anchors.set(`${end.connector}:${end.end}`, slotAnchor(side, at, ends.length));
    }
  }
  return pairs.map(([start, end], connector) => {
    const chosen = sides[connector] ?? null;
    return {
      from: nodes[start]?.id ?? "",
      to: nodes[end]?.id ?? "",
      fromSide: chosen?.from ?? null,
      toSide: chosen?.to ?? null,
      fromAnchor: anchors.get(`${connector}:from`) ?? AUTO_ANCHOR,
      toAnchor: anchors.get(`${connector}:to`) ?? AUTO_ANCHOR,
    };
  });
}
