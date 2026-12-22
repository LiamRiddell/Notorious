/**
 * @module
 * Laying connected blocks out as a flow (#551): each block in a column (a rank) one further along
 * than every block that feeds it, the columns `RANK_GAP` apart, so a flow reads from its first
 * block to its last the way the layout points. It is the layered layout React Flow's examples
 * build with dagre, written for the board (ADR-0130), and a tree comes out as a tree.
 *
 * - **Loops** are broken where a walk from the first blocks meets them: the connector closing the
 *   loop is read backwards for the ranks, and still drawn as it is.
 * - **Ranks** are the longest flow to each block, so a block sits one rank past its furthest
 *   feeder.
 * - **Order in a rank** starts from where the blocks are across the flow, then a few sweeps put
 *   each block at the average place of its neighbors in the rank before and after, which takes
 *   out most crossings.
 * - **Places**: a rank's blocks are centered in its column; each block is put level with the
 *   average of the blocks that feed it where there is room, and below the one before it where
 *   there is not.
 * - **Apart**: blocks not joined by any flow are laid out apart, one group after another across
 *   the flow, in the order they were found.
 *
 * The layout is worked out as if it ran to the right, then turned for the direction asked, and
 * moved so the box around it starts at the top left corner of the box around the blocks before.
 *
 * ```mermaid
 * flowchart LR
 *   N["blocks and connectors"] --> L["break loops"]
 *   L --> R["ranks: longest flow"]
 *   R --> O["order: average sweeps"]
 *   O --> P["places in each column"]
 *   P --> T["turn and move to the old box"]
 * ```
 */

/**
 * The ways a flow can be laid out: its first block on the left, at the top, on the right or at
 * the bottom.
 */
export const LAYOUT_DIRECTIONS = Object.freeze(["right", "down", "left", "up"] as const);

/**
 * One of `LAYOUT_DIRECTIONS`.
 */
export type LayoutDirection = (typeof LAYOUT_DIRECTIONS)[number];

/**
 * The room between two ranks along the flow, in board units: enough for a connector and its
 * arrowhead to read.
 */
export const RANK_GAP = 120;

/**
 * The room between two blocks of one rank, in board units.
 */
export const ITEM_GAP = 40;

/**
 * The room between two groups of blocks no flow joins, in board units.
 */
export const GROUP_GAP = 80;

/**
 * How many times the order of every rank is swept, each way.
 */
const SWEEPS = 4;

/**
 * A block to lay out: its id and its box.
 */
export interface LayoutNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * Where a block goes: its new top left corner.
 */
