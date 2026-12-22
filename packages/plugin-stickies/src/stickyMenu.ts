/**
 * @module
 * The sticky's own rows at the top of the one menu (#1891, sticky.md §7, rule N1 of ADR-0417):
 * Edit (Enter), Color (a submenu of the sixteen sticky colors, each on its paper swatch), Shape
 * (Square, Rectangle) and Size (S, M, L), each running the command its toolbar control runs, so
 * one row is one change and one undo step. The rows name the selected stickies' ids, so they are
 * made again when the selection changes. Shape checks the shape every selected sticky has, and
 * nothing when they differ (#2847).
 *
 * ```mermaid
 * flowchart LR
 *   SELECTION["Selected stickies' ids"] --> ROWS["stickyMenuRows"]
 *   ROWS --> EDIT["Edit: the text at its end"]
 *   ROWS --> COLOR["Color: board.block.style fill"]
 *   ROWS --> SHAPE["Shape: board.sticky.shape"]
 *   ROWS --> SIZE["Size: board.sticky.size"]
 * ```
 */
import {
  colorLabel,
  STICKY_COLORS,
  STICKY_SHAPES,
  STICKY_SIZE_NAMES,
  type StickyShape,
} from "@notorious/model/blocks";
import { type EditRequest, editRow, type MenuRow } from "@notorious/app/plugin";
import { stickyShapeOfBlock } from "./stickyDefinition.ts";
import { type StickyWordId, translate } from "./stickyWords.ts";

/**
 * The sticky's kind rows in the order its interaction row declares them (sticky.md §7).
 */
export const STICKY_KIND_ROWS = Object.freeze(
  ["edit", "sticky-color", "sticky-shape", "sticky-size"] as const,
);

/**
 * Where Edit puts the caret: at the end of the sticky's text.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * Each shape's word.
 */
const SHAPE_WORDS: Readonly<Record<StickyShape, StickyWordId>> = Object.freeze({
  square: "bar.sticky.square",
  rectangle: "bar.sticky.rectangle",
});

/**
 * The Color submenu: each sticky color as a swatch, setting every selected sticky's fill.
 */
function colorRow(ids: readonly string[]): MenuRow {
  const items = STICKY_COLORS.map((color): MenuRow => ({
    id: `sticky-color-${color}`,
    label: colorLabel(color),
    swatch: color,
    does: { command: "board.block.style", input: { ids, patch: { fill: color } } },
  }));
  return {
    id: "sticky-color",
    label: translate("menu.sticky.color"),
    icon: "palette",
    does: { items },
  };
}

/**
 * The shape each of `blocks` has: the one it stores, else the one its proportions are nearest (a
 * sticky an import made, or from a newer build), as the Shape command reads it.
 */
export function stickyShapesOf(
  blocks: readonly { readonly style: unknown; readonly w: number; readonly h: number }[],
): StickyShape[] {
  return blocks.map(stickyShapeOfBlock);
}

/**
 * The Shape submenu: Square and Rectangle, the one every selected sticky has checked. `shapes` is
 * each selected sticky's shape; a choice is checked only when they all have it, so a mixed
 * selection checks none.
 */
function shapeRow(ids: readonly string[], shapes: readonly StickyShape[]): MenuRow {
  const items = STICKY_SHAPES.map((shape): MenuRow => ({
    id: `sticky-shape-${shape}`,
    label: translate(SHAPE_WORDS[shape]),
    checked: shapes.length > 0 && shapes.every((have) => have === shape),
    does: { command: "board.sticky.shape", input: { ids, shape } },
  }));
  return {
    id: "sticky-shape",
    label: translate("tool.sticky.shape"),
    icon: "square",
    does: { items },
  };
}

/**
 * The Size submenu: S, M and L, each named in full.
 */
function sizeRow(ids: readonly string[]): MenuRow {
  const items = STICKY_SIZE_NAMES.map((size): MenuRow => ({
    id: `sticky-size-${size}`,
    label: translate("tool.sticky.sizeAndName", {
      size,
      name: translate("tool.sticky.sizeName", { size }),
    }),
    does: { command: "board.sticky.size", input: { ids, size } },
  }));
  return {
    id: "sticky-size",
    label: translate("bar.sticky.size"),
    icon: "maximize",
    does: { items },
  };
}

/**
 * The sticky's kind rows for the stickies `ids`: Edit, Color, Shape and Size; none for no sticky.
 * `shapes` are the shapes those stickies have now, which the Shape row checks. The menu shows Edit
 * only while one block is selected, as it opens an edit on one.
 */
export function stickyMenuRows(
  ids: readonly string[],
  shapes: readonly StickyShape[],
): MenuRow[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const own = Object.freeze([...ids]);
  // A shape that is not one of ours, or a list that does not match the ids, says nothing: a mixed
  // selection must not look like a uniform one.
  const known = Array.isArray(shapes) && shapes.length === own.length &&
    shapes.every((shape) => STICKY_SHAPES.includes(shape));
  const have = known ? shapes : [];
  return [editRow({ edit: TEXT_AT_END }), colorRow(own), shapeRow(own, have), sizeRow(own)];
}
