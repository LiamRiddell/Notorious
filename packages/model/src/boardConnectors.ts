/**
 * @module
 *
 * The checks, reads and writes of a connector, its anchors, waypoints and labels.
 */
import { LoroMap } from "loro-crdt";
import { cutWhole } from "./textCut.ts";
import { firstLabelText, type LabelFields, labelsField, readLabels } from "./connectorLabels.ts";
import { labelColor, labelSize } from "./labelLook.ts";
import {
  AUTO_ANCHOR,
  CONNECTOR_ANCHOR,
  CONNECTOR_LABELS,
  CONNECTOR_WAYPOINTS,
  type ConnectorAnchor,
  type ConnectorLabel,
  type ConnectorStyle,
  type ConnectorTarget,
  isStackKey,
  LABEL_SIZE_LIMITS,
  LOCK_OWNER,
  type LockOwner,
  MAX_LABEL_TEXT,
  readAnchor,
  readTarget,
  readWaypoints,
  sameTarget,
  storedWaypoints,
  type Waypoint,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { ConnectorStyleError, isPlainStyle, readConnectorStyle } from "./blocks/connectorStyle.ts";
import { ITEM_ID, MAX_TITLE } from "./limits.ts";
import { BoardError, type Connector } from "./boardTypes.ts";
import { checkText } from "./boardTextChecks.ts";

/**
 * A stored stacking key as a read answers it: the key, or `""` when missing or malformed.
 */
function storedKey(value: unknown): string {
  return isStackKey(value) ? value : "";
}

/**
 * A connector read from its map, or undefined when an end is neither a block of `blocks` nor a
 * point on the board. A free end's anchor reads as `auto`, whatever it holds.
 */
export function readConnector(id: string, value: unknown, blocks: LoroMap): Connector | undefined {
  if (!(value instanceof LoroMap)) return undefined;
  const from = readTarget(value.get("from"));
  const to = readTarget(value.get("to"));
  if (from === undefined || to === undefined) return undefined;
  if (typeof from === "string" && !(blocks.get(from) instanceof LoroMap)) return undefined;
  if (typeof to === "string" && !(blocks.get(to) instanceof LoroMap)) return undefined;
  const labels = readLabels(value);
  return {
    id,
    from,
    to,
    label: firstLabelText(labels),
    ...labelsField(labels),
    ...waypointsField(readWaypoints(value.get(WAYPOINTS_KEY))),
    z: storedKey(value.get("z")),
    fromAnchor: typeof from === "string" ? readAnchor(value.get("fromAnchor")) : AUTO_ANCHOR,
    toAnchor: typeof to === "string" ? readAnchor(value.get("toAnchor")) : AUTO_ANCHOR,
    ...styleField(readConnectorStyle((key) => value.get(key))),
    ...connectorLockField(value),
  };
}

/**
 * A connector's stored lock as the `locked` and `lockedBy` fields it reads with: none for a line
 * that is not locked, so a board from before connector locks reads as it did. An owner that is not
 * a person or an agent with a name reads as a lock nobody is named for.
 */
function connectorLockField(
  value: LoroMap,
): { readonly locked?: true; readonly lockedBy?: LockOwner } {
  if (value.get("locked") !== true) return {};
  const owner = check(LOCK_OWNER, value.get("lockedBy"));
  return owner.ok ? { locked: true, lockedBy: owner.value } : { locked: true };
}

/**
 * A stored connector label as every write keeps it: text cut at MAX_TITLE on a whole character,
 * and anything that is not text read as no label. Only a hostile document stores a longer one
 * (a label is set whole, so two replicas cannot merge past the limit); read as it is, it made
 * the page and every replay frame holding the connector refuse them (#837). What is stored is
 * never rewritten by a read.
 */
export function readLabel(value: unknown): string {
  return typeof value === "string" ? cutWhole(value, MAX_TITLE) : "";
}

/**
 * A connector's `style` field: the style when it sets a field, nothing when it sets none, so a
 * connector drawn as the defaults draw it reads as one from before styles.
 */
export function styleField(style: ConnectorStyle): { readonly style?: ConnectorStyle } {
  return isPlainStyle(style) ? {} : { style };
}

/**
 * Runs `read`, turning a connector style refusal into the board's `bad_style`.
 */
export function lineStyle<Checked>(read: () => Checked): Checked {
  try {
    return read();
  } catch (error) {
    if (error instanceof ConnectorStyleError) throw new BoardError("bad_style", error.message);
    throw error;
  }
}

/**
 * Refuses an anchor other than `auto` on a free end, which attaches to no block: `bad_connector`.
 */
export function checkFreeAnchor(
  target: ConnectorTarget,
  anchor: ConnectorAnchor,
  what: string,
): void {
  if (typeof target !== "string" && anchor !== AUTO_ANCHOR) {
    throw new BoardError(
      "bad_connector",
      `${what}: a free end attaches to no block, so has no anchor`,
    );
  }
}

/**
 * Refuses a connector whose two ends are free at one point, which draws nothing: `bad_connector`.
 */
export function checkLength(start: ConnectorTarget, end: ConnectorTarget): void {
  if (typeof start !== "string" && typeof end !== "string" && sameTarget(start, end)) {
    throw new BoardError("bad_connector", "a connector's two free ends cannot be at one point");
  }
}

/**
 * An anchor given from outside, or a refusal naming the field: `bad_connector`.
 */
export function checkAnchor(value: unknown, what: string): ConnectorAnchor {
  const checked = check(CONNECTOR_ANCHOR, value);
  if (!checked.ok) {
    throw new BoardError(
      "bad_connector",
      `${what}: an anchor is auto, top, right, bottom, left or { x, y } fractions from 0 to 1`,
    );
  }
  return checked.value;
}

/**
 * Reads a block or connector id, or refuses it naming `what` it was.
 */
export function checkId(id: unknown, what: string): string {
  if (typeof id !== "string" || !ITEM_ID.test(id)) {
    throw new BoardError("bad_id", `${what} id must be 1 to 64 letters, digits, _ or -`);
  }
  return id;
}

/**
 * The connector's key holding its waypoints (ADR-0198).
 */
export const WAYPOINTS_KEY = "waypoints";

/**
 * A connector's `waypoints` field: the points when it has some, nothing when it has none, so a
 * connector that bends nowhere reads as one from before waypoints.
 */
export function waypointsField(
  points: Waypoint[] | undefined,
): { readonly waypoints?: Waypoint[] } {
  return points === undefined ? {} : { waypoints: points };
}

/**
 * Waypoints given from outside, checked: at most MAX_WAYPOINTS, each a finite point within the
 * board; `bad_connector` naming the problem otherwise.
 */
export function checkWaypoints(points: unknown): readonly Waypoint[] {
  const read = check(CONNECTOR_WAYPOINTS, points);
  if (!read.ok) throw new BoardError("bad_connector", `waypoints ${read.problem.message}`);
  return read.value;
}

/**
 * Stores a connector's waypoints whole, or takes the field away for none.
 */
export function writeWaypoints(connector: LoroMap, points: readonly Waypoint[]): void {
  if (points.length === 0) connector.delete(WAYPOINTS_KEY);
  else connector.set(WAYPOINTS_KEY, storedWaypoints(points));
}

/**
 * A connector's labels as an add gives them, checked: each id once, at most MAX_CONNECTOR_LABELS,
 * text from 1 to MAX_LABEL_TEXT characters, a position from 0 to 1; null when none are given and
 * the `label` string stands, stored as before labels had places. The two together are refused.
 */
export function checkAddedLabels(label: string, labels: unknown): readonly ConnectorLabel[] | null {
  if (labels === undefined) return null;
  if (label !== "") {
    throw new BoardError("bad_connector", "a connector takes a label or labels, not both");
  }
  const read = check(CONNECTOR_LABELS, labels);
  if (!read.ok) throw new BoardError("bad_connector", `labels ${read.problem.message}`);
  if (new Set(read.value.map((each) => each.id)).size !== read.value.length) {
    throw new BoardError("bad_connector", "labels name one id twice");
  }
  // A color the shape lets through may still be no palette color's, or none (#108).
  for (const label of read.value) if (label.color !== undefined) checkLabelColor(label.color);
  return read.value;
}

/**
 * The fields a label edit sets, checked: text of at most MAX_LABEL_TEXT characters (empty
 * removes the label), a position from 0 to 1, an orientation, a whole type size within
 * LABEL_SIZE_LIMITS and a text color the board takes (#108).
 */
export function checkLabelFields(fields: {
  readonly text?: unknown;
  readonly position?: unknown;
  readonly orientation?: unknown;
  readonly size?: unknown;
  readonly color?: unknown;
}): LabelFields {
  const { text, position, orientation, size, color } = fields;
  if (orientation !== undefined && orientation !== "horizontal" && orientation !== "aligned") {
    throw new BoardError("bad_connector", "a label's orientation is horizontal or aligned");
  }
  return {
    ...(text === undefined ? {} : { text: checkText(text, "label", MAX_LABEL_TEXT) }),
    ...(position === undefined ? {} : { position: checkNumber(position, "position", 0, 1) }),
    ...(orientation === undefined ? {} : { orientation }),
    ...(size === undefined ? {} : { size: checkLabelSize(size) }),
    ...(color === undefined ? {} : { color: checkLabelColor(color) }),
  };
}

/**
 * A label's type size, or refused with `bad_number` when it is not a whole number of board units
 * within LABEL_SIZE_LIMITS.
 */
function checkLabelSize(value: unknown): number {
  const size = labelSize(value);
  if (size === undefined) {
    const { min, max } = LABEL_SIZE_LIMITS;
    throw new BoardError("bad_number", `a label's size is a whole number from ${min} to ${max}`);
  }
  return size;
}

/**
 * A label's text color in its stored form, or refused with `bad_style` for `none`, a name that is
 * no palette color's, or anything that is not a color.
 */
function checkLabelColor(value: unknown): string {
  const color = labelColor(value);
  if (color === undefined) {
    throw new BoardError(
      "bad_style",
      "a label's color is a palette color's name, #rrggbb or auto, never none",
    );
  }
  return color;
}

/**
 * Reads a value that must be a finite number within bounds, or refuses it.
 */
export function checkNumber(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw new BoardError("bad_number", `${name} must be a number from ${min} to ${max}`);
  }
  return Object.is(value, -0) ? 0 : value;
}
