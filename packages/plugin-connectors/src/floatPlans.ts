/**
 * @module
 * Floating ends (#523, ADR-0208): a connector end attached to a block with no side named (`auto`)
 * leaves the block where the line toward the other end crosses its outline, and follows the
 * blocks as they move, as React Flow's floating edges do and the reference whiteboard's connect to
 * object does.
 * `board.connector.float` turns pinned ends (a side's middle, or an exact point) into floating
 * ones on the same block, as one change; a free end and an end already floating stay as they are.
 *
 * ```mermaid
 * flowchart LR
 *   PINNED["fromAnchor: top"] -->|"board.connector.float"| FLOAT["fromAnchor: auto"]
 *   FLOAT --> DRAWN["Leaves where the line toward the other end crosses the outline"]
 * ```
 */
// The page imports the commands, so values come from the CRDT-free entry points.
import type { BoardOperation, ConnectorEnd } from "@notorious/protocol";
import { CommandError, type PlanConnector as Connector } from "@notorious/commands";

/**
 * A board as floating reads it: its connectors by id.
 */
export interface FloatSource {
  connector(id: string): Connector | undefined;
}

/**
 * Whether one end of `connector` is pinned to its block: on a block, at a side or a point.
 */
export function pinnedEnd(connector: Connector, end: ConnectorEnd): boolean {
  const target = end === "from" ? connector.from : connector.to;
  const anchor = end === "from" ? connector.fromAnchor : connector.toAnchor;
  return typeof target === "string" && anchor !== "auto";
}

/**
 * Whether any end of `connector`, or only `end` when one is named, is pinned.
 */
export function floats(connector: Connector, end?: ConnectorEnd): boolean {
  const ends: readonly ConnectorEnd[] = end === undefined ? ["from", "to"] : [end];
  return ends.every((each) => !pinnedEnd(connector, each));
}

/**
 * The edits that float the pinned ends of connectors `ids`, both ends or only `end`: one reconnect
 * to the same block with an `auto` anchor for each. Refuses a connector that is not there
 * (`missing`), before anything changes; answers no edits when every end already floats or is free.
 */
export function planFloat(
  source: FloatSource,
  ids: readonly string[],
  end?: ConnectorEnd,
): BoardOperation[] {
  const ends: readonly ConnectorEnd[] = end === undefined ? ["from", "to"] : [end];
  const operations: BoardOperation[] = [];
  for (const id of ids) {
    const connector = source.connector(id);
    if (connector === undefined) throw new CommandError("missing", `no connector ${id}`);
    for (const each of ends) {
      const block = each === "from" ? connector.from : connector.to;
      if (typeof block !== "string" || !pinnedEnd(connector, each)) continue;
      operations.push({ action: "reconnect", id, end: each, block, anchor: "auto" });
    }
  }
  return operations;
}
