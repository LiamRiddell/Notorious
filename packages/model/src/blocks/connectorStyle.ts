/**
 * @module
 * A connector's style on the board (ADR-0100): checked from outside, written into the
 * connector's map one key per field (`style.endCap`, as a block keeps its style), and read back
 * field by field, so one malformed field costs only itself and a field a newer build wrote reads
 * as its default and stays stored as it is. A color is a board palette name, `auto` for the
 * theme's connector color, or `#rrggbb`; `none` draws no line and is refused.
 *
 * ```mermaid
 * flowchart LR
 *   GIVEN["Style or patch from outside"] -->|"checkConnectorStyle"| CHECKED["Shape, then the palette"]
 *   CHECKED -->|"writeConnectorStyle: null deletes"| MAP["style.startCap, style.width, ..."]
 *   MAP -->|"readConnectorStyle"| READ["The fields it sets"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  CONNECTOR_STYLE,
  CONNECTOR_STYLE_FIELDS,
  CONNECTOR_STYLE_PATCH,
  CONNECTOR_STYLE_VALUES,
  type ConnectorStyle,
  type ConnectorStyleField,
  type ConnectorStylePatch,
  isHexColor,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { BOARD_COLORS, isBoardColor } from "../palette.ts";

/**
 * The key each connector style field is stored under in a connector's map.
 */
export const CONNECTOR_STYLE_KEYS = Object.freeze(
  {
    shape: "style.shape",
    startCap: "style.startCap",
    endCap: "style.endCap",
    stroke: "style.stroke",
    width: "style.width",
    color: "style.color",
    opacity: "style.opacity",
    flow: "style.flow",
    jumps: "style.jumps",
    avoid: "style.avoid",
  } as const satisfies Record<ConnectorStyleField, string>,
);

/**
 * The parts of a connector's map the style is written into and read from: a `LoroMap`, as the
 * board holds it, named by what it does so this module loads without Loro.
 */
export interface StyleMap {
  get(key: string): unknown;
  set(key: string, value: string | number): unknown;
  delete(key: string): unknown;
}

/**
 * Why a connector style was refused, naming the field.
 */
export class ConnectorStyleError extends ArgumentError {
  constructor(message: string) {
    super({ message });
    this.name = "ConnectorStyleError";
  }
}

/**
 * Whether a color is one a line may take: a board color's name, `auto`, or `#rrggbb`.
 */
export function isLineColor(value: unknown): value is string {
  return value === "auto" || isBoardColor(value) || isHexColor(value);
}

/**
 * Refuses a color no line takes, naming the field.
 */
function checkColor(style: ConnectorStyle | ConnectorStylePatch, what: string): void {
  const color = style.color;
  if (color === undefined || color === null || isLineColor(color)) return;
  throw new ConnectorStyleError(
    `${what}.color: a line's color is auto, #rrggbb or one of ${BOARD_COLORS.join(", ")}`,
  );
}

/**
 * Frozen patches already read, by the patch given, so one command restyling 10,000 connectors
 * reads its shared patch once.
 */
const READ_PATCHES = new WeakMap<object, ConnectorStylePatch>();

/**
 * A connector style given from outside, read (a hex code in its one form) and checked, or a
 * `ConnectorStyleError` naming the first field that is wrong.
 */
export function checkConnectorStyle(style: unknown, what = "style"): ConnectorStyle {
  const read = check(CONNECTOR_STYLE, style, what);
  if (!read.ok) throw new ConnectorStyleError(`${read.problem.path} ${read.problem.message}`);
  checkColor(read.value, what);
  return read.value;
}

/**
 * A connector style patch given from outside, read and checked the same way: null resets a
 * field.
 */
