/**
 * @module
 * Laying connected blocks out around a middle (#1265, the addendum to ADR-0130): as a radial tree,
 * one block in the middle and each ring one connector further out, or as a circle, every block
 * evenly on one ring in the order the connectors walk.
 *
 * - **The graph**: connectors are read both ways, since a ring is as far as the fewest connectors
 *   between two blocks, whichever way they point. A connector naming a block not given, or
 *   joining a block to itself, is passed over.
 * - **Radial**: each set of blocks the connectors join has its own middle: the most connected of
 *   its blocks no connector leads to (its root), or the most connected block when every block
 *   has a connector leading to it. A walk out from the middle, a ring at a time, makes each block
 *   the child of the block it was first reached from. Each block's children share its angle in
 *   proportion to how much room their subtrees need, in the order they stand around the middle,
 *   and each ring is far enough out that no two blocks on it, nor on the ring inside it, can
 *   touch. The sets are laid out one after another to the right, `GROUP_GAP` apart.
 * - **Circle**: a walk along the connectors, deepest first, gives the order around the ring, so a
 *   tree's connectors never cross and a chain runs once around. Sets no connector joins follow
 *   one another. The ring is as large as its widest block needs to clear its neighbors.
 *
 * Both start the box around the blocks where the box around them started, and both run in a fixed
 * order with no randomness, so the same blocks lay out the same way.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks and connectors"] --> G["graph, read both ways"]
 *   G --> M["radial: a middle a set, rings outward"]
 *   M --> W["each child a share of its parent's angle"]
 *   W --> R["each ring clear of the one inside"]
 *   G --> C["circle: deepest first walk, one ring"]
 *   R --> B["moved to the old box"]
 *   C --> B
 * ```
 */
import {
  GROUP_GAP,
  ITEM_GAP,
  type LayoutNode,
  type LayoutPlace,
  least,
  most,
  RANK_GAP,
  turnPlaces,
  walkOrder,
} from "./flowLayout.ts";

/**
 * Connectors as the layouts take them: from one block's id to another's.
 */
type LayoutEdges = Iterable<{ readonly from: string; readonly to: string }>;

/**
 * The blocks as an undirected graph of indices: each block's neighbors in connector order, how
 * many connectors lead to it, and its diagonal, the widest it is any way it is turned.
 */
interface RingGraph {
  readonly neighbors: readonly number[][];
  readonly incoming: Int32Array;
  readonly diagonal: Float64Array;
}

/**
 * The graph of `nodes` and `edges`. A block whose id was given before is not joined to anything.
 */
function graphOf(nodes: readonly LayoutNode[], edges: LayoutEdges): RingGraph {
  const index = new Map<string, number>();
  for (const [at, node] of nodes.entries()) if (!index.has(node.id)) index.set(node.id, at);
  const neighbors = nodes.map((): number[] => []);
  const incoming = new Int32Array(nodes.length);
  for (const { from, to } of edges) {
    const start = index.get(from);
    const end = index.get(to);
    if (start === undefined || end === undefined || start === end) continue;
    neighbors[start]?.push(end);
    neighbors[end]?.push(start);
    incoming[end] = (incoming[end] ?? 0) + 1;
  }
  const diagonal = Float64Array.from(nodes, (node) => Math.hypot(node.w, node.h));
  return { neighbors, incoming, diagonal };
}

/**
 * The blocks reached from `start` a ring at a time, marked in `seen`, and the block each was
 * first reached from (-1 for `start`) written into `parent`.
 */
function walkOut(graph: RingGraph, start: number, seen: Uint8Array, parent: Int32Array) {
  const order = [start];
  seen[start] = 1;
  parent[start] = -1;
  for (let head = 0; head < order.length; head++) {
    const at = order[head] ?? 0;
    for (const next of graph.neighbors[at] ?? []) {
      if (seen[next] === 1) continue;
      seen[next] = 1;
      parent[next] = at;
      order.push(next);
    }
  }
  return order;
}

/**
 * The middle of a set of blocks: the most connected block no connector leads to, or the most
 * connected block when every one has a connector leading to it; the first in `members` on a tie.
 */