export interface LayoutPlace {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/**
 * The flow as numbers: each block by its index, its length along the flow and across it, and
 * where it is across the flow now.
 */
interface Graph {
  readonly count: number;
  readonly along: readonly number[];
  readonly across: readonly number[];
  readonly acrossNow: readonly number[];
  /**
   * The blocks each block feeds and is fed by, with every loop broken.
   */
  readonly next: readonly number[][];
  readonly before: readonly number[][];
}

/**
 * The least of `values`, or 0 for none, without spreading them into one call. Shared with the
 * tree layouts.
 */
export function least(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((low, value) => Math.min(low, value));
}

/**
 * The most of `values`, or 0 for none.
 */
export function most(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((high, value) => Math.max(high, value));
}

/**
 * Whether a direction runs across the board (to the right or the left).
 */
export function runsAcross(direction: LayoutDirection): boolean {
  return direction === "right" || direction === "left";
}

/**
 * The edges among the nodes as index pairs, each pair once, with no block joined to itself; an
 * edge naming a block `index` does not hold is passed over. Shared with the force layout.
 */
export function indexEdges(
  index: ReadonlyMap<string, number>,
  edges: Iterable<{ readonly from: string; readonly to: string }>,
): [number, number][] {
  const seen = new Map<number, Set<number>>();
  const out: [number, number][] = [];
  for (const { from, to } of edges) {
    const start = index.get(from);
    const end = index.get(to);
    if (start === undefined || end === undefined || start === end) continue;
    const targets = seen.get(start) ?? new Set<number>();
    if (targets.has(end)) continue;
    targets.add(end);
    seen.set(start, targets);
    out.push([start, end]);
  }
  return out;
}

/**
 * The order to walk the blocks in: along the flow, then across it, as they stand. Shared with the
 * tree layouts, which take their roots in this order.
 */
export function walkOrder(nodes: readonly LayoutNode[], direction: LayoutDirection): number[] {
  const across = runsAcross(direction);
  const sign = direction === "left" || direction === "up" ? -1 : 1;
  const along = (node: LayoutNode) => (across ? node.x : node.y) * sign;
  const cross = (node: LayoutNode) => across ? node.y : node.x;
  return nodes.map((_, at) => at).sort((one, other) => {
    const first = nodes[one];
    const second = nodes[other];
    if (first === undefined || second === undefined) return 0;
    return along(first) - along(second) || cross(first) - cross(second) || one - other;
  });
}

/**
 * The edges with every loop broken: a walk from the blocks in `order` reads each edge that
 * closes a loop backwards.
 */
function breakLoops(count: number, edges: readonly [number, number][], order: readonly number[]) {
  const out = Array.from({ length: count }, (): number[] => []);
  for (const [from, to] of edges) out[from]?.push(to);
  // 0 not seen, 1 on the walk now, 2 done.
  const state = new Uint8Array(count);
  const backwards = new Set<string>();
  for (const root of order) {
    if (state[root] !== 0) continue;
    const stack: [number, number][] = [[root, 0]];
    state[root] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top === undefined) break;
      const [at, next] = top;
      const target = out[at]?.[next];
      if (target === undefined) {
        state[at] = 2;
        stack.pop();
        continue;
      }
      top[1] = next + 1;
      if (state[target] === 1) backwards.add(`${at} ${target}`);
      else if (state[target] === 0) {
        state[target] = 1;
        stack.push([target, 0]);
      }
    }
  }
  return edges.map(([from, to]): [number, number] =>
    backwards.has(`${from} ${to}`) ? [to, from] : [from, to]
  );
}

/**
 * The nodes and edges as a graph of indices, its loops broken.
 */
function graphOf(
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
  direction: LayoutDirection,
): { graph: Graph; order: number[] } {
  const index = new Map<string, number>();
  for (const [at, node] of nodes.entries()) if (!index.has(node.id)) index.set(node.id, at);
  const across = runsAcross(direction);
  const order = walkOrder(nodes, direction);
  const acyclic = breakLoops(nodes.length, indexEdges(index, edges), order);
  const next = nodes.map((): number[] => []);
  const before = nodes.map((): number[] => []);
  for (const [from, to] of acyclic) {
    next[from]?.push(to);
    before[to]?.push(from);
  }
  const graph: Graph = {
    count: nodes.length,
    along: nodes.map((node) => across ? node.w : node.h),
    across: nodes.map((node) => across ? node.h : node.w),
    acrossNow: nodes.map((node) => across ? node.y + node.h / 2 : node.x + node.w / 2),
    next,
    before,
  };
  return { graph, order };
}

/**
 * Each block's rank: one past the furthest block feeding it, the first blocks at 0.
 */
function ranksOf(graph: Graph, order: readonly number[]): number[] {
  const rank = new Array<number>(graph.count).fill(0);
  const waiting = graph.before.map((list) => list.length);
  const ready = order.filter((at) => waiting[at] === 0);
  for (let head = 0; head < ready.length; head++) {
    const at = ready[head] ?? 0;
    for (const target of graph.next[at] ?? []) {
      rank[target] = Math.max(rank[target] ?? 0, (rank[at] ?? 0) + 1);
      waiting[target] = (waiting[target] ?? 0) - 1;
      if (waiting[target] === 0) ready.push(target);
    }
  }
  return rank;
}

/**
 * The groups of blocks a flow joins either way, each in walk order, in the order found.
 */
function groupsOf(graph: Graph, order: readonly number[]): number[][] {
  const group = new Int32Array(graph.count).fill(-1);
  const groups: number[][] = [];
  for (const root of order) {
    if (group[root] !== -1) continue;
    const members = [root];
    group[root] = groups.length;
    for (let head = 0; head < members.length; head++) {
      const at = members[head] ?? 0;
      for (const other of [...(graph.next[at] ?? []), ...(graph.before[at] ?? [])]) {
        if (group[other] !== -1) continue;
        group[other] = groups.length;
        members.push(other);
      }
    }
    groups.push(members);
  }
  const place = new Map(order.map((at, position) => [at, position]));
  return groups.map((members) =>
    members.sort((one, other) => (place.get(one) ?? 0) - (place.get(other) ?? 0))
  );
}

