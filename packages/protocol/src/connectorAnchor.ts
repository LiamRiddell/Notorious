/**
 * @module
 * Where each end of a connector attaches to its block (ADR-0083): `auto`, which reference
 * whiteboard calls a center to center connection and which leaves the block where the line between
 * the two blocks' middles crosses its edge, the middle of one side (`top`, `right`, `bottom` or
 * `left`), or an exact point given as fractions of the block's box from its top left corner,
 * `{ x, y }` from 0 to 1. A fraction travels as written, minus zero read as zero, so every replica
 * stores the same value. A read answers `auto` for an end that holds no anchor or one this build
 * cannot read, so a board from before anchors draws every end as `auto`.
 *
 * An end may also be free (ADR-0089): it holds a point on the board instead of a block's id, as
 * a line drawn on the empty board does in the reference whiteboard, and its anchor is never read.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["connect, reconnect"] -->|"CONNECTOR_ANCHOR"| STORED["fromAnchor, toAnchor"]
 *   STORED -->|"readAnchor: missing or malformed is auto"| VIEW["A connector as read"]
 * ```
 */
import { type Infer, number, object, oneOf, union } from "@notorious/validation";

/**
 * The sides of a block an end can attach to, by the middle of each.
 */
export const CONNECTOR_SIDES = Object.freeze(["top", "right", "bottom", "left"] as const);

/**
 * One side of a block.
 */
export type ConnectorSide = (typeof CONNECTOR_SIDES)[number];

/**
 * The anchors given by name: `auto`, or the middle of a side.
 */
export const NAMED_ANCHORS = Object.freeze(["auto", ...CONNECTOR_SIDES] as const);

/**
 * The two ends of a connector, as a `reconnect` edit names the one it moves.
 */
export const CONNECTOR_ENDS = Object.freeze(["from", "to"] as const);

/**
 * One end of a connector.
 */
export type ConnectorEnd = (typeof CONNECTOR_ENDS)[number];

/**
 * A fraction of a block's width or height, from its left or top edge.
 */
const FRACTION = number({ min: 0, max: 1, description: "A fraction of the block, 0 to 1" });

/**
 * Where an end attaches: `auto`, a side's middle, or an exact point as fractions of the block.
 */
export const CONNECTOR_ANCHOR = union([
  oneOf(
    NAMED_ANCHORS,
    "auto (where the line between the two blocks' middles leaves this one) or a side's middle",
  ),
  object({ x: FRACTION, y: FRACTION }),
]);

/**
 * Where an end attaches.
 */
export type ConnectorAnchor = Infer<typeof CONNECTOR_ANCHOR>;

/**
 * The anchor of an end that names none.
 */
export const AUTO_ANCHOR: ConnectorAnchor = "auto";

/**
 * The named anchors, for names from outside: a `Set`, so `__proto__` is no anchor.
 */
const NAMED_ANCHOR_SET: ReadonlySet<string> = new Set(NAMED_ANCHORS);

/**
 * Whether a value is a fraction an anchor may hold: a finite number from 0 to 1.
 */
function isFraction(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

/**
 * A stored anchor as a read answers it: the anchor, a point as a fresh frozen object with minus
 * zero read as zero, or `auto` for a value that is none (missing, malformed, or from a newer
 * build). Never throws.
 */
export function readAnchor(value: unknown): ConnectorAnchor {
  if (typeof value === "string") {
    return NAMED_ANCHOR_SET.has(value) ? namedAnchor(value) : AUTO_ANCHOR;
  }
  if (typeof value !== "object" || value === null) return AUTO_ANCHOR;
  const x: unknown = Reflect.get(value, "x");
  const y: unknown = Reflect.get(value, "y");
  if (!isFraction(x) || !isFraction(y)) return AUTO_ANCHOR;
  return Object.freeze({ x: x + 0, y: y + 0 });
}

/**
 * A named anchor's own value, matched from the list so the type follows.
 */
function namedAnchor(value: string): ConnectorAnchor {
  return NAMED_ANCHORS.find((name) => name === value) ?? AUTO_ANCHOR;
}

/**
 * Whether two anchors are the same: the same name, or the same point.
 */
export function sameAnchor(one: ConnectorAnchor, other: ConnectorAnchor): boolean {
  if (typeof one === "string" || typeof other === "string") return one === other;
  return one.x === other.x && one.y === other.y;
}

/**
 * An anchor as stored: a name as it is, a point as a plain object of its two fractions.
 */
export function storedAnchor(anchor: ConnectorAnchor): string | { x: number; y: number } {
  return typeof anchor === "string" ? anchor : { x: anchor.x, y: anchor.y };
}

/**
 * How far from the origin a free end may lie, as the board allows a block (`MAX_COORDINATE`).
 */
const END_LIMIT = 1e9;

/**
 * A position on the board a free end holds.
 */
const END_COORDINATE = number({
  min: -END_LIMIT,
  max: END_LIMIT,
  description: "A board coordinate",
});

/**
 * A free end (ADR-0089): a point on the board, in board coordinates, that the end stays at
 * whatever moves around it.
 */
export const FREE_END = object({ x: END_COORDINATE, y: END_COORDINATE });

/**
 * A free end's point on the board.
 */
export type FreeEnd = Infer<typeof FREE_END>;

/**
 * What one end of a connector holds (ADR-0089): the id of the block it attaches to, or a point on
 * the board for a free end.
 */
export type ConnectorTarget = string | FreeEnd;

/**
 * Whether a value is a coordinate a free end may hold: a finite number within the board.
 */
function isEndCoordinate(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= END_LIMIT;
}

/**
 * A stored end as a read answers it: a block's id as it is (whether that block still exists is
 * the board's to say), a free end as a fresh frozen point with minus zero read as zero, or
 * undefined for a value that is neither, so the connector is left out. Never throws.
 */
export function readTarget(value: unknown): ConnectorTarget | undefined {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null) return undefined;
  const x: unknown = Reflect.get(value, "x");
  const y: unknown = Reflect.get(value, "y");
  if (!isEndCoordinate(x) || !isEndCoordinate(y)) return undefined;
  return Object.freeze({ x: x + 0, y: y + 0 });
}

/**
 * The block an end attaches to, or null for a free end.
 */
export function targetBlock(target: ConnectorTarget): string | null {
  return typeof target === "string" ? target : null;
}

/**
 * Whether two ends hold the same: the same block, or the same point.
 */
export function sameTarget(one: ConnectorTarget, other: ConnectorTarget): boolean {
  if (typeof one === "string" || typeof other === "string") return one === other;
  return one.x === other.x && one.y === other.y;
}

/**
 * An end as stored: a block's id as it is, a free end as a plain object of its two coordinates.
 */
export function storedTarget(target: ConnectorTarget): string | { x: number; y: number } {
  return typeof target === "string" ? target : { x: target.x, y: target.y };
}