function middleOf(graph: RingGraph, members: readonly number[]): number {
  let best = members[0] ?? 0;
  let bestRoot = false;
  let bestLinks = -1;
  for (const block of members) {
    // A root outranks every block a connector leads to, however connected that one is.
    const root = (graph.incoming[block] ?? 0) === 0;
    const links = graph.neighbors[block]?.length ?? 0;
    if (root === bestRoot ? links > bestLinks : root) {
      best = block;
      bestRoot = root;
      bestLinks = links;
    }
  }
  return best;
}

/**
 * One set of blocks as a radial tree: from the middle out, each block's ring, its children in
 * the order they stand around the middle, and each block's weight, the room its subtree needs.
 */
interface RadialTree {
  readonly order: readonly number[];
  readonly ring: Int32Array;
  readonly children: readonly number[][];
  readonly weight: Float64Array;
  /**
   * The angle the middle's first child stands at now, which it keeps, so a layout turns the set
   * as little as it can.
   */
  readonly firstAngle: number;
}

/**
 * The places of the blocks, one set's at a time: each block's middle, written by the set laid out.
 */
interface Middles {
  readonly x: Float64Array;
  readonly y: Float64Array;
}

/**
 * The radial tree of the set reached from `middle`, children sorted by their angle around it
 * where they stand now, and each subtree's weight: its own diagonal and `ITEM_GAP`, or the sum of
 * its children's when that is more.
 */
function radialTree(
  nodes: readonly LayoutNode[],
  graph: RingGraph,
  laid: { middle: number; seen: Uint8Array; parent: Int32Array; ring: Int32Array },
): RadialTree {
  const order = walkOut(graph, laid.middle, laid.seen, laid.parent);
  // Each block's ring and children from the walk, then the children sorted, then the weights from
  // the outermost ring in.
  const children = new Map<number, number[]>();
  for (const block of order) {
    const up = laid.parent[block] ?? -1;
    laid.ring[block] = up === -1 ? 0 : (laid.ring[up] ?? 0) + 1;
    if (up === -1) continue;
    const list = children.get(up);
    if (list === undefined) children.set(up, [block]);
    else list.push(block);
  }
  const center = nodes[laid.middle];
  const angleOf = (block: number) => {
    const node = nodes[block];
    if (node === undefined || center === undefined) return 0;
    const dx = node.x + node.w / 2 - center.x - center.w / 2;
    return Math.atan2(node.y + node.h / 2 - center.y - center.h / 2, dx);
  };
  const lists = order.map((block) => children.get(block) ?? []);
  for (const list of lists) {
    if (list.length > 1) list.sort((one, other) => angleOf(one) - angleOf(other) || one - other);
  }
  const weight = new Float64Array(nodes.length);
  for (let at = order.length - 1; at >= 0; at--) {
    const block = order[at] ?? 0;
    let sum = 0;
    for (const child of lists[at] ?? []) sum += weight[child] ?? 0;
    weight[block] = Math.max((graph.diagonal[block] ?? 0) + ITEM_GAP, sum);
  }
  const first = lists[0]?.[0];
  const firstAngle = first === undefined ? 0 : angleOf(first);
  return { order, ring: laid.ring, children: lists, weight, firstAngle };
}

/**
 * Each block's angle around the middle and the angle its subtree is given: the middle has the
 * whole turn, starting so its first child keeps the angle it stands at, and each block's children
 * share its angle by their weights, in order, each at the middle of its share. Indexed like
 * `tree.order`.
 */
function sharesOf(tree: RadialTree): { angle: Float64Array; span: Float64Array } {
  const count = tree.order.length;
  const angle = new Float64Array(count);
  const span = new Float64Array(count).fill(2 * Math.PI);
  const start = new Float64Array(count);
  // The middle's turn starts half the first child's share before where that child stands.
  const rootChildren = tree.children[0] ?? [];
  let rootTotal = 0;
  for (const child of rootChildren) rootTotal += tree.weight[child] ?? 0;
  const firstShare = 2 * Math.PI * (tree.weight[rootChildren[0] ?? 0] ?? 0) / (rootTotal || 1);
  start[0] = tree.firstAngle - firstShare / 2;
  const position = new Map(tree.order.map((block, at) => [block, at]));
  for (let at = 0; at < count; at++) {
    const list = tree.children[at] ?? [];
    let total = 0;
    for (const child of list) total += tree.weight[child] ?? 0;
    let cursor = start[at] ?? 0;
    for (const child of list) {
      const place = position.get(child) ?? 0;
      const share = (span[at] ?? 0) * (tree.weight[child] ?? 0) / total;
      start[place] = cursor;
      span[place] = share;
      angle[place] = cursor + share / 2;
      cursor += share;
    }
  }
  return { angle, span };
}

