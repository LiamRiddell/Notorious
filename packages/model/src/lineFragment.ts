/**
 * @module
 * A copy of lines alone (ADR-0447, rule C1 of ADR-0417): lines copied without the blocks they
 * join paste as free lines, as the reference whiteboard's do. Each end on a block becomes a free
 * end where it was drawn, so the copy means the same on any board, and the fragment holds no
 * blocks. Its bounds are those of its ends and bends, which a paste centers on the point asked for.
 *
 * ```mermaid
 * flowchart LR
 *   LINES["Lines selected, drawn ends"] -->|"linesFragment: ends freed"| FRAGMENT["Fragment, no blocks"]
 *   FRAGMENT -->|"readFragment: free lines kept"| PASTE["board.blocks.paste"]
 *   PASTE -->|"boundsOfFragment: centered"| EDITS["Free lines, one change"]
 * ```
 */
import type { ConnectorTarget } from "@notorious/protocol";
import {
  type BoardFragment,
  boundsOfBlocks,
  FRAGMENT_FORMAT,
  FRAGMENT_VAULT_FORMAT,
  FRAGMENT_VERSION,
  type FragmentConnector,
  fragmentConnector,
  type FragmentResult,
  MAX_FRAGMENT_CONNECTORS,
  type SourceConnector,
} from "./fragment.ts";
import { MAX_COORDINATE } from "./limits.ts";

/**
 * A line as it is drawn: the connector and the points where its two ends sit on the board.
 */
export interface DrawnLine {
  readonly connector: SourceConnector;
  readonly from: { readonly x: number; readonly y: number };
  readonly to: { readonly x: number; readonly y: number };
}

/**
 * Whether a point is one a free end can be copied at: finite and on the board.
 */
function onBoard(point: { readonly x: number; readonly y: number }): boolean {
  return [point.x, point.y].every((value) =>
    Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE
  );
}

/**
 * An end as a copy of lines alone holds it: a free end stays, an end on a block is freed at the
 * point it was drawn, in whole board units.
 */
function freedEnd(end: ConnectorTarget, drawn: { readonly x: number; readonly y: number }) {
  return typeof end === "string" ? { x: Math.round(drawn.x), y: Math.round(drawn.y) } : end;
}

/**
 * A drawn line with both ends free, or null when an end lies off the board or both sit at one
 * point, which the board refuses.
 */
function freedLine(line: DrawnLine): FragmentConnector | null {
  const from = freedEnd(line.connector.from, line.from);
  const to = freedEnd(line.connector.to, line.to);
  if (typeof from === "string" || typeof to === "string") return null;
  if (!onBoard(from) || !onBoard(to) || (from.x === to.x && from.y === to.y)) return null;
  // An anchor says where an end sits on its block; a free end has none.
  const { fromAnchor: _from, toAnchor: _to, ...kept } = fragmentConnector(line.connector);
  return { ...kept, from, to };
}

/**
 * The fragment for lines copied alone: each line with its ends freed where they were drawn, its
 * labels, bends and style, and no blocks. Refused when no line is given, when more than
 * MAX_FRAGMENT_CONNECTORS are, or when none can be copied (every one off the board).
 */
export function linesFragment(lines: readonly DrawnLine[], board: string | null): FragmentResult {
  if (lines.length === 0) {
    return { ok: false, code: "invalid", message: "name at least one line to copy" };
  }
  if (lines.length > MAX_FRAGMENT_CONNECTORS) {
    const message = `a copy holds at most ${MAX_FRAGMENT_CONNECTORS} lines`;
    return { ok: false, code: "too_large", message };
  }
  const connectors = lines.flatMap((line) => freedLine(line) ?? []);
  if (connectors.length === 0) {
    return { ok: false, code: "invalid", message: "the lines lie past the edge of the board" };
  }
  const fragment: BoardFragment = {
    format: FRAGMENT_FORMAT,
    vault: FRAGMENT_VAULT_FORMAT,
    version: FRAGMENT_VERSION,
    origin: { board, bounds: boundsOfLines(connectors) },
    blocks: [],
    connectors,
  };
  return { ok: true, fragment };
}

/**
 * The bounds of lines' free ends and bends, or an empty one at the origin for none.
 */
function boundsOfLines(
  connectors: readonly FragmentConnector[],
): BoardFragment["origin"]["bounds"] {
  const points = connectors.flatMap((connector) => [
    ...[connector.from, connector.to].flatMap((end) => typeof end === "string" ? [] : [end]),
    ...(connector.waypoints ?? []),
  ]);
  return boundsOfBlocks(points.map((point) => ({ x: point.x, y: point.y, w: 0, h: 0 })));
}

/**
 * The bounds a paste centers: its blocks', or for a copy of lines alone its lines' ends and
 * bends. Worked out again from what the fragment holds, since one from outside may say anything.
 */
export function boundsOfFragment(fragment: BoardFragment): BoardFragment["origin"]["bounds"] {
  return fragment.blocks.length > 0
    ? boundsOfBlocks(fragment.blocks)
    : boundsOfLines(fragment.connectors);
}
