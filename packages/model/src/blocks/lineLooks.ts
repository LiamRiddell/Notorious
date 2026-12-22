/**
 * @module
 * Line looks (#516, ADR-0210): named forms a connector can take, declared once each the way block
 * kinds are (`defineLineLook`, checked when the table is built), and offered by name to people
 * (the line toolbar's Line look) and to agents (`board.connector.look`). A look sets the parts of
 * a line's style that say what it means (its caps, its stroke and whether it flows) and leaves
 * the rest to the person: its route, color, width and opacity. A look is not stored: applying one
 * writes those fields to the connector's style, so a line keeps its look in every export and in
 * builds that never heard of looks, and a line matches a look whenever its fields read as the
 * look's.
 *
 * ```mermaid
 * flowchart LR
 *   DECLARE["defineLineLook: id, name, fields"] --> TABLE["LINE_LOOKS, checked once"]
 *   TABLE --> TOOLBAR["Line look on the toolbar"]
 *   TABLE --> COMMAND["board.connector.look { ids, look }"]
 *   COMMAND --> STYLE["The look's fields as one style change"]
 *   STYLE -->|"lineLookOf"| SHOWN["The look a line matches"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import {
  CONNECTOR_STYLE_DEFAULTS,
  type ConnectorCap,
  type ConnectorStyle,
  isConnectorCap,
  LINE_FLOWS,
  LINE_STROKES,
  type LineFlow,
  resolveConnectorStyle,
} from "@notorious/protocol";
import type { BorderStyle } from "@notorious/protocol";

/**
 * The style fields a look sets: what a line means, not how it is routed or colored.
 */
export const LOOK_FIELDS = Object.freeze(["startCap", "endCap", "stroke", "flow"] as const);

/**
 * The parts of a style a look sets, each read whole.
 */
export interface LookStyle {
  readonly startCap: ConnectorCap;
  readonly endCap: ConnectorCap;
  readonly stroke: BorderStyle;
  readonly flow: LineFlow;
}

/**
 * One line look: its id (a lower-case word, `_` between words), the name the toolbar shows, a
 * sentence for agents, and the style fields it sets.
 */
export interface LineLook {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly style: LookStyle;
}

/**
 * What a look's id must be: a lower-case word, words joined by `_`, at most 32 characters.
 */
const LOOK_ID = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

/**
 * Raised when a look's declaration is not one, naming the look.
 */
export class LineLookError extends ArgumentError {
  constructor(id: string, problem: string) {
    super({ message: `line look ${id} ${problem}` });
    this.name = "LineLookError";
  }
}

/**
 * Checks one look's declaration and answers it frozen: its id is a word, it has a name and a
 * description, and each field it sets is a value the style takes.
 */
export function defineLineLook(look: LineLook): LineLook {
  const { id, name, description, style } = look;
  if (id.length > 32 || !LOOK_ID.test(id)) throw new LineLookError(id, "has an id that is no word");
  if (name.trim() === "" || name.length > 40) throw new LineLookError(id, "has no name");
  if (description.trim() === "") throw new LineLookError(id, "has no description");
  if (!isConnectorCap(style.startCap) || !isConnectorCap(style.endCap)) {
    throw new LineLookError(id, "sets a cap the style does not take");
  }
  if (!LINE_STROKES.some((stroke) => stroke === style.stroke)) {
    throw new LineLookError(id, "sets a stroke the style does not take");
  }
  if (!LINE_FLOWS.some((flow) => flow === style.flow)) {
    throw new LineLookError(id, "sets a flow the style does not take");
  }
  return Object.freeze({ id, name, description, style: Object.freeze({ ...style }) });
}

/**
 * A look built from the defaults with `fields` over them.
 */
function look(
  id: string,
  name: string,
  description: string,
  fields: Partial<LookStyle>,
): LineLook {
  const defaults = CONNECTOR_STYLE_DEFAULTS;
  return defineLineLook({
    id,
    name,
    description,
    style: {
      startCap: defaults.startCap,
      endCap: defaults.endCap,
      stroke: defaults.stroke,
      flow: defaults.flow,
      ...fields,
    },
  });
}

/**
 * Every line look, in the order the toolbar lists them. A look a later build adds goes here.
 */
export const LINE_LOOKS: readonly LineLook[] = Object.freeze([
  look("arrow", "Arrow", "A line with an arrowhead at its end: the default.", {}),
  look("line", "Plain line", "A line with no caps, as a divider or a plain link.", {
    endCap: "none",
  }),
  look("two_way", "Two-way arrow", "An arrowhead at both ends.", { startCap: "stealth" }),
  look("dependency", "Dependency", "A dashed line with an arrowhead: one thing needs another.", {
    stroke: "dashed",
    endCap: "arrow",
  }),
  look("data_flow", "Data flow", "A line that flows towards its end, with an arrowhead.", {
    endCap: "arrow",
    flow: "forward",
  }),
  look(
    "one_to_many",
    "One to many",
    "Entity relationship caps: one at the start, many at the end.",
    {
      startCap: "erd_one",
      endCap: "erd_many",
    },
  ),
]);

/**
 * Every look's id, in the toolbar's order, for a schema that takes one.
 */
export const LINE_LOOK_IDS: readonly string[] = Object.freeze(LINE_LOOKS.map((each) => each.id));

/**
 * Looks by id, so a name from outside (`__proto__`, a look-alike) finds none.
 */
const BY_ID: ReadonlyMap<string, LineLook> = (() => {
  const index = new Map<string, LineLook>();
  for (const each of LINE_LOOKS) {
    if (index.has(each.id)) throw new LineLookError(each.id, "is declared twice");
    index.set(each.id, each);
  }
  return index;
})();

/**
 * The look named `id`, or undefined when no look has that id.
 */
export function lineLook(id: unknown): LineLook | undefined {
  return typeof id === "string" ? BY_ID.get(id) : undefined;
}

/**
 * The style patch that gives a line look `id`: every field the look sets, so a line takes the
 * look whatever it showed before. Null for a name that is no look.
 */
export function lookPatch(id: unknown): Readonly<Record<string, string>> | null {
  const found = lineLook(id);
  return found === undefined ? null : { ...found.style };
}

/**
 * The look a line's style matches, its fields read with their defaults, or null for one that
 * matches none.
 */
export function lineLookOf(style: ConnectorStyle | undefined): LineLook | null {
  const read = resolveConnectorStyle(style);
  return LINE_LOOKS.find((each) =>
    LOOK_FIELDS.every((field) => each.style[field] === read[field])
  ) ?? null;
}
