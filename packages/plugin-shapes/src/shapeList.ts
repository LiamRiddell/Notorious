/**
 * @module
 * `board.shape.list` (#1895), and so the MCP tool `board_shape_list`: the outlines a shape may take
 * now, each with its id, its name, its library category and the other words that find it, so an
 * agent picks a valid outline without knowing the ids. It lists exactly what a person is offered:
 * the nine basic outlines while the shape library is held back (ADR-0421), and every outline once
 * `shapes.libraryOutlines` is on. `category` and `outlines` narrow it; an outline held back is
 * left out of the answer even when named. It reads nothing of the board.
 *
 * ```mermaid
 * flowchart LR
 *   INPUT["category, outlines"] --> SCHEMA{"schema"}
 *   SCHEMA -->|"refused by name"| BAD["bad input"]
 *   SCHEMA --> FLAG{"shapes.libraryOutlines on?"}
 *   FLAG -->|"held"| NINE["the nine"]
 *   FLAG -->|"on"| ALL["every outline"]
 *   NINE & ALL --> ANSWER["id, name, category, keywords"]
 * ```
 */
import {
  type BoardRequest,
  type FeatureCheck,
  list,
  object,
  oneOf,
  optional,
  type RequestAnswer,
  type RequestCommand,
} from "@notorious/commands";
import { SHAPE_TYPES, type ShapeType } from "@notorious/protocol";
import { BASIC_SHAPE_TYPES, isBasicShape, LIBRARY_OUTLINES } from "./basicShapes.ts";
import { OUTLINE_CHOICES, SHAPE_CATEGORIES, type ShapeCategory } from "./shapeCatalog.ts";

/**
 * One outline as the list answers it.
 */
export interface ListedOutline {
  readonly id: ShapeType;
  readonly name: string;
  readonly category: ShapeCategory;
  readonly keywords: readonly string[];
}

/**
 * What the list is narrowed by: a library category, and the outlines named.
 */
export interface ShapeListInput {
  readonly category?: ShapeCategory | undefined;
  readonly outlines?: readonly ShapeType[] | undefined;
}

/**
 * Every outline in the order the list answers them: the nine basic ones first, then the rest in
 * the protocol's order.
 */
const LIST_ORDER: readonly ShapeType[] = Object.freeze([
  ...BASIC_SHAPE_TYPES,
  ...SHAPE_TYPES.filter((shape) => !isBasicShape(shape)),
]);

/**
 * The list's input: an optional category and an optional list of outline ids, each refused by
 * name when it is not one.
 */
const SHAPE_LIST_INPUT = object({
  category: optional(
    oneOf(
      SHAPE_CATEGORIES,
      "Only the outlines of this library: Basic, Flowchart, UML and the rest",
    ),
  ),
  outlines: optional(
    list(oneOf(SHAPE_TYPES, "An outline's id, such as rhombus or flow_chart_decision"), {
      min: 1,
      max: SHAPE_TYPES.length,
      unique: true,
      description: "Only these outlines, by id",
    }),
  ),
});

/**
 * The outlines offered now, as `input` narrows them, each named by `name`: the nine basic ones
 * unless `library` is on, then every outline.
 */
export function listedOutlines(
  input: ShapeListInput,
  library: boolean,
  name: (shape: ShapeType) => string,
): ListedOutline[] {
  const named = input.outlines === undefined ? null : new Set<string>(input.outlines);
  return LIST_ORDER.filter((shape) =>
    (library || isBasicShape(shape)) &&
    (input.category === undefined || OUTLINE_CHOICES[shape].category === input.category) &&
    (named === null || named.has(shape))
  ).map((shape) => ({
    id: shape,
    name: name(shape),
    category: OUTLINE_CHOICES[shape].category,
    keywords: [...OUTLINE_CHOICES[shape].keywords],
  }));
}

/**
 * The answer's text for an agent: one line an outline, its id, its name and its category.
 */
function summaryOf(outlines: readonly ListedOutline[]): string {
  if (outlines.length === 0) return "No outline offered matches.";
  const lines = outlines.map((outline) => `${outline.id}: ${outline.name} (${outline.category})`);
  return [`${outlines.length} outlines:`, ...lines].join("\n");
}

/**
 * The read the list asks the board for: no block at all, since it reads only the catalog.
 */
const NOTHING_READ = (): BoardRequest => ({ type: "read", blocks: [] });

/**
 * `board.shape.list`, its outlines named by `name`: the core's names them in English from the
 * plugin's own words, and the page's, which never answers an agent, by their ids.
 */
export function shapeListCommand(
  name: (shape: ShapeType) => string,
): RequestCommand<ShapeListInput> {
  // The board's reply, the vault and the index's hits are not read: the answer is the catalog,
  // narrowed by the input and by whether the held library is on where the call is answered.
  const answer = (
    input: ShapeListInput,
    _reply: unknown,
    _vault: unknown,
    _found: unknown,
    features?: FeatureCheck,
  ): RequestAnswer => {
    const outlines = listedOutlines(input, features?.(LIBRARY_OUTLINES) === true, name);
    return { ok: true, value: { outlines, total: outlines.length }, summary: summaryOf(outlines) };
  };
  // A read with no block asked for, so the board answers at once and nothing of it is read.
  return Object.freeze({
    kind: "request",
    name: "board.shape.list",
    title: "List shape outlines",
    description: "Lists the outlines a shape may take now, each with its id (what " +
      "board.block.add takes in style.shape and board.shape.switch in shape), its name, its " +
      "library category and the other words that find it (diamond for rhombus). It lists the " +
      "outlines a person is offered: the nine basic shapes while the shape library is held " +
      "back until a later release, every outline once it is on. category narrows it to one " +
      "library and outlines to the ids named; an outline held back is left out even when named. " +
      "It reads nothing of the board.",
    effect: "read",
    input: SHAPE_LIST_INPUT,
    searchWords: Object.freeze(["outlines", "types", "library", "catalog"]),
    request: NOTHING_READ,
    answer,
  });
}
