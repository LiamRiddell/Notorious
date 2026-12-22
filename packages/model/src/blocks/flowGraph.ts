/**
 * @module
 * The board read as a graph of flows (#530): each connector with a block at both ends is an edge
 * from the block at its `from` end to the block at its `to` end, the way it was drawn. What feeds
 * a block (its incomers), what it feeds (its outgoers), the connectors touching it, and every
 * block a flow reaches from it are read from here, by the `board.flow.read` command for agents
 * and by later layout and validation rules (#538, #551).
 *
 * A connector with a free end (ADR-0089) joins nothing, so it is no edge. A connector from a
 * block to itself is an edge, and the block is its own incomer and outgoer. Two connectors
 * between the same two blocks are two edges, but each block is named once among the other's
 * neighbors. The graph keeps everything in Maps, so ids such as `__proto__` are ordinary keys,
 * and answers in the order the edges were given, so every replica reads the same.
 *
 * ```mermaid
 * flowchart LR
 *   A["a"] -->|c1| B["b"]
 *   B -->|c2| C["c"]
 *   F(("free end")) -.->|"c3: no edge"| C
 * ```
 */
import type { ConnectorTarget } from "@notorious/protocol";

/**
 * A connector as the graph reads it: its id and its two ends, each a block's id or a free end.
 */
export interface FlowEdge {
  readonly id: string;
  readonly from: ConnectorTarget;
  readonly to: ConnectorTarget;
}

/**
 * Which way a flow is followed: against the connectors (`in`, what feeds a block), along them
 * (`out`, what it feeds), or both ways.
 */
export const FLOW_DIRECTIONS = Object.freeze(["in", "out", "both"] as const);

/**
 * One of `FLOW_DIRECTIONS`.
 */
export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];

/**
 * A block a flow reaches, and in how many connectors at the fewest.
 */
export interface FlowStep {
  readonly id: string;
  readonly depth: number;
}

/**
 * An edge between two blocks.
 */
interface BlockEdge {
  readonly from: string;
  readonly to: string;
}

/**
 * Adds `value` to the list kept under `key`.
 */
function keep(lists: Map<string, string[]>, key: string, value: string): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [value]);
  else list.push(value);
}

/**
 * Takes `value` out of the list kept under `key`, and the list itself once it is empty.
 */
function drop(lists: Map<string, string[]>, key: string, value: string): void {
  const list = lists.get(key);
  if (list === undefined) return;
  const at = list.indexOf(value);
  if (at >= 0) list.splice(at, 1);
  if (list.length === 0) lists.delete(key);
}

/**
 * The board's connectors as a directed graph of the blocks they join.
 */
export class FlowGraph {
  readonly #edges = new Map<string, BlockEdge>();
  readonly #leaving = new Map<string, string[]>();
  readonly #arriving = new Map<string, string[]>();

  /**
   * Reads `edges`, skipping each with a free end; an id given twice keeps its first edge.
   */
  constructor(edges: Iterable<FlowEdge> = []) {
    for (const edge of edges) this.add(edge);
  }

