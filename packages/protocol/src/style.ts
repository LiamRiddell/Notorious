/**
 * @module
 * A block's style as it travels (ADR-0056): the fields every kind may style, the values each
 * takes in shape, and a patch that sets some fields and resets others. The protocol checks only
 * the shape: a color is a lower-case name or a hex code, a number is in its range. Which names
 * are colors, which fields a kind takes and which colors a sticky allows are the block
 * definitions' to say (`@notorious/model`), and the board refuses anything else by name. A hex
 * code is written in one form, lower case with six digits, whichever form it was sent in, so
 * every replica stores and compares the same text.
 *
 * ```mermaid
 * flowchart LR
 *   PATCH["StylePatch: a field set,<br/>or null to reset it"] --> CHECK["Shape: names, hex,<br/>ranges, choices"]
 *   CHECK --> NORMAL["#ABC becomes #aabbcc"]
 *   NORMAL --> KIND["The kind's declaration:<br/>its fields, its palette"]
 *   KIND --> STORED["Block style: fields set,<br/>absent ones read as the kind's defaults"]
 * ```
 */
import {
  boolean,
  convert,
  describe,
  type Infer,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
  union,
} from "@notorious/validation";
import { FONT_FAMILIES } from "./fonts.ts";

export { FONT_FAMILIES, type FontFamily } from "./fonts.ts";

/**
 * Every field a block's style may hold, in the order a person reads them: the fill, the border,
 * the corners, the text, then a shape's outline (ADR-0082).
 */
export const STYLE_FIELDS = Object.freeze(
  [
    "fill",
    "fillOpacity",
    "border",
    "borderOpacity",
    "borderStyle",
    "borderWidth",
    "cornerRadius",
    "textColor",
    "textOpacity",
    "fontFamily",
    "fontSize",
    "textAlign",
    "verticalAlign",
    "shape",
    "widthMode",
    "pen",
    "strokeOpacity",
    "stickyShape",
    "showAuthor",
    "linkView",
    "stamp",
    "mapRoot",
    "mapLayout",
  ] as const,
);

/**
 * One style field's name.
 */
export type StyleField = (typeof STYLE_FIELDS)[number];

/**
 * The style fields, for names from outside: a `Set`, so `__proto__` or a look-alike name is no
 * field.
 */
const STYLE_FIELD_SET: ReadonlySet<string> = new Set(STYLE_FIELDS);

/**
 * Whether a value names a style field.
 */
export function isStyleField(value: unknown): value is StyleField {
  return typeof value === "string" && STYLE_FIELD_SET.has(value);
}

/**
 * How a border is drawn.
 */
export const BORDER_STYLES = Object.freeze(["solid", "dashed", "dotted"] as const);

/**
 * One way a border is drawn.
 */
export type BorderStyle = (typeof BORDER_STYLES)[number];

/**
 * How a block's border is drawn (#558, ADR-0250): the ways a line is drawn, then `gradient`, a
 * solid border painted with a sweep of colors, and `turbo`, the same sweep turning slowly. Only
 * a kind that declares them takes them, and a line's stroke stays the first three.
 */
export const BLOCK_BORDER_STYLES = Object.freeze([...BORDER_STYLES, "gradient", "turbo"] as const);

/**
 * One way a block's border is drawn.
 */
export type BlockBorderStyle = (typeof BLOCK_BORDER_STYLES)[number];

/**
 * Where text sits across a block.
 */
export const TEXT_ALIGNS = Object.freeze(["left", "center", "right"] as const);

/**
 * One place across a block.
 */
export type TextAlign = (typeof TEXT_ALIGNS)[number];

/**
 * Where text sits down a block.
 */
export const VERTICAL_ALIGNS = Object.freeze(["top", "middle", "bottom"] as const);

/**
 * One place down a block.
 */
export type VerticalAlign = (typeof VERTICAL_ALIGNS)[number];

