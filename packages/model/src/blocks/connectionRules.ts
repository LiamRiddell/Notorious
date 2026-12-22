/**
 * @module
 * Checking a connection before it is drawn (#538, ADR-0136): the rules a new connector, or an end
 * moved to another block, can be held to, read from the board as a graph of flows (`FlowGraph`),
 * as React Flow's validation example checks a connection before adding it. Each broken rule comes
 * back with a sentence naming the blocks, so whoever asked can say why.
 *
 * - `self`: the connector would run from a block to itself.
 * - `repeat`: the first block already has a connector to the second.
 * - `loop`: the connector would close a loop, since a flow already runs from the second block
 *   back to the first (or the two are one block).
 *
 * Beside the rules, a caller may name limits (#500, ADR-0246): the most connectors a block may have
 * leaving it (`outgoing`) or arriving at it (`incoming`). A connection that would pass one breaks
 * `outgoing_limit` or `incoming_limit`, counted in connectors, so two to one block are two.
 *
 * A free end (ADR-0089) joins nothing, so a connector with one breaks no rule. The board draws
 * every connection unless a caller names the rules to hold it to: whether a board itself refuses
 * loops is #535's question, and the canvas offers no rule or limit yet.
 *
 * ```mermaid
 * flowchart LR
 *   A["a"] --> B["b"]
 *   B --> C["c"]
 *   C -.->|"c to a: loop"| A
 *   A -.->|"a to b: repeat"| B
 * ```
 */
import type { ConnectorTarget } from "@notorious/protocol";
import type { FlowGraph } from "./flowGraph.ts";

/**
 * The rules a connection can be held to, in the order they are checked.
 */
export const CONNECTION_RULES = Object.freeze(["self", "repeat", "loop"] as const);

/**
 * One of `CONNECTION_RULES`.
 */
export type ConnectionRule = (typeof CONNECTION_RULES)[number];

/**
 * The limits a connection can be held to, in the order they are checked.
 */
export const CONNECTION_LIMITS = Object.freeze(["outgoing_limit", "incoming_limit"] as const);

/**
 * One of `CONNECTION_LIMITS`.
 */
export type ConnectionLimit = (typeof CONNECTION_LIMITS)[number];

/**
 * The most connectors a block may have leaving it and arriving at it; a side left out has none.
 */
export interface ConnectionLimits {
  readonly outgoing?: number | undefined;
  readonly incoming?: number | undefined;
}

/**
 * A rule or limit a connection breaks, and a sentence saying how.
 */
export interface BrokenRule {
  readonly rule: ConnectionRule | ConnectionLimit;
  readonly message: string;
}

/**
 * How a connection from block `from` to block `to` breaks `rule` on `graph`, or null when it
 * keeps it.
 */
function breaks(
  graph: FlowGraph,
  rule: ConnectionRule,
  from: string,
  to: string,
): string | null {
  if (rule === "self") {
    return from === to ? `a connector from ${from} would join it to itself` : null;
  }
  if (rule === "repeat") {
    return graph.outgoers(from).includes(to) ? `${from} already has a connector to ${to}` : null;
  }
  if (from === to) return `a connector from ${from} to itself is a loop`;
  return graph.hasPath(to, from)
    ? `a connector from ${from} to ${to} would close a loop: a flow already runs from ${to} to ${from}`
    : null;
}

/**
 * The limits among `limits` that a connector from `from` to `to` would pass on `graph`.
 */
function passedLimits(
  graph: FlowGraph,
  from: string,
  to: string,
  limits: ConnectionLimits,
): BrokenRule[] {
  const passed: BrokenRule[] = [];
  const { outgoing, incoming } = limits;
  if (outgoing !== undefined && graph.outDegree(from) >= outgoing) {
    passed.push({
      rule: "outgoing_limit",
      message: `${from} already has ${graph.outDegree(from)} connectors leaving it, ` +
        `the most allowed is ${outgoing}`,
    });
  }
  if (incoming !== undefined && graph.inDegree(to) >= incoming) {
    passed.push({
      rule: "incoming_limit",
      message: `${to} already has ${graph.inDegree(to)} connectors arriving at it, ` +
        `the most allowed is ${incoming}`,
    });
  }
  return passed;
}

/**
 * The rules among `rules` that a connector from `from` to `to` would break on `graph`, in the
 * order of `CONNECTION_RULES`, each named once, then the `limits` it would pass; empty when it
 * keeps them all, and always empty when either end is free. `graph` holds the board's connectors without the one being checked.
 */
export function brokenRules(
  graph: FlowGraph,
  from: ConnectorTarget,
  to: ConnectorTarget,
  rules: readonly ConnectionRule[] = CONNECTION_RULES,
  limits: ConnectionLimits = {},
): BrokenRule[] {
  if (typeof from !== "string" || typeof to !== "string") return [];
  const asked = new Set(rules);
  const broken: BrokenRule[] = [];
  for (const rule of CONNECTION_RULES) {
    if (!asked.has(rule)) continue;
    const message = breaks(graph, rule, from, to);
    if (message !== null) broken.push({ rule, message });
  }
  return [...broken, ...passedLimits(graph, from, to, limits)];
}