  /**
   * Adds one edge, as the constructor reads it: an edge with a free end, or an id the graph
   * already holds, is skipped. Answers whether it was added. A graph kept up to date as the board
   * changes (the relationship index, ADR-0320) adds and removes edges one at a time.
   */
  add(edge: FlowEdge): boolean {
    const { id, from, to } = edge;
    if (typeof from !== "string" || typeof to !== "string" || this.#edges.has(id)) return false;
    this.#edges.set(id, { from, to });
    keep(this.#leaving, from, id);
    keep(this.#arriving, to, id);
    return true;
  }

  /**
   * Removes edge `id`, answering whether the graph held it. The order of the other edges is kept.
   */
  remove(id: string): boolean {
    const edge = this.#edges.get(id);
    if (edge === undefined) return false;
    this.#edges.delete(id);
    drop(this.#leaving, edge.from, id);
    drop(this.#arriving, edge.to, id);
    return true;
  }

  /**
   * How many connectors join two blocks.
   */
  get edgeCount(): number {
    return this.#edges.size;
  }

  /**
   * The blocks connector `id` runs from and to, or undefined when it joins no two blocks.
   */
  edge(id: string): BlockEdge | undefined {
    return this.#edges.get(id);
  }

  /**
   * The blocks with a connector running to block `id`, each once.
   */
  incomers(id: string): string[] {
    return this.#neighbors(id, "in");
  }

  /**
   * The blocks a connector from block `id` runs to, each once.
   */
  outgoers(id: string): string[] {
    return this.#neighbors(id, "out");
  }

  /**
   * How many connectors leave block `id` for another block or itself, however many go to one block.
   */
  outDegree(id: string): number {
    return this.#leaving.get(id)?.length ?? 0;
  }

  /**
   * How many connectors arrive at block `id` from another block or itself, however many come from one block.
   */
  inDegree(id: string): number {
    return this.#arriving.get(id)?.length ?? 0;
  }

  /**
   * The connectors with an end on block `id` that join two blocks, each once: those leaving it,
   * then those arriving, a connector to itself among the first.
   */
  connectedEdges(id: string): string[] {
    const leaving = this.#leaving.get(id) ?? [];
    const arriving = (this.#arriving.get(id) ?? []).filter((edge) =>
      this.#edges.get(edge)?.from !== id
    );
    return [...leaving, ...arriving];
  }

  /**
   * Every block a flow from block `start` reaches within `depth` connectors, following them
   * `direction`, nearest first and each once with its fewest connectors. The start is left out,
   * even when a loop leads back to it.
   */
  reach(start: string, direction: FlowDirection, depth = Number.POSITIVE_INFINITY): FlowStep[] {
    const found = new Map<string, number>([[start, 0]]);
    const out: FlowStep[] = [];
    let ring = [start];
    // Breadth first, one ring of blocks per connector followed.
    for (let level = 1; level <= depth && ring.length > 0; level++) {
      const next: string[] = [];
      for (const id of ring) {
        for (const neighbor of this.#neighbors(id, direction)) {
          if (found.has(neighbor)) continue;
          found.set(neighbor, level);
          next.push(neighbor);
          out.push({ id: neighbor, depth: level });
        }
      }
      ring = next;
    }
    return out;
  }

  /**
   * Whether a flow runs through block `id`: another block has a connector to it and it has one
   * to another block, so removing it with reconnect joins something (#502). Loops on the block
   * count for neither.
   */
  flowsThrough(id: string): boolean {
    return this.incomers(id).some((other) => other !== id) &&
      this.outgoers(id).some((other) => other !== id);
  }

  /**
   * Whether a flow runs from block `from` to block `to` along one connector or more; from a
   * block to itself only through a loop.
   */
  hasPath(from: string, to: string): boolean {
    const seen = new Set<string>();
    const waiting = [from];
    for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
      for (const next of this.#neighbors(id, "out")) {
        if (next === to) return true;
        if (seen.has(next)) continue;
        seen.add(next);
        waiting.push(next);
      }
    }
    return false;
  }

  /**
   * The connectors with both ends among `blocks`, in the order they were given.
   */
  edgesWithin(blocks: ReadonlySet<string>): string[] {
    const out: string[] = [];
    for (const [id, edge] of this.#edges) {
      if (blocks.has(edge.from) && blocks.has(edge.to)) out.push(id);
    }
    return out;
  }

  /**
   * The blocks next to block `id` one way or both, each once, in the order of the connectors.
   */
  #neighbors(id: string, direction: FlowDirection): string[] {
    const out = new Set<string>();
    if (direction !== "in") {
      for (const edge of this.#leaving.get(id) ?? []) {
        const to = this.#edges.get(edge)?.to;
        if (to !== undefined) out.add(to);
      }
    }
    if (direction !== "out") {
      for (const edge of this.#arriving.get(id) ?? []) {
        const from = this.#edges.get(edge)?.from;
        if (from !== undefined) out.add(from);
      }
    }
    return [...out];
  }
}
