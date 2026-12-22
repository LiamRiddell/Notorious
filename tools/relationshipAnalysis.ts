/**
 * @module
 *
 * The facts the relationship questions of the measurement (#1262) are answered from, worked out
 * from the relationship graph by code so every answer is exact: which blocks an arrow leads to
 * and from, every connector a block touches, which blocks sit in a directed cycle, the shortest
 * path following arrows and how many such paths there are, and what each frame holds.
 *
 * ```mermaid
 * flowchart LR
 *   GRAPH["relationship graph"] --> ARROWS["arrows: forward, backward, both ways"]
 *   ARROWS --> CYCLES["strongly connected parts"]
 *   ARROWS --> PATHS["breadth first paths, counted"]
 *   GRAPH --> TOUCHES["connectors each block touches"]
 *   GRAPH --> FRAMES["what each frame holds"]
 * ```
 */
import { nestingOf, type RelationshipGraph } from "./relationshipGraph.ts";

/**
 * A board's relationships, indexed for answering questions.
 */
export interface Analysis {
  readonly graph: RelationshipGraph;
  /**
   * The blocks an arrow leads to from each block: a two-way connector leads both ways, a plain
   * line neither.
   */
  readonly next: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * The blocks an arrow leads from into each block.
   */
  readonly previous: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * How many connectors of any look touch each block.
   */
  readonly touches: ReadonlyMap<string, number>;
  /**
   * The blocks each container holds directly.
   */
  readonly children: ReadonlyMap<string, readonly string[]>;
  readonly containers: ReadonlySet<string>;
  /**
   * The label of each block, by id.
   */
  readonly labels: ReadonlyMap<string, string>;
}

/**
 * Adds `value` to the set `key` holds in `map`.
 */
function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const set = map.get(key) ?? new Set<string>();
  set.add(value);
  map.set(key, set);
}

/**
 * Indexes `graph` for answering questions.
 */
export function analyze(graph: RelationshipGraph): Analysis {
  const next = new Map<string, Set<string>>();
  const previous = new Map<string, Set<string>>();
  const touches = new Map<string, number>();
  const arrow = (from: string, to: string): void => {
    addTo(next, from, to);
    addTo(previous, to, from);
  };
  for (const link of graph.links) {
    touches.set(link.from, (touches.get(link.from) ?? 0) + 1);
    touches.set(link.to, (touches.get(link.to) ?? 0) + 1);
    if (link.direction === "forward" || link.direction === "both") arrow(link.from, link.to);
    if (link.direction === "backward" || link.direction === "both") arrow(link.to, link.from);
  }
  const nesting = nestingOf(graph);
  const children = new Map(
    [...nesting.children].map(([id, blocks]) => [id, blocks.map((block) => block.id)]),
  );
  const labels = new Map(graph.blocks.map((block) => [block.id, block.label]));
  return { graph, next, previous, touches, children, containers: nesting.containers, labels };
}

/**
 * The blocks reached from `start` in one or two arrows, `start` itself left out.
 */
export function withinTwoSteps(analysis: Analysis, start: string): Set<string> {
  const reached = new Set<string>();
  for (const first of analysis.next.get(start) ?? []) {
    reached.add(first);
    for (const second of analysis.next.get(first) ?? []) reached.add(second);
  }
  reached.delete(start);
  return reached;
}

/**
 * The blocks of the directed cycle part `start` belongs to: every block that both reaches it and
 * is reached from it by arrows. Empty when it is in no cycle.
 */
export function cycleThrough(analysis: Analysis, start: string): Set<string> {
  const forward = reachable(analysis.next, start);
  const backward = reachable(analysis.previous, start);
  const part = new Set([...forward].filter((id) => backward.has(id)));
  return part.has(start) ? part : new Set();
}

/**
 * Every block reached from `start` by one or more steps of `edges`.
 */
function reachable(edges: ReadonlyMap<string, ReadonlySet<string>>, start: string): Set<string> {
  const seen = new Set<string>();
  const queue = [...(edges.get(start) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    queue.push(...(edges.get(id) ?? []));
  }
  return seen;
}

/**
 * The shortest paths following arrows from one block to every block it reaches.
 */
export interface PathsFrom {
  readonly from: string;
  /**
   * The block before each one on a shortest path to it.
   */
  readonly parent: ReadonlyMap<string, string>;
  /**
   * How many shortest paths lead to each block.
   */
  readonly ways: ReadonlyMap<string, number>;
}

/**
 * A shortest path following arrows from `from` to `to`, and how many shortest paths there are;
 * an empty path and a count of 0 when none leads there.
 */
export function shortestPath(
  analysis: Analysis,
  from: string,
  to: string,
): { readonly path: readonly string[]; readonly count: number } {
  return pathTo(pathsFrom(analysis, from), to);
}

/**
 * The shortest path to `to` among `paths`, and how many there are.
 */
export function pathTo(
  paths: PathsFrom,
  to: string,
): { readonly path: readonly string[]; readonly count: number } {
  if (!paths.parent.has(to) || paths.from === to) return { path: [], count: 0 };
  const path = [to];
  for (let id = paths.parent.get(to); id !== undefined; id = paths.parent.get(id)) {
    path.unshift(id);
  }
  return { path, count: paths.ways.get(to) ?? 0 };
}

/**
 * The shortest paths following arrows from `from` to every block it reaches.
 */
export function pathsFrom(analysis: Analysis, from: string): PathsFrom {
  const distance = new Map<string, number>([[from, 0]]);
  const ways = new Map<string, number>([[from, 1]]);
  const parent = new Map<string, string>();
  const queue = [from];
  // Breadth first, counting the shortest ways into each block as they are found.
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i];
    if (id === undefined) continue;
    const here = distance.get(id) ?? 0;
    for (const step of analysis.next.get(id) ?? []) {
      const known = distance.get(step);
      if (known === undefined) {
        distance.set(step, here + 1);
        ways.set(step, ways.get(id) ?? 0);
        parent.set(step, id);
        queue.push(step);
      } else if (known === here + 1) {
        ways.set(step, (ways.get(step) ?? 0) + (ways.get(id) ?? 0));
      }
    }
  }
  return { from, parent, ways };
}

/**
 * Every block inside container `id`, at any depth.
 */
export function inside(analysis: Analysis, id: string): Set<string> {
  const found = new Set<string>();
  const queue = [...(analysis.children.get(id) ?? [])];
  for (let i = 0; i < queue.length; i++) {
    const child = queue[i];
    if (child === undefined || found.has(child)) continue;
    found.add(child);
    queue.push(...(analysis.children.get(child) ?? []));
  }
  return found;
}