/**
 * The average place in their rank of `neighbors`, or undefined when there are none.
 */
function averagePlace(neighbors: readonly number[], position: ReadonlyMap<number, number>) {
  let sum = 0;
  let count = 0;
  for (const neighbor of neighbors) {
    const at = position.get(neighbor);
    if (at === undefined) continue;
    sum += at;
    count++;
  }
  return count === 0 ? undefined : sum / count;
}

/**
 * Reorders one rank by the average place of each block's neighbors, keeping a block with none
 * where it was; ties keep the order they had.
 */
function sortRank(rank: number[], neighbors: readonly number[][], position: Map<number, number>) {
  const keys = new Map<number, number>();
  for (const [at, block] of rank.entries()) {
    keys.set(block, averagePlace(neighbors[block] ?? [], position) ?? at);
  }
  const was = new Map(rank.map((block, at) => [block, at]));
  rank.sort((one, other) =>
    (keys.get(one) ?? 0) - (keys.get(other) ?? 0) || (was.get(one) ?? 0) - (was.get(other) ?? 0)
  );
  for (const [at, block] of rank.entries()) position.set(block, at);
}

/**
 * The blocks of one group by rank, each rank in an order with few crossings.
 */
function orderedRanks(graph: Graph, members: readonly number[], rank: readonly number[]) {
  const ranks: number[][] = [];
  for (const block of members) {
    const at = rank[block] ?? 0;
    while (ranks.length <= at) ranks.push([]);
    ranks[at]?.push(block);
  }
  for (const list of ranks) {
    list.sort((one, other) => (graph.acrossNow[one] ?? 0) - (graph.acrossNow[other] ?? 0));
  }
  const position = new Map<number, number>();
  for (const list of ranks) for (const [at, block] of list.entries()) position.set(block, at);
  // Down the ranks by what feeds each block, then back up by what it feeds.
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    for (let at = 1; at < ranks.length; at++) sortRank(ranks[at] ?? [], graph.before, position);
    for (let at = ranks.length - 2; at >= 0; at--) sortRank(ranks[at] ?? [], graph.next, position);
  }
  return ranks;
}

/**
 * Places one rank's blocks across the flow in their order: each level with the average middle of
 * its `neighbors` (in ranks already placed) where there is room, after the block before it where
 * there is not; a block with no neighbors stays where `fallback` says, or follows the one before.
 */
function settleRank(
  list: readonly number[],
  neighbors: readonly number[][],
  graph: Graph,
  across: number[],
  fallback: (block: number, end: number) => number,
): void {
  const middle = (block: number) => (across[block] ?? 0) + (graph.across[block] ?? 0) / 2;
  let end = Number.NEGATIVE_INFINITY;
  for (const block of list) {
    const size = graph.across[block] ?? 0;
    const near = neighbors[block] ?? [];
    const wanted = near.length === 0
      ? fallback(block, end)
      : near.reduce((sum, other) => sum + middle(other), 0) / near.length - size / 2;
    const start = end === Number.NEGATIVE_INFINITY ? wanted : Math.max(wanted, end + ITEM_GAP);
    across[block] = start;
    end = start + size;
  }
}

/**
 * Each block's place across the flow within its group, then the group moved so it starts at 0.
 * Down the ranks, each block goes level with the blocks feeding it, the first rank stacked from
 * 0; then back up, each block that feeds others goes level with them, so a block sits in the
 * middle of what it feeds, as a tree's root does. Answers the group's extent across the flow.
 */
