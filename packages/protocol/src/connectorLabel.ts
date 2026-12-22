/**
 * @module
 * The text a connector carries along its line (#67, ADR-0176), as the reference whiteboard's
 * connector captions: each label has an id, its text (1 to MAX_LABEL_TEXT characters, line breaks
 * kept), where it sits as a share of the line's length from its start (0 to 1, 0.5 its middle),
 * whether its text stays level (`horizontal`, the default) or turns with the line (`aligned`), and
 * its type size and text color (#108, ADR-0211), each left out at its default. A connector carries
 * at most MAX_CONNECTOR_LABELS. A `label` edit sets one label's fields or, with empty text, removes
 * it.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["label edit: connector, label id, fields"] --> TEXT{"text"}
 *   TEXT -->|"empty"| GONE["The label is removed"]
 *   TEXT -->|"some, or left out"| SET["The label's fields set, the rest kept"]
 * ```
 */
import {
  type InferReadonly,
  list,
  number,
  object,
  oneOf,
  optional,
  text,
} from "@notorious/validation";
import { ITEM_ID_PATTERN } from "./collaboration.ts";
import { STYLE_FIELD_VALUES } from "./style.ts";

/**
 * The longest label, in characters: as long as a block's title.
 */
export const MAX_LABEL_TEXT = 500;

/**
 * The most labels one connector carries.
 */
export const MAX_CONNECTOR_LABELS = 20;

/**
 * Where a new label sits when nothing says: the line's middle.
 */
export const LABEL_MIDDLE = 0.5;

/**
 * How a label's text sits: level, or turned with the line it is on (never upside down).
 */
export const LABEL_ORIENTATIONS = Object.freeze(["horizontal", "aligned"] as const);

/**
 * How one label's text sits.
 */
export type LabelOrientation = (typeof LABEL_ORIENTATIONS)[number];

/**
 * A label's id: letters, digits, `_` and `-`, as a block's.
 */
export const LABEL_ID = text({
  max: 64,
  pattern: ITEM_ID_PATTERN,
  description: "The label's id, unique on its connector",
});

/**
 * A label's text: up to MAX_LABEL_TEXT characters; empty only in an edit, where it removes the
 * label.
 */
export const LABEL_TEXT = text({
  max: MAX_LABEL_TEXT,
  description: "The label's text, up to 500 characters; empty text removes the label",
});

/**
 * Where a label sits along its line: a share of the line's length from its start, 0 to 1.
 */
export const LABEL_POSITION = number({
  min: 0,
  max: 1,
  description: "Where along the line, from 0 at its start to 1 at its end; 0.5 is the middle",
});

/**
 * How a label's text sits.
 */
export const LABEL_ORIENTATION = oneOf(
  LABEL_ORIENTATIONS,
  "horizontal keeps the text level; aligned turns it with the line",
);

/**
 * The type size a label takes when it holds none, in board units: the kit's caption size, which
 * every label was drawn at before sizes (#108).
 */
export const LABEL_DEFAULT_SIZE = 13;

/**
 * The type sizes a label may take, in board units.
 */
export const LABEL_SIZE_LIMITS = Object.freeze({ min: 6, max: 96 });

/**
 * A label's type size: a whole number of board units from 6 to 96.
 */
export const LABEL_SIZE = number({
  ...LABEL_SIZE_LIMITS,
  whole: true,
  description:
    "The label's type size in board units, a whole number from 6 to 96; 13 when left out",
});

/**
 * A label's text color in shape: a palette color's name, `#rrggbb`, or `auto` for the theme's own
 * text color, its default. Which names are colors is the board's to say, and it refuses `none`,
 * which would hide the text.
 */
export const LABEL_COLOR = STYLE_FIELD_VALUES.border;

/**
 * One label as a read and an add carry it. Its orientation is left out when it is horizontal, its
 * size when it is LABEL_DEFAULT_SIZE and its color when it is the theme's own.
 */
export const CONNECTOR_LABEL = object({
  id: LABEL_ID,
  text: text({ min: 1, max: MAX_LABEL_TEXT, description: "The label's text, 1 to 500 characters" }),
  position: LABEL_POSITION,
  orientation: optional(LABEL_ORIENTATION),
  size: optional(LABEL_SIZE),
  color: optional(LABEL_COLOR),
});

/**
 * One label as it travels.
 */
export type ConnectorLabel = InferReadonly<typeof CONNECTOR_LABEL>;

/**
 * A connector's labels, at most MAX_CONNECTOR_LABELS; the board refuses two with one id.
 */
export const CONNECTOR_LABELS = list(CONNECTOR_LABEL, {
  max: MAX_CONNECTOR_LABELS,
  description: "The labels along the line, at most 20",
});

/**
 * The order labels are read in: along the line, then by id, so every replica lists them alike.
 */
export function labelOrder(one: ConnectorLabel, other: ConnectorLabel): number {
  if (one.position !== other.position) return one.position - other.position;
  return one.id < other.id ? -1 : one.id > other.id ? 1 : 0;
}

/**
 * Whether two connectors' labels, either left out for none, are the same.
 */
export function sameLabels(
  one: readonly ConnectorLabel[] | undefined,
  other: readonly ConnectorLabel[] | undefined,
): boolean {
  const left = one ?? [];
  const right = other ?? [];
  return left.length === right.length && left.every((label, at) => {
    const match = right[at];
    return match !== undefined && label.id === match.id && label.text === match.text &&
      label.position === match.position &&
      (label.orientation ?? "horizontal") === (match.orientation ?? "horizontal") &&
      (label.size ?? LABEL_DEFAULT_SIZE) === (match.size ?? LABEL_DEFAULT_SIZE) &&
      (label.color ?? "auto") === (match.color ?? "auto");
  });
}

/**
 * A connector's labels: its `labels`, or for one read without them its `label` text as one label
 * at the middle, as a connector from before labels had places reads.
 */
export function labelsOf(connector: {
  readonly label: string;
  readonly labels?: readonly ConnectorLabel[] | undefined;
}): readonly ConnectorLabel[] {
  if (connector.labels !== undefined) return connector.labels;
  return connector.label === ""
    ? []
    : [{ id: "label", text: connector.label, position: LABEL_MIDDLE }];
}