/**
 * The outlines a shape block takes, named as the reference whiteboard names them, so a board
 * imported from the reference whiteboard keeps each shape's type (ADR-0082): its 21 basic shapes,
 * then nine flowchart shapes (#131), then the other 15 of the reference whiteboard's flowchart set
 * (#994, ADR-0241), then nine basic UML shapes under names of our own (`uml_*`), eight network
 * shapes (`network_*`), twelve BPMN basics (`bpmn_*`, #1030), twelve wireframe shapes
 * (`wireframe_*`, #1031) and the other 38 of BPMN's common set (events with their triggers, task
 * types, activity markers, two more gateways, data input and output,
 * #1251), as the reference whiteboard's API has none. A name
 * this build does not list, which a newer build may write, is refused on write and read as
 * `rectangle`, never rewritten, so adding names here needs no schema step.
 */
export const SHAPE_TYPES = Object.freeze(
  [
    "rectangle",
    "round_rectangle",
    "circle",
    "triangle",
    "rhombus",
    "parallelogram",
    "trapezoid",
    "pentagon",
    "hexagon",
    "octagon",
    "wedge_round_rectangle_callout",
    "star",
    "flow_chart_predefined_process",
    "cloud",
    "cross",
    "can",
    "right_arrow",
    "left_arrow",
    "left_right_arrow",
    "left_brace",
    "right_brace",
    "flow_chart_process",
    "flow_chart_decision",
    "flow_chart_terminator",
    "flow_chart_document",
    "flow_chart_input_output",
    "flow_chart_manual_input",
    "flow_chart_preparation",
    "flow_chart_delay",
    "flow_chart_offpage_connector",
    "flow_chart_connector",
    "flow_chart_magnetic_disk",
    "flow_chart_display",
    "flow_chart_magnetic_drum",
    "flow_chart_internal_storage",
    "flow_chart_manual_operation",
    "flow_chart_merge",
    "flow_chart_multidocument",
    "flow_chart_note_curly_left",
    "flow_chart_note_curly_right",
    "flow_chart_note_square",
    "flow_chart_or",
    "flow_chart_predefined_process_2",
    "flow_chart_online_storage",
    "flow_chart_summing_junction",
    "uml_class",
    "uml_interface",
    "uml_actor",
    "uml_use_case",
    "uml_component",
    "uml_package",
    "uml_note",
    "uml_lifeline",
    "uml_state",
    "network_server",
    "network_database",
    "network_router",
    "network_switch",
    "network_firewall",
    "network_laptop",
    "network_phone",
    "network_user",
    "bpmn_start_event",
    "bpmn_intermediate_event",
    "bpmn_end_event",
    "bpmn_task",
    "bpmn_subprocess",
    "bpmn_gateway_exclusive",
    "bpmn_gateway_parallel",
    "bpmn_gateway_inclusive",
    "bpmn_data_object",
    "bpmn_data_store",
    "bpmn_pool",
    "bpmn_lane",
    "wireframe_browser",
    "wireframe_phone",
    "wireframe_tablet",
    "wireframe_button",
    "wireframe_text_input",
    "wireframe_checkbox",
    "wireframe_radio",
    "wireframe_toggle",
    "wireframe_dropdown",
    "wireframe_image",
    "wireframe_avatar",
    "wireframe_nav_bar",
    "bpmn_start_event_message",
    "bpmn_start_event_timer",
    "bpmn_start_event_signal",
    "bpmn_start_event_conditional",
    "bpmn_start_event_error",
    "bpmn_start_event_escalation",
    "bpmn_start_event_compensation",
    "bpmn_intermediate_event_message",
    "bpmn_intermediate_event_timer",
    "bpmn_intermediate_event_signal",
    "bpmn_intermediate_event_conditional",
    "bpmn_intermediate_event_error",
    "bpmn_intermediate_event_escalation",
    "bpmn_intermediate_event_compensation",
    "bpmn_intermediate_event_link",
    "bpmn_end_event_message",
    "bpmn_end_event_signal",
    "bpmn_end_event_error",
    "bpmn_end_event_escalation",
    "bpmn_end_event_compensation",
    "bpmn_end_event_terminate",
    "bpmn_task_user",
    "bpmn_task_service",
    "bpmn_task_script",
    "bpmn_task_manual",
    "bpmn_task_send",
    "bpmn_task_receive",
    "bpmn_task_business_rule",
    "bpmn_task_loop",
    "bpmn_task_multi_instance_parallel",
    "bpmn_task_multi_instance_sequential",
    "bpmn_task_compensation",
    "bpmn_call_activity",
    "bpmn_transaction",
    "bpmn_gateway_event_based",
    "bpmn_gateway_complex",
    "bpmn_data_input",
    "bpmn_data_output",
  ] as const,
);