function placeAcross(graph: Graph, ranks: readonly number[][], across: number[]): number {
  const stacked = (_block: number, end: number) =>
    end === Number.NEGATIVE_INFINITY ? 0 : end + ITEM_GAP;
  for (const list of ranks) settleRank(list, graph.before, graph, across, stacked);
  const kept = (block: number) => across[block] ?? 0;
  for (let at = ranks.length - 2; at >= 0; at--) {
    settleRank(ranks[at] ?? [], graph.next, graph, across, kept);
  }
  const blocks = ranks.flat();
  const low = least(blocks.map((block) => across[block] ?? 0));
  for (const block of blocks) across[block] = (across[block] ?? 0) - low;
  return most(blocks.map((block) => (across[block] ?? 0) + (graph.across[block] ?? 0)));
}

/**
 * Each block's place along the flow within its group: its rank's column, centered in it.
 * Answers the group's extent along the flow.
 */
function placeAlong(graph: Graph, ranks: readonly number[][], along: number[]): number {
  let start = 0;
  for (const list of ranks) {
    const width = most(list.map((block) => graph.along[block] ?? 0));
    for (const block of list) along[block] = start + (width - (graph.along[block] ?? 0)) / 2;
    start += width + RANK_GAP;
  }
  return Math.max(0, start - RANK_GAP);
}

/**
 * Where each block goes when a flow among `nodes`, joined by `edges` (from one block's id to
 * another's), is laid out `direction`: in the order of `nodes`, the box around them starting
 * where the box around them started. An edge naming a block not among the nodes, or joining a
 * block to itself, is passed over. Node ids are expected once each; one given again is joined
 * by no edge, so it is laid out alone.
 */
export function layOutFlow(
  nodes: readonly LayoutNode[],
  edges: Iterable<{ readonly from: string; readonly to: string }>,
  direction: LayoutDirection,
): LayoutPlace[] {
  if (nodes.length === 0) return [];
  const { graph, order } = graphOf(nodes, edges, direction);
  const rank = ranksOf(graph, order);
  const along = new Array<number>(graph.count).fill(0);
  const across = new Array<number>(graph.count).fill(0);
  const extent = new Array<number>(graph.count).fill(0);
  let offset = 0;
  for (const members of groupsOf(graph, order)) {
    const ranks = orderedRanks(graph, members, rank);
    const wide = placeAcross(graph, ranks, across);
    const long = placeAlong(graph, ranks, along);
    for (const block of members) {
      across[block] = (across[block] ?? 0) + offset;
      extent[block] = long;
    }
    offset += wide + GROUP_GAP;
  }
  return placed(nodes, direction, { along, across, extent, graph });
}

/**
 * The places worked out to the right, turned for `direction` and moved to the old box's corner.
 */
function placed(
  nodes: readonly LayoutNode[],
  direction: LayoutDirection,
  laid: { along: number[]; across: number[]; extent: number[]; graph: Graph },
): LayoutPlace[] {
  const { along, across, extent } = laid;
  return turnPlaces(nodes, direction, { along, across, extent, length: laid.graph.along });
}

/**
 * Where each block goes, from places worked out as if the layout ran to the right: `along` and
 * `across` are each block's start along and across the flow, `length` its size along it and
 * `extent` the length along the flow of the group it is in. They are turned for `direction`
 * (backwards, a block runs from the far end of its group's extent) and moved so the box around
 * them starts at the top left corner of the box around `nodes`. Shared with the tree layouts.
 */
export function turnPlaces(
  nodes: readonly LayoutNode[],
  direction: LayoutDirection,
  laid: {
    readonly along: ArrayLike<number>;
    readonly across: ArrayLike<number>;
    readonly length: ArrayLike<number>;
    readonly extent: ArrayLike<number>;
  },
): LayoutPlace[] {
  const backwards = direction === "left" || direction === "up";
  const turned = nodes.map((node, at) => {
    const length = laid.length[at] ?? 0;
    const forward = laid.along[at] ?? 0;
    const along = backwards ? (laid.extent[at] ?? 0) - forward - length : forward;
    const across = laid.across[at] ?? 0;
    return runsAcross(direction)
      ? { id: node.id, x: along, y: across }
      : { id: node.id, x: across, y: along };
  });
  const left = least(nodes.map((node) => node.x));
  const top = least(nodes.map((node) => node.y));
  const newLeft = least(turned.map((place) => place.x));
  const newTop = least(turned.map((place) => place.y));
  return turned.map((place) => ({
    id: place.id,
    x: place.x - newLeft + left,
    y: place.y - newTop + top,
  }));
}