/**
 * Each ring's radius. A ring is `RANK_GAP` past the one inside it, its widest block and the
 * inner ring's widest clear of each other, and far enough out that every block's share of the
 * turn holds a chord its diagonal and `ITEM_GAP` long, so blocks side by side on it never touch.
 */
function ringRadii(tree: RadialTree, graph: RingGraph, span: Float64Array): number[] {
  const widest: number[] = [];
  const need: number[] = [];
  for (const [at, block] of tree.order.entries()) {
    const ring = tree.ring[block] ?? 0;
    const diagonal = graph.diagonal[block] ?? 0;
    widest[ring] = Math.max(widest[ring] ?? 0, diagonal);
    // A share past half the turn reaches no further across than half the turn does.
    const half = Math.min(span[at] ?? 0, Math.PI) / 2;
    need[ring] = Math.max(need[ring] ?? 0, (diagonal + ITEM_GAP) / (2 * Math.sin(half)));
  }
  const radii = [0];
  for (let ring = 1; ring < widest.length; ring++) {
    const out = (radii[ring - 1] ?? 0) + ((widest[ring - 1] ?? 0) + (widest[ring] ?? 0)) / 2;
    radii.push(Math.max(out + RANK_GAP, need[ring] ?? 0));
  }
  return radii;
}

/**
 * Lays one set out as a radial tree around 0, 0, writing each block's middle into `middles`.
 */
function placeRadial(
  nodes: readonly LayoutNode[],
  graph: RingGraph,
  laid: { middle: number; seen: Uint8Array; parent: Int32Array; ring: Int32Array },
  middles: Middles,
): readonly number[] {
  const tree = radialTree(nodes, graph, laid);
  const { angle, span } = sharesOf(tree);
  const radii = ringRadii(tree, graph, span);
  for (const [at, block] of tree.order.entries()) {
    const radius = radii[tree.ring[block] ?? 0] ?? 0;
    middles.x[block] = radius * Math.cos(angle[at] ?? 0);
    middles.y[block] = radius * Math.sin(angle[at] ?? 0);
  }
  return tree.order;
}

/**
 * Moves each set, laid out around 0, 0, so its box starts `GROUP_GAP` past the one before it,
 * their tops in line, and answers every block's top left corner.
 */
function setsInARow(
  nodes: readonly LayoutNode[],
  sets: readonly (readonly number[])[],
  middles: Middles,
) {
  const left = new Float64Array(nodes.length);
  const top = new Float64Array(nodes.length);
  let cursor = 0;
  for (const set of sets) {
    const lefts = set.map((block) => (middles.x[block] ?? 0) - (nodes[block]?.w ?? 0) / 2);
    const tops = set.map((block) => (middles.y[block] ?? 0) - (nodes[block]?.h ?? 0) / 2);
    const rights = set.map((block, at) => (lefts[at] ?? 0) + (nodes[block]?.w ?? 0));
    const shiftX = cursor - least(lefts);
    const shiftY = -least(tops);
    for (const [at, block] of set.entries()) {
      left[block] = (lefts[at] ?? 0) + shiftX;
      top[block] = (tops[at] ?? 0) + shiftY;
    }
    cursor += most(rights) - least(lefts) + GROUP_GAP;
  }
  return { left, top };
}

/**
 * The places from each block's top left corner, the box around them moved to start where the box
 * around `nodes` started.
 */
