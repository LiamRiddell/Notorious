/**
 * @module
 * The blocks a fold puts away (#550, ADR-0139), as React Flow's expand and collapse example
 * hides a node's subtree: a block folded away shows itself but none of the blocks only a flow from
 * it reaches. A block stays shown while any flow into it comes from a block that is shown and not
 * folded, so a block two flows meet is hidden only when both are folded away; what a hidden frame
 * or group holds goes with it.
 *
 * It is worked out from the blocks a fold reaches: one stays shown when a shown, unfolded block
 * outside them feeds it, or when it is a folded block nothing outside its own loop feeds (a fold
 * never hides itself); then everything a shown, unfolded block feeds is shown, and the rest is
 * hidden. So a loop downstream of a fold hides with it rather than holding itself up, and the
 * same folds hide the same blocks on every replica.
 *
 * ```mermaid
 * flowchart LR
 *   F["folded block: shown"] --> A["only fed by F: hidden"]
 *   A --> B["only fed by A: hidden"]
 *   F --> M["also fed by a shown block S: shown"]
 *   S["S"] --> M
 * ```
 */
import type { FlowGraph } from "./flowGraph.ts";

/**
 * The blocks reached from `folded` along the flows, the folded blocks themselves only when
 * another folded block reaches them.
 */
function reachedFrom(graph: FlowGraph, folded: ReadonlySet<string>): Set<string> {
  const reached = new Set<string>();
  const queue: string[] = [];
  for (const id of folded) queue.push(...graph.outgoers(id));
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head] ?? "";
    if (reached.has(id)) continue;
    reached.add(id);
    queue.push(...graph.outgoers(id));
  }
  return reached;
}

/**
 * The strongly connected parts of the blocks `among`, joined by `graph`'s flows between them
 * (Tarjan's walk, without recursion): each block's part, numbered from 0.
 */
function partsOf(graph: FlowGraph, among: ReadonlySet<string>): Map<string, number> {
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const part = new Map<string, number>();
  const stack: string[] = [];
  // Each block's targets among them, read once, so a block with many flows costs no more per step.
  const targets = new Map<string, string[]>();
  const targetsOf = (id: string): string[] => {
    let found = targets.get(id);
    if (found === undefined) {
      found = graph.outgoers(id).filter((target) => among.has(target));
      targets.set(id, found);
    }
    return found;
  };
  let parts = 0;
  for (const root of among) {
    if (order.has(root)) continue;
    const walk: [string, number][] = [[root, 0]];
    order.set(root, order.size);
    low.set(root, order.size - 1);
    stack.push(root);
    while (walk.length > 0) {
      const top = walk[walk.length - 1];
      if (top === undefined) break;
      const [id, next] = top;
      const target = targetsOf(id)[next];
      if (target !== undefined) {
        top[1] = next + 1;
        if (!order.has(target)) {
          order.set(target, order.size);
          low.set(target, order.size - 1);
          stack.push(target);
          walk.push([target, 0]);
        } else if (!part.has(target)) {
          low.set(id, Math.min(low.get(id) ?? 0, order.get(target) ?? 0));
        }
        continue;
      }
      walk.pop();
      const parent = walk[walk.length - 1]?.[0];
      if (parent !== undefined) low.set(parent, Math.min(low.get(parent) ?? 0, low.get(id) ?? 0));
      if (low.get(id) !== order.get(id)) continue;
      // `id` roots a part: everything above it on the stack is in it.
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        part.set(member, parts);
        if (member === id) break;
      }
      parts++;
    }
  }
  return part;
}

/**
 * The blocks among `reached` that stay shown: each a shown, unfolded block outside them feeds;
 * each folded block nothing outside its own loop feeds, since a fold never hides itself; and
 * everything a shown, unfolded block among them feeds.
 */
function shownAmong(
  graph: FlowGraph,
  reached: ReadonlySet<string>,
  folds: ReadonlySet<string>,
): Set<string> {
  const among = new Set([...reached, ...folds]);
  const part = partsOf(graph, among);
  const fedFromOutside = new Set<number>();
  for (const id of among) {
    for (const from of graph.incomers(id)) {
      if (among.has(from) && part.get(from) !== part.get(id)) fedFromOutside.add(part.get(id) ?? 0);
    }
  }
  const shown = new Set<string>();
  for (const id of reached) {
    const heldUp = graph.incomers(id).some((from) => !among.has(from) && !folds.has(from));
    const root = folds.has(id) && !fedFromOutside.has(part.get(id) ?? 0);
    if (heldUp || root) shown.add(id);
  }
  // What a shown, unfolded block feeds is shown, and so on down the flow.
  const queue = [...shown, ...[...folds].filter((id) => !reached.has(id))];
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head] ?? "";
    if (folds.has(id)) continue;
    for (const next of graph.outgoers(id)) {
      if (!reached.has(next) || shown.has(next)) continue;
      shown.add(next);
      queue.push(next);
    }
  }
  return shown;
}

/**
 * The blocks the folds of `folded` put away, read from `graph`: those only a flow from a folded
 * block reaches, and with `parents` (each block's frame or group, or null) what a hidden block
 * holds at any depth. A folded block a fold upstream puts away is hidden too, and still keeps
 * what it leads to folded; a folded block is never put away by its own fold, even in a loop.
 */
export function foldedAway(
  graph: FlowGraph,
  folded: Iterable<string>,
  parents?: ReadonlyMap<string, string | null>,
): Set<string> {
  const folds = new Set(folded);
  const reached = reachedFrom(graph, folds);
  const shown = shownAmong(graph, reached, folds);
  const hidden = new Set([...reached].filter((id) => !shown.has(id)));
  return parents === undefined ? hidden : withContents(hidden, parents);
}

/**
 * `hidden` and every block whose frame or group, at any depth, is among them. Each block's answer
 * is kept once found, so a long line of frames costs one walk, and a loop of parents is walked once.
 */
function withContents(
  hidden: Set<string>,
  parents: ReadonlyMap<string, string | null>,
): Set<string> {
  if (hidden.size === 0) return hidden;
  const inside = new Map<string, boolean>();
  for (const id of parents.keys()) {
    if (inside.has(id)) continue;
    const path = [id];
    const seen = new Set(path);
    let found = false;
    for (let parent = parents.get(id); typeof parent === "string"; parent = parents.get(parent)) {
      if (hidden.has(parent)) {
        found = true;
        break;
      }
      const known = inside.get(parent);
      if (known !== undefined) {
        found = known;
        break;
      }
      if (seen.has(parent)) break;
      seen.add(parent);
      path.push(parent);
    }
    // Every block on the walk has the same parents above it, so the same answer.
    for (const each of path) inside.set(each, found);
  }
  const out = new Set(hidden);
  for (const [id, within] of inside) if (within) out.add(id);
  return out;
}

/**
 * How many blocks folding `id` alone puts away, for the count a folded block shows: those only a
 * flow from it reaches, with what they hold when `parents` is given.
 */
export function foldedCount(
  graph: FlowGraph,
  id: string,
  parents?: ReadonlyMap<string, string | null>,
): number {
  const hidden = foldedAway(graph, [id], parents);
  hidden.delete(id);
  return hidden.size;
}