/**
 * One shape's outline.
 */
export type ShapeType = (typeof SHAPE_TYPES)[number];

/**
 * How a text block's width is set (ADR-0079): by its text, growing as it is typed and wrapping
 * only at a line break (`auto`), or by a side handle, the text wrapping at it (`fixed`).
 */
export const WIDTH_MODES = Object.freeze(["auto", "fixed"] as const);

/**
 * One way a text block's width is set.
 */
export type WidthMode = (typeof WIDTH_MODES)[number];

/**
 * What drew a stroke (#167, ADR-0106): the pen, opaque, or the highlighter, drawn at 35 percent
 * over what is under it.
 */
export const PEN_TOOLS = Object.freeze(["pen", "highlighter"] as const);

/**
 * One of the tools a stroke is drawn with.
 */
export type PenTool = (typeof PEN_TOOLS)[number];

/**
 * The shapes a sticky takes (#116, ADR-0116), as the reference whiteboard's: square, its default,
 * or rectangle.
 */
export const STICKY_SHAPES = Object.freeze(["square", "rectangle"] as const);

/**
 * One sticky shape.
 */
export type StickyShape = (typeof STICKY_SHAPES)[number];

/**
 * How a link card to a listed video is shown (#182, ADR-0270): as the plain card, its default, or
 * as an embed, a 16:9 card with a play glyph that plays in place.
 */
export const LINK_VIEWS = Object.freeze(["card", "embed"] as const);

/**
 * One link view.
 */
export type LinkView = (typeof LINK_VIEWS)[number];

/**
 * The layouts a mind map's root lays its map out in (#1902, ADR-0423), the reference whiteboard's
 * six: a tree to the right, a tree down, the same two with elbowed branches, both sides, and both
 * sides with each branch in a color of its own. A root with none set reads as `right_tree`.
 */
export const MAP_LAYOUTS = Object.freeze(
  [
    "right_tree",
    "down_tree",
    "right_elbows",
    "down_elbows",
    "two_sided",
    "two_sided_colorful",
  ] as const,
);

/**
 * One mind map layout.
 */
export type MapLayout = (typeof MAP_LAYOUTS)[number];

/**
 * The stamps a stamp block is one of (#1310, ADR-0330), as the reference whiteboard's stamp tool
 * offers them: votes, marks and numbers. The names are plain words, never the emoji, so a
 * look-alike emoji or a name in another script is no stamp. A later build may add a name; an older
 * one reads a name it does not know as the default stamp and never rewrites it.
 */
export const STAMPS = Object.freeze(
  [
    "thumbs_up",
    "thumbs_down",
    "plus_one",
    "check",
    "cross",
    "heart",
    "star",
    "question",
    "exclamation",
    "number_1",
    "number_2",
    "number_3",
    "number_4",
    "number_5",
    "number_6",
    "number_7",
    "number_8",
    "number_9",
  ] as const,
);

/**
 * One stamp's name.
 */
export type Stamp = (typeof STAMPS)[number];

/**
 * The limits on a style's numbers, in board units where they are lengths.
 */
export const STYLE_LIMITS = Object.freeze({
  borderWidth: Object.freeze({ min: 0, max: 24 }),
  cornerRadius: Object.freeze({ min: 0, max: 200 }),
  fontSize: Object.freeze({ min: 1, max: 1000 }),
  opacity: Object.freeze({ min: 0, max: 1 }),
});

/**
 * The longest color a style field holds: a palette name or a hex code is far shorter.
 */
export const MAX_COLOR_LENGTH = 24;

/**
 * A color in shape: a lower-case palette name in words joined by underscores (`light_yellow`,
 * also `none` and `auto`), or a hex code of three or six digits in either case. An alpha
 * channel, `rgb()`, `url()`, a full-width number sign and look-alike letters are not colors.
 */