function placesFrom(
  nodes: readonly LayoutNode[],
  corners: { readonly left: Float64Array; readonly top: Float64Array },
): LayoutPlace[] {
  const length = Float64Array.from(nodes, (node) => node.w);
  const extent = new Float64Array(nodes.length);
  // Sines and cosines leave a millionth or less of noise; it is taken off, so a block meant to
  // stand level with another does, and one meant to stay put sends no move.
  const snap = (value: number) => Math.round(value * 1e6) / 1e6;
  const along = Float64Array.from(corners.left, snap);
  const across = Float64Array.from(corners.top, snap);
  return turnPlaces(nodes, "right", { along, across, length, extent });
}

/**
 * Where each block goes when the blocks `nodes`, joined by `edges`, are laid out as a radial
 * tree: in each set of blocks the connectors join, its root (the most connected block no
 * connector leads to, else the most connected block) in the middle, each ring one connector
 * further out, each block's children spread over its share of the turn by how much room their
 * subtrees need, in the order they stand around the middle, the first child keeping the angle it
 * stands at. Sets go one after another to the
 * right in the order of their first block along the board, the box around them starting where the
 * box around them started. A radial tree runs no way, so it takes no direction.
 */
export function layOutRadial(nodes: readonly LayoutNode[], edges: LayoutEdges): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const graph = graphOf(nodes, edges);
  const count = nodes.length;
  const seen = new Uint8Array(count);
  const parent = new Int32Array(count);
  const ring = new Int32Array(count);
  const middles = { x: new Float64Array(count), y: new Float64Array(count) };
  const sets: (readonly number[])[] = [];
  // Each set is found from its first block along the board, then laid out from its own middle.
  const reached = new Uint8Array(count);
  const firstReached = new Int32Array(count);
  for (const first of walkOrder(nodes, "right")) {
    if (reached[first] === 1) continue;
    const members = walkOut(graph, first, reached, firstReached);
    const middle = middleOf(graph, members);
    sets.push(placeRadial(nodes, graph, { middle, seen, parent, ring }, middles));
  }
  return placesFrom(nodes, setsInARow(nodes, sets, middles));
}

/**
 * The order around the circle: from each block not yet reached, in `starts` order, a walk along
 * the connectors that goes as deep as it can before it turns back, each block once.
 */
function circleOrder(graph: RingGraph, starts: readonly number[]): number[] {
  const seen = new Uint8Array(graph.neighbors.length);
  const order: number[] = [];
  for (const start of starts) {
    // A list of its own, not recursion, so a chain of 10,000 blocks walks without overflowing.
    const stack = [start];
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      if (seen[at] === 1) continue;
      seen[at] = 1;
      order.push(at);
      const list = graph.neighbors[at] ?? [];
      for (let k = list.length - 1; k >= 0; k--) {
        const next = list[k] ?? 0;
        if (seen[next] !== 1) stack.push(next);
      }
    }
  }
  return order;
}

/**
 * Where each block goes when the blocks `nodes`, joined by `edges`, are laid out as a circle:
 * every block evenly around one ring, the first at the top and the rest clockwise, in the order a
 * walk along the connectors reaches them deepest first, so connectors along a tree never cross.
 * The walk starts from the first block along the board, and each set no connector joins follows
 * the one before it. The ring is large enough that its widest block clears its neighbors by
 * `ITEM_GAP`, and the box around the blocks starts where the box around them started. A circle
 * runs no way, so it takes no direction.
 */
export function layOutCircle(nodes: readonly LayoutNode[], edges: LayoutEdges): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const graph = graphOf(nodes, edges);
  const order = circleOrder(graph, walkOrder(nodes, "right"));
  const count = nodes.length;
  // Any two blocks are at least one step of the turn apart, so a chord that long clears the widest.
  const radius = count === 1
    ? 0
    : (most([...graph.diagonal]) + ITEM_GAP) / (2 * Math.sin(Math.PI / count));
  const left = new Float64Array(count);
  const top = new Float64Array(count);
  for (const [at, block] of order.entries()) {
    const angle = -Math.PI / 2 + (2 * Math.PI * at) / count;
    left[block] = radius * Math.cos(angle) - (nodes[block]?.w ?? 0) / 2;
    top[block] = radius * Math.sin(angle) - (nodes[block]?.h ?? 0) / 2;
  }
  return placesFrom(nodes, { left, top });
}
