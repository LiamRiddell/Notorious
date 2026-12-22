/**
 * @module
 * How a connector is drawn (ADR-0100), as the reference whiteboard's connector style names it: the
 * cap on each end (`startCap`, `endCap`), whether the line is solid, dashed or dotted (`stroke`),
 * its width in board units from 1 to 24, its color and its opacity. A field left out reads as its
 * default (no start cap, a stealth arrowhead at the end, a solid line 2 units wide in the theme's
 * connector color, opaque), so a connector from before styles draws as it did. The protocol checks
 * only the shape: a color is a lower-case name or a hex code, written lower case with six digits.
 * Which names are colors is the board's to say (`@notorious/model`), and it refuses the rest by
 * name.
 *
 * ```mermaid
 * flowchart LR
 *   PATCH["ConnectorStylePatch: a field set, or null to reset it"] --> SHAPE["Caps, strokes, ranges, color shape"]
 *   SHAPE --> BOARD["The board: palette names, auto, #rrggbb"]
 *   BOARD --> STORED["Connector style: fields set, absent ones read as defaults"]
 * ```
 */
import {
  describe,
  type Infer,
  nullable,
  number,
  object,
  oneOf,
  optional,
} from "@notorious/validation";
import { BORDER_STYLES, STYLE_FIELD_VALUES, STYLE_LIMITS } from "./style.ts";

/**
 * Every cap an end may take, by the reference whiteboard's names (its Web SDK's `startStrokeCap`
 * and `endStrokeCap`): none, the arrowheads, the triangles, diamonds and ovals (filled or open),
 * and the entity relationship caps.
 */
export const CONNECTOR_CAPS = Object.freeze(
  [
    "none",
    "stealth",
    "rounded_stealth",
    "arrow",
    "filled_triangle",
    "triangle",
    "filled_diamond",
    "diamond",
    "filled_oval",
    "oval",
    "erd_one",
    "erd_many",
    "erd_only_one",
    "erd_zero_or_one",
    "erd_one_or_many",
    "erd_zero_or_many",
  ] as const,
);

/**
 * One cap.
 */
export type ConnectorCap = (typeof CONNECTOR_CAPS)[number];

/**
 * The caps, for names from outside: a `Set`, so `__proto__` or a look-alike name is no cap.
 */
const CAP_SET: ReadonlySet<string> = new Set(CONNECTOR_CAPS);

/**
 * Whether a value names a cap.
 */
export function isConnectorCap(value: unknown): value is ConnectorCap {
  return typeof value === "string" && CAP_SET.has(value);
}

/**
 * How a connector's line is drawn: the same three ways a border is.
 */
export const LINE_STROKES = BORDER_STYLES;

/**
 * How a connector runs between its ends, as the reference whiteboard's line types: straight, at
 * right angles (`elbowed`, #57), or curved (#85).
 */
export const LINE_SHAPES = Object.freeze(["straight", "elbowed", "curved"] as const);

/**
 * One line type.
 */
export type LineShape = (typeof LINE_SHAPES)[number];

/**
 * How a connector's line shows flow (#514, ADR-0199): `none` is a still line, `forward` runs a
 * light along it from the `from` end to the `to` end, `backward` the other way. It is a look
 * drawn on screen only: an image and a JSON Canvas export draw the line still.
 */
export const LINE_FLOWS = Object.freeze(["none", "forward", "backward"] as const);

/**
 * One flow.
 */
export type LineFlow = (typeof LINE_FLOWS)[number];

/**
 * Whether a connector's line hops over the connectors drawn below it where they cross (#165,
 * ADR-0224): `off` draws a plain crossing, `on` a small arc in this line at each crossing. It
 * applies to solid straight and elbowed lines, and it is worked out for the lines on screen.
 */
export const LINE_JUMPS = Object.freeze(["off", "on"] as const);

/**
 * One jumps setting.
 */
export type LineJumps = (typeof LINE_JUMPS)[number];

/**
 * Whether an elbowed connector's line goes around the blocks in its way (#522, ADR-0258): `off`
 * runs the line as the elbow router does, keeping out of its own two blocks only; `on` also
 * routes it around the other blocks near it, when it can. It applies to elbowed lines with no
 * waypoints, and it is worked out for the lines on screen.
 */
export const LINE_AVOIDS = Object.freeze(["off", "on"] as const);

/**
 * One avoid setting.
 */
export type LineAvoid = (typeof LINE_AVOIDS)[number];

/**
 * The narrowest and widest a connector is, in board units, as the reference whiteboard allows.
 */
export const LINE_WIDTH_LIMITS = Object.freeze({ min: 1, max: 24 });

/**
 * Every field a connector's style may hold, in the order the toolbar shows them.
 */
export const CONNECTOR_STYLE_FIELDS = Object.freeze(
  [
    "shape",
    "startCap",
    "endCap",
    "stroke",
    "width",
    "color",
    "opacity",
    "flow",
    "jumps",
    "avoid",
  ] as const,
);

/**
 * One connector style field's name.
 */
export type ConnectorStyleField = (typeof CONNECTOR_STYLE_FIELDS)[number];

/**
 * What each field reads when the connector holds none: a line from before styles.
 */
export const CONNECTOR_STYLE_DEFAULTS = Object.freeze(
  {
    shape: "straight",
    startCap: "none",
    endCap: "stealth",
    stroke: "solid",
    width: 2,
    color: "auto",
    opacity: 1,
    flow: "none",
    jumps: "off",
    avoid: "off",
  } as const,
);

/**
 * The schema of each field's value, in shape only.
 */