export const COLOR_PATTERN = /^(?:#[0-9A-Fa-f]{3}|#[0-9A-Fa-f]{6}|[a-z]+(?:_[a-z]+)*)$/;

/**
 * A color in the one form it is stored in: a hex code of three digits becomes six, and every
 * hex code is lower case (`#ABC` is `#aabbcc`). A name, or text that is no color, is answered as
 * it is.
 */
export function normalizeColor(value: string): string {
  const short = /^#([0-9A-Fa-f])([0-9A-Fa-f])([0-9A-Fa-f])$/.exec(value);
  if (short !== null) {
    const [, red = "", green = "", blue = ""] = short;
    return `#${red}${red}${green}${green}${blue}${blue}`.toLowerCase();
  }
  return /^#[0-9A-Fa-f]{6}$/.test(value) ? value.toLowerCase() : value;
}

/**
 * Whether a stored color is a custom one, `#rrggbb`, rather than a name.
 */
export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
}

/**
 * A custom color as My colors and a vault's brand colors keep it: `#rrggbb` in lower case.
 */
export const MY_COLOR = text({
  max: 7,
  pattern: /^#[0-9a-f]{6}$/,
  description: "A custom color, #rrggbb in lower case",
});

/**
 * A color field's value, written in its stored form.
 */
const COLOR: Schema<string> = convert(
  text({
    max: MAX_COLOR_LENGTH,
    pattern: COLOR_PATTERN,
    description: "A palette color's name (light_yellow), #rrggbb, none or auto",
  }),
  normalizeColor,
);

/**
 * An opacity, from transparent (0) to opaque (1).
 */
const OPACITY = number({ ...STYLE_LIMITS.opacity, description: "From 0, transparent, to 1" });

/**
 * A type size in board units, or `auto` for the kind's own.
 */
const FONT_SIZE = union([
  number({ ...STYLE_LIMITS.fontSize, description: "Board units" }),
  literal("auto"),
]);

/**
 * The schema of each field's value, in shape only: which values a kind allows is its own.
 */
export const STYLE_FIELD_VALUES = Object.freeze({
  fill: COLOR,
  fillOpacity: OPACITY,
  border: COLOR,
  borderOpacity: OPACITY,
  borderStyle: oneOf(BLOCK_BORDER_STYLES),
  borderWidth: number({ ...STYLE_LIMITS.borderWidth, description: "Board units" }),
  cornerRadius: number({ ...STYLE_LIMITS.cornerRadius, description: "Board units" }),
  textColor: COLOR,
  textOpacity: OPACITY,
  fontFamily: oneOf(FONT_FAMILIES),
  fontSize: FONT_SIZE,
  textAlign: oneOf(TEXT_ALIGNS),
  verticalAlign: oneOf(VERTICAL_ALIGNS),
  shape: oneOf(SHAPE_TYPES),
  widthMode: oneOf(WIDTH_MODES),
  pen: oneOf(PEN_TOOLS),
  strokeOpacity: OPACITY,
  stickyShape: oneOf(STICKY_SHAPES),
  showAuthor: boolean(),
  linkView: oneOf(LINK_VIEWS),
  stamp: oneOf(STAMPS),
  mapRoot: boolean(),
  mapLayout: oneOf(MAP_LAYOUTS),
});

/**
 * What each field is, for people and for the agent reading a tool's JSON Schema.
 */
