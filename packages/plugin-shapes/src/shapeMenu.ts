/**
 * @module
 * The shape's own rows at the top of the one menu (#1895, shape.md §7, rule N1 of ADR-0417): Edit
 * (Enter), Change shape (a submenu of the outlines offered, the one the shapes have checked) and
 * Reset size (the default size of its outline), each running the command its toolbar control
 * runs, so one row is one change and one undo step; then the shared Flip submenu. Change shape
 * offers the nine basic outlines while the shape library is held back (ADR-0421), and every outline
 * once it is open, the rest in one submenu a library category. The rows name the selected shapes
 * that may change, so they are made again when the selection or its shapes change.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected shapes"] --> ROWS["shapeMenuRows"]
 *   ROWS --> EDIT["Edit: the text at its end"]
 *   ROWS --> CHANGE["Change shape: board.shape.switch"]
 *   ROWS --> RESET["Reset size: board.block.original_size"]
 * ```
 */
import { type EditRequest, editRow, type MenuRow, pageFeatureIsOn } from "@notorious/app/plugin";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { SHAPE_TYPES, type ShapeType } from "@notorious/model/blocks";
import { BASIC_SHAPE_TYPES, isBasicShape, LIBRARY_OUTLINES } from "./basicShapes.ts";
import { OUTLINE_CHOICES, SHAPE_CATEGORIES, type ShapeCategory } from "./shapeCatalog.ts";
import { SHAPE, SHAPE_SIZE, shapeTypeOf } from "./shapeDefinition.ts";
import { outlineIcon } from "./shapeOutlineIcons.ts";
import { FIRST, shapeCategoryName, shapeName } from "./shapeToolChoices.ts";
import { translate } from "./shapesWords.ts";

/**
 * The nine basic outlines in the menu's order: the five the flyout lists (Block arrow, Rectangle,
 * Oval, Rhombus, Triangle), then the four it leaves to More shapes (Rounded rectangle,
 * Parallelogram, Star, Speech bubble), which the menu lists in the protocol's order.
 */
export const BASIC_ORDER: readonly ShapeType[] = Object.freeze([
  ...FIRST,
  ...BASIC_SHAPE_TYPES.filter((shape) => !FIRST.includes(shape)),
]);

/**
 * The shape's kind rows in the order its interaction row declares them (shape.md §7): its own
 * three, then the shared Flip.
 */
export const SHAPE_KIND_ROWS = Object.freeze(
  ["edit", "shape-type", "shape-reset-size", "flip"] as const,
);

/**
 * Where Edit puts the caret: at the end of the shape's text.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * One outline's row: its name, drawn as itself, checked when every shape is that outline already.
 */
function outlineRow(ids: readonly string[], shape: ShapeType, current: ShapeType | null): MenuRow {
  return {
    id: `shape-type-${shape}`,
    label: shapeName(shape),
    icon: outlineIcon(shape),
    checked: current === shape,
    does: { command: "board.shape.switch", input: { ids, shape } },
  };
}

/**
 * The library's outlines past the nine, one submenu a category, in the library's order.
 */
function libraryRows(ids: readonly string[], current: ShapeType | null): MenuRow[] {
  const rest = SHAPE_TYPES.filter((shape) => !isBasicShape(shape));
  return SHAPE_CATEGORIES.flatMap((category: ShapeCategory): MenuRow[] => {
    const items = rest.filter((shape) => OUTLINE_CHOICES[shape].category === category)
      .map((shape) => outlineRow(ids, shape, current));
    if (items.length === 0) return [];
    return [{
      id: `shape-type-category-${category.toLowerCase()}`,
      label: shapeCategoryName(category),
      does: { items },
    }];
  });
}

/**
 * The outline every one of `blocks` is drawn as, or null for none or several.
 */
function sharedOutline(blocks: readonly SceneBlock[]): ShapeType | null {
  const outlines = new Set(blocks.map(shapeTypeOf));
  const [only] = outlines;
  return outlines.size === 1 && only !== undefined ? only : null;
}

/**
 * The Change shape submenu: the nine basic outlines in `BASIC_ORDER`, then, while the shape
 * library is open, the rest by category.
 */
function changeShapeRow(ids: readonly string[], current: ShapeType | null): MenuRow {
  const basic = BASIC_ORDER.map((shape) => outlineRow(ids, shape, current));
  const items = pageFeatureIsOn(LIBRARY_OUTLINES)
    ? [...basic, ...libraryRows(ids, current)]
    : basic;
  return {
    id: "shape-type",
    label: translate("menu.shape.change"),
    icon: outlineIcon(current ?? "rectangle"),
    does: { items },
  };
}

/**
 * The Reset size row: every shape back to its outline's default size about its middle, dimmed
 * when every one is that size already.
 */
function resetSizeRow(blocks: readonly SceneBlock[], ids: readonly string[]): MenuRow {
  const row: MenuRow = {
    id: "shape-reset-size",
    label: translate("menu.shape.resetSize"),
    icon: "maximize",
    does: { command: "board.block.original_size", input: { ids } },
  };
  const there = blocks.every((block) => block.w === SHAPE_SIZE.w && block.h === SHAPE_SIZE.h);
  return there ? { ...row, disabled: translate("menu.shape.atDefaultSize") } : row;
}

/**
 * The shape's kind rows for the selected shapes `blocks`: Edit, Change shape and Reset size; none
 * for no shape. The rows run on the shapes that may change, or on all of them when every one is
 * locked, which the menu dims whole. The menu shows Edit only while one block is selected.
 */
export function shapeMenuRows(blocks: readonly SceneBlock[]): MenuRow[] {
  if (!Array.isArray(blocks)) return [];
  const shapes = blocks.filter((block) => block.kind === SHAPE.kind);
  if (shapes.length === 0) return [];
  const free = shapes.filter((block) => !block.locked);
  const changing = free.length === 0 ? shapes : free;
  const ids = Object.freeze(changing.map((block) => block.id));
  return [
    editRow({ edit: TEXT_AT_END }),
    changeShapeRow(ids, sharedOutline(changing)),
    resetSizeRow(changing, ids),
  ];
}
