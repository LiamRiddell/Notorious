/**
 * @module
 * The outlines the public alpha offers (fiveStars 30, ADR-0421): the reference whiteboard's basic
 * shapes for basic diagrams, nine of them. Every other outline (the flowchart, BPMN, network,
 * wireframe and UML libraries and the rarer basic outlines) is the shapes plugin's held feature
 * `shapes.libraryOutlines`, which the developer switch opens, until the shape library release
 * (0.38.0) brings it back.
 *
 * Holding an outline back hides it and refuses choosing it, and nothing more: a shape a vault
 * holds with a library outline keeps it byte for byte, draws and exports exactly as before, and
 * takes every edit that leaves its outline as it is (text, color, size, place, a duplicate, a copy
 * pasted). The rail, its library and the Switch type menu do not offer it, and
 * `board.shape.switch`, a restyle and a pasted style that would turn a shape into it are refused.
 * A block made with it whole (an import, a paste) is let through, since that carries a shape
 * someone already has rather than choosing a new outline. Adapted from the alpha list lane's work.
 *
 * ```mermaid
 * flowchart LR
 *   OUTLINE["An outline"] --> BASIC{"one of the nine?"}
 *   BASIC -->|"yes"| OFFERED["Offered and accepted"]
 *   BASIC -->|"no"| FLAG{"shapes.libraryOutlines on?"}
 *   FLAG -->|"developer switch"| OFFERED
 *   FLAG -->|"held"| HIDDEN["Hidden and refused for new uses;<br/>stored shapes draw as before"]
 * ```
 */
import { SHAPE_TYPES, type ShapeType } from "@notorious/model/blocks";
import type { PluginRefusal } from "@notorious/commands";

/**
 * The shapes plugin's held feature: every outline that is not one of the nine.
 */
export const LIBRARY_OUTLINES = "shapes.libraryOutlines";

/**
 * The nine outlines of the alpha, by the protocol's names: rectangle, rounded rectangle, oval,
 * rhombus, triangle, parallelogram, star, speech bubble and block arrow.
 */
const NINE: readonly string[] = [
  "rectangle",
  "round_rectangle",
  "circle",
  "rhombus",
  "triangle",
  "parallelogram",
  "star",
  "wedge_round_rectangle_callout",
  "right_arrow",
];

/**
 * The outlines the alpha offers, in the protocol's order.
 */
export const BASIC_SHAPE_TYPES: readonly ShapeType[] = Object.freeze(
  SHAPE_TYPES.filter((shape) => NINE.includes(shape)),
);

/**
 * The basic outlines by name, for names from outside.
 */
const BASIC: ReadonlySet<string> = new Set(BASIC_SHAPE_TYPES);

/**
 * Whether `shape` is one of the nine. Anything that is no outline's name is not.
 */
export function isBasicShape(shape: unknown): boolean {
  return typeof shape === "string" && BASIC.has(shape);
}

/**
 * The own field `name` of `value`, or undefined: no getter runs and no prototype name is read.
 */
function ownField(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  return Object.getOwnPropertyDescriptor(value, name)?.value;
}

/**
 * How each edit that chooses an outline names it in its input.
 */
const CHOOSERS: ReadonlyMap<string, (input: unknown) => unknown> = new Map([
  ["board.shape.switch", (input: unknown) => ownField(input, "shape")],
  ["board.block.style", (input: unknown) => ownField(ownField(input, "patch"), "shape")],
  ["board.style.paste", (input: unknown) => ownField(ownField(input, "style"), "shape")],
]);

/**
 * The outline an edit's input would turn shapes into: `board.shape.switch`'s `shape`, and the
 * `shape` of a restyle's `patch` and of a pasted style. Every other edit chooses no outline. Only a
 * string read as an own field counts.
 */
export function outlinesNamed(name: string, input: unknown): string[] {
  const read = CHOOSERS.get(name);
  const chosen = read === undefined ? undefined : read(input);
  return typeof chosen === "string" ? [chosen] : [];
}

/**
 * The registry's check for the held outlines (`CommandPlugin.refuses`).
 */
export const LIBRARY_OUTLINES_REFUSAL: PluginRefusal = libraryOutlinesRefusal;

/**
 * An edit that would turn shapes into an outline that is not one of the nine is refused while the
 * feature is held, by the outline's name; every edit is let through while it is open.
 */
function libraryOutlinesRefusal(
  host: Parameters<PluginRefusal>[0],
  name: string,
  input: unknown,
): string | null {
  if (host.isFeatureOn(LIBRARY_OUTLINES)) return null;
  const held = outlinesNamed(name, input).find((shape) => !isBasicShape(shape));
  if (held === undefined) return null;
  return `the outline ${JSON.stringify(held.slice(0, 40))} is held back until a later release ` +
    "(feature.unreleased); shapes already drawn with it keep it";
}