const FIELD_WORDS: Readonly<Record<StyleField, string>> = Object.freeze({
  fill: "The fill: a palette color's name (light_yellow), #rrggbb, or none",
  fillOpacity: "The fill's opacity, from 0 (transparent) to 1",
  border: "The border's color: a palette name, #rrggbb, none, or auto for the kind's own",
  borderOpacity: "The border's opacity, from 0 to 1",
  borderStyle:
    "How the border is drawn: solid, dashed, dotted, or on a note gradient or turbo (a sweep of colors, turning for turbo)",
  borderWidth: "The border's thickness in board units; 0 draws none",
  cornerRadius: "The corners' radius in board units",
  textColor: "The text's color: a palette name, #rrggbb, or auto for the fill's own ink",
  textOpacity: "The text's opacity, from 0 to 1",
  fontFamily: "The typeface",
  fontSize: "The type size in board units, or auto for the kind's own",
  textAlign: "Where the text sits across the block",
  verticalAlign: "Where the text sits down the block",
  shape: "A shape's outline, by the id of a basic or flowchart shape",
  widthMode: "A text block's width: auto grows with its text, fixed wraps the text at its width",
  pen: "What drew a stroke: the pen, opaque, or the highlighter, drawn at 35 percent",
  strokeOpacity:
    "How opaque a drawing is drawn, from 0.1 to 1; a drawing with none set draws opaque for the pen and at 0.35 for the highlighter",
  stickyShape: "A sticky's shape: square, or a rectangle half again as wide as it is high",
  showAuthor: "Whether a sticky shows who last changed its text, at its bottom left",
  linkView:
    "How a link card to a YouTube, Vimeo or Loom video is shown: card, or embed (16:9, with a play glyph)",
  stamp:
    "Which stamp a stamp block is: thumbs_up, thumbs_down, plus_one, check, cross, heart, star, question, exclamation, or number_1 to number_9",
  mapRoot: "Whether a shape is the root of a mind map, the topic its branches grow from",
  mapLayout:
    "How a mind map's root lays its map out: right_tree, down_tree, right_elbows, down_elbows, two_sided or two_sided_colorful",
});

/**
 * A block's style: the fields it sets. A field left out reads as the kind's default.
 */
export const BLOCK_STYLE = object({
  fill: optional(describe(STYLE_FIELD_VALUES.fill, FIELD_WORDS.fill)),
  fillOpacity: optional(describe(STYLE_FIELD_VALUES.fillOpacity, FIELD_WORDS.fillOpacity)),
  border: optional(describe(STYLE_FIELD_VALUES.border, FIELD_WORDS.border)),
  borderOpacity: optional(describe(STYLE_FIELD_VALUES.borderOpacity, FIELD_WORDS.borderOpacity)),
  borderStyle: optional(describe(STYLE_FIELD_VALUES.borderStyle, FIELD_WORDS.borderStyle)),
  borderWidth: optional(describe(STYLE_FIELD_VALUES.borderWidth, FIELD_WORDS.borderWidth)),
  cornerRadius: optional(describe(STYLE_FIELD_VALUES.cornerRadius, FIELD_WORDS.cornerRadius)),
  textColor: optional(describe(STYLE_FIELD_VALUES.textColor, FIELD_WORDS.textColor)),
  textOpacity: optional(describe(STYLE_FIELD_VALUES.textOpacity, FIELD_WORDS.textOpacity)),
  fontFamily: optional(describe(STYLE_FIELD_VALUES.fontFamily, FIELD_WORDS.fontFamily)),
  fontSize: optional(describe(STYLE_FIELD_VALUES.fontSize, FIELD_WORDS.fontSize)),
  textAlign: optional(describe(STYLE_FIELD_VALUES.textAlign, FIELD_WORDS.textAlign)),
  verticalAlign: optional(describe(STYLE_FIELD_VALUES.verticalAlign, FIELD_WORDS.verticalAlign)),
  shape: optional(describe(STYLE_FIELD_VALUES.shape, FIELD_WORDS.shape)),
  widthMode: optional(describe(STYLE_FIELD_VALUES.widthMode, FIELD_WORDS.widthMode)),
  pen: optional(describe(STYLE_FIELD_VALUES.pen, FIELD_WORDS.pen)),
  strokeOpacity: optional(describe(STYLE_FIELD_VALUES.strokeOpacity, FIELD_WORDS.strokeOpacity)),
  stickyShape: optional(describe(STYLE_FIELD_VALUES.stickyShape, FIELD_WORDS.stickyShape)),
  showAuthor: optional(describe(STYLE_FIELD_VALUES.showAuthor, FIELD_WORDS.showAuthor)),
  linkView: optional(describe(STYLE_FIELD_VALUES.linkView, FIELD_WORDS.linkView)),
  stamp: optional(describe(STYLE_FIELD_VALUES.stamp, FIELD_WORDS.stamp)),
  mapRoot: optional(describe(STYLE_FIELD_VALUES.mapRoot, FIELD_WORDS.mapRoot)),
  mapLayout: optional(describe(STYLE_FIELD_VALUES.mapLayout, FIELD_WORDS.mapLayout)),
});