export function checkConnectorStylePatch(patch: unknown, what = "style"): ConnectorStylePatch {
  const known = typeof patch === "object" && patch !== null ? READ_PATCHES.get(patch) : undefined;
  if (known !== undefined) return known;
  const read = check(CONNECTOR_STYLE_PATCH, patch, what);
  if (!read.ok) throw new ConnectorStyleError(`${read.problem.path} ${read.problem.message}`);
  checkColor(read.value, what);
  if (typeof patch === "object" && patch !== null && Object.isFrozen(patch)) {
    READ_PATCHES.set(patch, read.value);
  }
  return read.value;
}

/**
 * Writes each field of a checked style or patch into a connector's map: a value is set, and null
 * deletes the key so the field reads as its default again. Each field is its own key, so two
 * writers changing different fields of one connector both keep their change. A straight shape, a
 * still flow, jumps off and avoid off are never stored (#57, #514, #165, #522): a connector
 * without one reads the default, as every line from before the field does, so a field set to its
 * default is stored as one of those.
 */
export function writeConnectorStyle(
  connector: StyleMap,
  style: ConnectorStyle | ConnectorStylePatch,
): void {
  for (const field of CONNECTOR_STYLE_FIELDS) {
    if (!Object.hasOwn(style, field)) continue;
    const value: unknown = Reflect.get(style, field);
    if (
      value === null || (field === "shape" && value === "straight") ||
      (field === "flow" && value === "none") || (field === "jumps" && value === "off") ||
      (field === "avoid" && value === "off")
    ) {
      connector.delete(CONNECTOR_STYLE_KEYS[field]);
    } else if (typeof value === "string" || typeof value === "number") {
      connector.set(CONNECTOR_STYLE_KEYS[field], value);
    }
  }
}

/**
 * One stored field, or undefined when it is missing or this build cannot read it.
 */
function readField(field: ConnectorStyleField, value: unknown): string | number | undefined {
  if (value === undefined) return undefined;
  const read = check(CONNECTOR_STYLE_VALUES[field], value);
  if (!read.ok) return undefined;
  if (field === "color" && !isLineColor(read.value)) return undefined;
  return typeof read.value === "string" || typeof read.value === "number" ? read.value : undefined;
}

/**
 * The style fields a connector holds, read one by one through `get` (a connector's map, or its
 * plain value's keys): a field missing, malformed or naming something this build does not know
 * is left out, so it reads as its default.
 */
export function readConnectorStyle(get: (key: string) => unknown): ConnectorStyle {
  const style: Record<string, string | number> = {};
  for (const field of CONNECTOR_STYLE_FIELDS) {
    const value = readField(field, get(CONNECTOR_STYLE_KEYS[field]));
    if (value !== undefined) style[field] = value;
  }
  // Each field was read through its own schema, so the whole reads as a style.
  const whole = check(CONNECTOR_STYLE, style);
  return whole.ok ? whole.value : {};
}

/**
 * One style field as stored, for an undo's expectations: its value, or null when unset.
 */
export function storedConnectorField(
  connector: StyleMap,
  field: ConnectorStyleField,
): string | number | null {
  const value: unknown = connector.get(CONNECTOR_STYLE_KEYS[field]);
  return typeof value === "string" || typeof value === "number" ? value : null;
}

/**
 * Whether a style sets no field.
 */
export function isPlainStyle(style: ConnectorStyle | undefined): boolean {
  return style === undefined ||
    CONNECTOR_STYLE_FIELDS.every((field: ConnectorStyleField) => style[field] === undefined);
}

/**
 * The style fields of a plain value, `{ endCap: "none", width: 4 }` as a JSON Canvas edge's
 * `notoriousLine` holds it, read one by one as a connector's map is: anything else is left out.
 */
export function plainConnectorStyle(value: unknown): ConnectorStyle {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return readConnectorStyle((key) => {
    const field = CONNECTOR_STYLE_FIELDS.find((name) => CONNECTOR_STYLE_KEYS[name] === key);
    return field !== undefined && Object.hasOwn(value, field)
      ? Reflect.get(value, field)
      : undefined;
  });
}