export const CONNECTOR_STYLE_VALUES = Object.freeze({
  shape: oneOf(LINE_SHAPES),
  startCap: oneOf(CONNECTOR_CAPS),
  endCap: oneOf(CONNECTOR_CAPS),
  stroke: oneOf(LINE_STROKES),
  width: number({ ...LINE_WIDTH_LIMITS, description: "Board units" }),
  color: STYLE_FIELD_VALUES.border,
  opacity: number({ ...STYLE_LIMITS.opacity, description: "From 0, transparent, to 1" }),
  flow: oneOf(LINE_FLOWS),
  jumps: oneOf(LINE_JUMPS),
  avoid: oneOf(LINE_AVOIDS),
});

/**
 * What each field is, for people and for the agent reading a tool's JSON Schema.
 */
const FIELD_WORDS: Readonly<Record<ConnectorStyleField, string>> = Object.freeze({
  shape: "How it runs: straight, elbowed at right angles, or curved; straight when left out, and " +
    "board.connector.add makes new lines elbowed",
  startCap: "The cap on the start (from) end; none by default",
  endCap: "The cap on the end (to) end; stealth by default",
  stroke: "How the line is drawn: solid, dashed or dotted",
  width: "The line's width in board units, 1 to 24; 2 by default",
  color: "The line's color: a palette color's name (blue), #rrggbb, or auto for the theme's own",
  opacity: "The line's opacity, from 0 (transparent) to 1",
  flow: "A light running along the line on screen: none, forward (from to to) or backward; none " +
    "by default, and still in an image or an export",
  jumps: "Whether the line hops over the lines below it where they cross: off or on; off by " +
    "default, and not drawn on a curved line",
  avoid: "Whether an elbowed line goes around the blocks in its way: off or on; off by default, " +
    "and only for an elbowed line, each stretch between its waypoints going around blocks",
});

/**
 * A connector's style: the fields it sets. A field left out reads as its default.
 */
export const CONNECTOR_STYLE = object({
  shape: optional(describe(CONNECTOR_STYLE_VALUES.shape, FIELD_WORDS.shape)),
  startCap: optional(describe(CONNECTOR_STYLE_VALUES.startCap, FIELD_WORDS.startCap)),
  endCap: optional(describe(CONNECTOR_STYLE_VALUES.endCap, FIELD_WORDS.endCap)),
  stroke: optional(describe(CONNECTOR_STYLE_VALUES.stroke, FIELD_WORDS.stroke)),
  width: optional(describe(CONNECTOR_STYLE_VALUES.width, FIELD_WORDS.width)),
  color: optional(describe(CONNECTOR_STYLE_VALUES.color, FIELD_WORDS.color)),
  opacity: optional(describe(CONNECTOR_STYLE_VALUES.opacity, FIELD_WORDS.opacity)),
  flow: optional(describe(CONNECTOR_STYLE_VALUES.flow, FIELD_WORDS.flow)),
  jumps: optional(describe(CONNECTOR_STYLE_VALUES.jumps, FIELD_WORDS.jumps)),
  avoid: optional(describe(CONNECTOR_STYLE_VALUES.avoid, FIELD_WORDS.avoid)),
});

/**
 * A connector's style: the fields it sets.
 */
export type ConnectorStyle = Infer<typeof CONNECTOR_STYLE>;

/**
 * A connector's style with every field read, a default where it sets none.
 */
export type ResolvedConnectorStyle = {
  readonly [F in ConnectorStyleField]-?: NonNullable<ConnectorStyle[F]>;
};

/**
 * A change to a connector's style: each field named is set to its value, or reset to its default
 * with null; fields not named are left as they are.
 */
export const CONNECTOR_STYLE_PATCH = object({
  shape: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.shape), `${FIELD_WORDS.shape}; null resets it`),
  ),
  startCap: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.startCap), `${FIELD_WORDS.startCap}; null resets it`),
  ),
  endCap: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.endCap), `${FIELD_WORDS.endCap}; null resets it`),
  ),
  stroke: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.stroke), `${FIELD_WORDS.stroke}; null resets it`),
  ),
  width: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.width), `${FIELD_WORDS.width}; null resets it`),
  ),
  color: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.color), `${FIELD_WORDS.color}; null resets it`),
  ),
  opacity: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.opacity), `${FIELD_WORDS.opacity}; null resets it`),
  ),
  flow: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.flow), `${FIELD_WORDS.flow}; null resets it`),
  ),
  jumps: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.jumps), `${FIELD_WORDS.jumps}; null resets it`),
  ),
  avoid: optional(
    describe(nullable(CONNECTOR_STYLE_VALUES.avoid), `${FIELD_WORDS.avoid}; null resets it`),
  ),
});

/**
 * A change to a connector's style.
 */
export type ConnectorStylePatch = Infer<typeof CONNECTOR_STYLE_PATCH>;

/**
 * Every field of `style` read, the default for each it leaves out.
 */
export function resolveConnectorStyle(style: ConnectorStyle | undefined): ResolvedConnectorStyle {
  const defaults = CONNECTOR_STYLE_DEFAULTS;
  return {
    shape: style?.shape ?? defaults.shape,
    startCap: style?.startCap ?? defaults.startCap,
    endCap: style?.endCap ?? defaults.endCap,
    stroke: style?.stroke ?? defaults.stroke,
    width: style?.width ?? defaults.width,
    color: style?.color ?? defaults.color,
    opacity: style?.opacity ?? defaults.opacity,
    flow: style?.flow ?? defaults.flow,
    jumps: style?.jumps ?? defaults.jumps,
    avoid: style?.avoid ?? defaults.avoid,
  };
}

/**
 * Whether two connector styles set the same fields to the same values.
 */
export function sameConnectorStyle(
  one: ConnectorStyle | undefined,
  other: ConnectorStyle | undefined,
): boolean {
  return CONNECTOR_STYLE_FIELDS.every((field) => one?.[field] === other?.[field]);
}