/**
 * A block's style: the fields it sets.
 */
export type BlockStyle = Infer<typeof BLOCK_STYLE>;

/**
 * A change to a block's style: each field named is set to its value, or reset to the kind's
 * default with null; fields not named are left as they are.
 */
export const STYLE_PATCH = object({
  fill: optional(
    describe(nullable(STYLE_FIELD_VALUES.fill), `${FIELD_WORDS.fill}; null resets it`),
  ),
  fillOpacity: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.fillOpacity),
      `${FIELD_WORDS.fillOpacity}; null resets it`,
    ),
  ),
  border: optional(
    describe(nullable(STYLE_FIELD_VALUES.border), `${FIELD_WORDS.border}; null resets it`),
  ),
  borderOpacity: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.borderOpacity),
      `${FIELD_WORDS.borderOpacity}; null resets it`,
    ),
  ),
  borderStyle: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.borderStyle),
      `${FIELD_WORDS.borderStyle}; null resets it`,
    ),
  ),
  borderWidth: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.borderWidth),
      `${FIELD_WORDS.borderWidth}; null resets it`,
    ),
  ),
  cornerRadius: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.cornerRadius),
      `${FIELD_WORDS.cornerRadius}; null resets it`,
    ),
  ),
  textColor: optional(
    describe(nullable(STYLE_FIELD_VALUES.textColor), `${FIELD_WORDS.textColor}; null resets it`),
  ),
  textOpacity: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.textOpacity),
      `${FIELD_WORDS.textOpacity}; null resets it`,
    ),
  ),
  fontFamily: optional(
    describe(nullable(STYLE_FIELD_VALUES.fontFamily), `${FIELD_WORDS.fontFamily}; null resets it`),
  ),
  fontSize: optional(
    describe(nullable(STYLE_FIELD_VALUES.fontSize), `${FIELD_WORDS.fontSize}; null resets it`),
  ),
  textAlign: optional(
    describe(nullable(STYLE_FIELD_VALUES.textAlign), `${FIELD_WORDS.textAlign}; null resets it`),
  ),
  verticalAlign: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.verticalAlign),
      `${FIELD_WORDS.verticalAlign}; null resets it`,
    ),
  ),
  shape: optional(
    describe(nullable(STYLE_FIELD_VALUES.shape), `${FIELD_WORDS.shape}; null resets it`),
  ),
  widthMode: optional(
    describe(nullable(STYLE_FIELD_VALUES.widthMode), `${FIELD_WORDS.widthMode}; null resets it`),
  ),
  pen: optional(describe(nullable(STYLE_FIELD_VALUES.pen), `${FIELD_WORDS.pen}; null resets it`)),
  strokeOpacity: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.strokeOpacity),
      `${FIELD_WORDS.strokeOpacity}; null resets it`,
    ),
  ),
  stickyShape: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.stickyShape),
      `${FIELD_WORDS.stickyShape}; null resets it`,
    ),
  ),
  showAuthor: optional(
    describe(
      nullable(STYLE_FIELD_VALUES.showAuthor),
      `${FIELD_WORDS.showAuthor}; null resets it`,
    ),
  ),
  linkView: optional(
    describe(nullable(STYLE_FIELD_VALUES.linkView), `${FIELD_WORDS.linkView}; null resets it`),
  ),
  stamp: optional(
    describe(nullable(STYLE_FIELD_VALUES.stamp), `${FIELD_WORDS.stamp}; null resets it`),
  ),
  mapRoot: optional(
    describe(nullable(STYLE_FIELD_VALUES.mapRoot), `${FIELD_WORDS.mapRoot}; null resets it`),
  ),
  mapLayout: optional(
    describe(nullable(STYLE_FIELD_VALUES.mapLayout), `${FIELD_WORDS.mapLayout}; null resets it`),
  ),
});

/**
 * A change to a block's style.
 */
export type StylePatch = Infer<typeof STYLE_PATCH>;

/**
 * A style field's value when it is set.
 */
export type StyleValue = NonNullable<BlockStyle[StyleField]>;

/**
 * No style: every field reads as the kind's default. Frozen and shared, so every block with no
 * style holds the same object.
 */
export const NO_STYLE: BlockStyle = Object.freeze({});
