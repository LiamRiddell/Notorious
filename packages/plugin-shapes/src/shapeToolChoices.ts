/**
 * @module
 * The shape tool's choices (#63, #131): the Shapes flyout on the tool rail, laid out as the
 * reference whiteboard's, with Rectangle (R), Oval (O), Rhombus, Triangle and Block arrow, then
 * More shapes, which opens the shape library: every outline by category (Basic, then Flowchart),
 * searched by name and by the words people use for it ("diamond" finds the rhombus and the
 * decision, "hex" the hexagon), recent shapes first. The flowchart set is the reference
 * whiteboard's 24 (#131, #994, ADR-0241); UML, Network, BPMN (#1030, its common set since #1251)
 * and Wireframe (#1031) follow. Each choice is an outline's name (ADR-0082), the id the rail
 * remembers as the slot's last choice; a shape the tool adds, by a click or a drag, takes the
 * outline chosen. The reference whiteboard's five keep the kit's own drawings; every other outline
 * is drawn from its geometry (shapeOutlineIcons.ts). The flyout's lines and connectors belong to
 * the line slot.
 */
import { type BlockStyle, SHAPE_TYPES, type ShapeType } from "@notorious/model/blocks";
import { pageFeatureIsOn, type ToolVariant } from "@notorious/app/plugin";
import { isBasicShape, LIBRARY_OUTLINES } from "./basicShapes.ts";
import { translate } from "./shapesWords.ts";
import { outlineIcon } from "./shapeOutlineIcons.ts";
import { mapLayoutOf, mapRootStyle } from "./mindMapRootTool.ts";
import { OUTLINE_CHOICES, type ShapeCategory } from "./shapeCatalog.ts";

export { SHAPE_CATEGORIES, type ShapeCategory } from "./shapeCatalog.ts";

/**
 * A category's name in the language shown.
 */
export function shapeCategoryName(category: ShapeCategory): string {
  return translate("tool.shape.category", { category });
}

/**
 * An outline's name as the flyout, the library and the toolbar's type menu show it ("Oval" for a
 * circle).
 */
export function shapeName(shape: ShapeType): string {
  // A message holds the outlines' names, chosen by their category and their key.
  const choice = OUTLINE_CHOICES[shape];
  return translate(choice.message ?? "tool.shape.name", { category: choice.category, shape });
}

/**
 * The library category an outline is listed under, in the language shown, in the rail's library
 * and the toolbar's type menu (#1029).
 */
export function shapeCategory(shape: ShapeType): string {
  return shapeCategoryName(OUTLINE_CHOICES[shape].category);
}

/**
 * The other words that find an outline in a search, besides its name ("hex" for a hexagon).
 */
export function shapeKeywords(shape: ShapeType): readonly string[] {
  return OUTLINE_CHOICES[shape].keywords;
}

/**
 * The outlines the flyout lists, as the reference whiteboard's Shapes and lines flyout does
 * (parity/rail/shapes.md): Block arrow, which reference whiteboard lists with its lines, then
 * Rectangle, Oval, Rhombus and Triangle; the rest (Rounded rectangle, Parallelogram, Star and
 * Speech bubble among them) are in the library alone, behind More shapes.
 */
export const FIRST: readonly ShapeType[] = Object.freeze([
  "right_arrow",
  "rectangle",
  "circle",
  "rhombus",
  "triangle",
]);

/**
 * The Shapes slot's choices: the five the flyout lists first, then every other outline in the
 * library under its category, each with the words that find it.
 */
export const SHAPE_CHOICES: readonly ToolVariant[] = Object.freeze([
  ...FIRST,
  ...SHAPE_TYPES.filter((shape) => !FIRST.includes(shape)),
].map((shape) => {
  const choice = OUTLINE_CHOICES[shape];
  return Object.freeze({
    id: shape,
    icon: choice.icon ?? outlineIcon(shape),
    // The words are made when read, in the language shown then.
    get label(): string {
      return shapeName(shape);
    },
    ...(choice.key === undefined ? {} : { key: choice.key }),
    get category(): string {
      return shapeCategoryName(choice.category);
    },
    keywords: Object.freeze([...choice.keywords]),
    ...(FIRST.includes(shape) ? { cluster: shape === "right_arrow" ? "lines" : "shapes" } : {
      flyout: false as const,
    }),
    // An outline past the nine waits for the shape library release (0.38.0, ADR-0421).
    ...(isBasicShape(shape) ? {} : { feature: LIBRARY_OUTLINES }),
  });
}));

/**
 * Each outline's name, for names from outside: a choice the rail remembers is read here, so a
 * prototype word or a name from a newer build adds a rectangle.
 */
const OUTLINES: ReadonlyMap<string, ShapeType> = new Map(
  SHAPE_TYPES.map((shape): [string, ShapeType] => [shape, shape]),
);

/**
 * The look a new shape starts with, as the reference whiteboard draws its basic shapes (ADR-0432):
 * no fill, so the board shows through, and the declaration's border, 2 units in the kit's strongest
 * ink. Shapes already on a board keep the fill they were drawn with.
 */
export const NEW_SHAPE_LOOK: BlockStyle = Object.freeze({ fill: "none" });

/**
 * The style a shape the tool adds starts with: a mind map's root for a Mind map tile (#1902), the
 * new shape's look with the outline chosen, or
 * the look alone for a rectangle, a choice not made, one that is no outline, or a library outline
 * while it is held back (a choice the rail remembers from a development run).
 */
export function shapeStyleFor(variant: string | undefined): BlockStyle {
  // A mind map's tile places its root (#1902).
  const layout = mapLayoutOf(variant);
  if (layout !== undefined) return mapRootStyle(layout);
  const shape = variant === undefined ? undefined : OUTLINES.get(variant);
  if (shape === undefined || shape === "rectangle") return NEW_SHAPE_LOOK;
  if (!isBasicShape(shape) && !pageFeatureIsOn(LIBRARY_OUTLINES)) return NEW_SHAPE_LOOK;
  return Object.freeze({ ...NEW_SHAPE_LOOK, shape });
}
