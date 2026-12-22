/**
 * @module
 * Removing a block without breaking the flow through it (#502, ADR-0135): before the block goes,
 * each block with a connector to it is joined to each block it has a connector to, so a process
 * runs on around the step taken out, as React Flow's delete middle node example does.
 *
 * - A new connector runs from the block feeding the removed one to the block it fed, and is drawn
 *   as the connector that arrived was: its style, its label and its start's anchor, with the end's
 *   anchor of the connector that left.
 * - A pair already joined that way is left as it is, and a block that both fed and was fed by the
 *   removed one is not joined to itself.
 * - A connector with a free end (ADR-0089), one from the block to itself, and one to a block the
 *   same removal takes join nothing.
 * - Joining every feeder to every block fed can be large: more than `MAX_RECONNECTED` new
 *   connectors is refused as `invalid`, before anything changes.
 *
 * ```mermaid
 * flowchart LR
 *   A["Idea"] -->|"c1"| X["Draft (removed)"]
 *   X -->|"c2"| B["Review"]
 *   A -.->|"new, drawn as c1"| B
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { Board, Connector } from "@notorious/model";
import { newCopyId } from "@notorious/model/fragment";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError } from "./registry.ts";

/**
 * The most connectors one removal adds to join what fed a block to what it fed.
 */
export const MAX_RECONNECTED = 1_000;

/**
 * A board as reconnecting reads it.
 */
export interface ReconnectSource {
  /**
   * The connectors with an end on block `id`, in the board's order.
   */
  connectorsTouching(id: string): readonly Connector[];
  /**
   * Whether a connector `id` is on the board, so a new one takes another id.
   */
  hasConnector(id: string): boolean;
}

/**
 * `board` as reconnecting reads it.
 */
export function boardReconnectSource(board: Board): ReconnectSource {
  return {
    connectorsTouching: (id) => board.connectorsTouching(id),
    hasConnector: (id) => board.connector(id) !== undefined,
  };
}

/**
 * The connectors arriving at block `id` from other blocks the removal keeps, and those leaving it
 * for them, each other block once, the first connector between them speaking for it.
 */
function flowThrough(source: ReconnectSource, id: string, removed: ReadonlySet<string>) {
  const arriving = new Map<string, Connector>();
  const leaving = new Map<string, Connector>();
  for (const connector of source.connectorsTouching(id)) {
    const { from, to } = connector;
    if (typeof from !== "string" || typeof to !== "string" || from === to) continue;
    if (to === id && !removed.has(from) && !arriving.has(from)) arriving.set(from, connector);
    if (from === id && !removed.has(to) && !leaving.has(to)) leaving.set(to, connector);
  }
  return { arriving, leaving };
}

/**
 * The blocks `from` already has a connector to.
 */
function joinedFrom(source: ReconnectSource, from: string): Set<string> {
  const targets = new Set<string>();
  for (const connector of source.connectorsTouching(from)) {
    if (connector.from === from && typeof connector.to === "string") targets.add(connector.to);
  }
  return targets;
}

/**
 * The new connector from `arrived`'s start to `left`'s end, drawn as `arrived` is.
 */
function joining(id: string, arrived: Connector, left: Connector): BoardOperation {
  return {
    action: "connect",
    id,
    from: arrived.from,
    to: left.to,
    // Its labels whole (ADR-0176), or a connector read without them its one label.
    ...(arrived.labels !== undefined
      ? { labels: arrived.labels.map((each) => ({ ...each })) }
      : arrived.label === ""
      ? {}
      : { label: arrived.label }),
    ...(arrived.fromAnchor === "auto" ? {} : { fromAnchor: arrived.fromAnchor }),
    ...(left.toAnchor === "auto" ? {} : { toAnchor: left.toAnchor }),
    ...(arrived.style === undefined ? {} : { style: arrived.style }),
  };
}

/**
 * The connectors that keep the flow through block `id` when it is removed along with `removed`
 * (which holds `id`): each block feeding it joined to each block it feeds, unless already joined.
 * Refused `invalid` past `MAX_RECONNECTED`; a block that is not there joins nothing, and its
 * removal is left to the board to refuse.
 */
export function planReconnect(
  source: ReconnectSource,
  id: string,
  removed: ReadonlySet<string>,
): BoardOperation[] {
  const { arriving, leaving } = flowThrough(source, id, removed);
  const count = arriving.size * leaving.size;
  if (count > MAX_RECONNECTED) {
    throw new CommandError(
      "invalid",
      `reconnect: ${arriving.size} blocks feed ${id} and it feeds ${leaving.size}; joining each ` +
        `to each would add ${count} connectors, more than ${MAX_RECONNECTED}`,
    );
  }
  const made = new Set<string>();
  const taken = (candidate: string) => made.has(candidate) || source.hasConnector(candidate);
  const operations: BoardOperation[] = [];
  for (const [from, arrived] of arriving) {
    const already = joinedFrom(source, from);
    for (const [to, left] of leaving) {
      if (to === from || already.has(to)) continue;
      const newId = newCopyId("c", taken);
      made.add(newId);
      operations.push(joining(newId, arrived, left));
    }
  }
  return operations;
}
