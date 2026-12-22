/**
 * @module
 * The bar a mind map's root shows (#1903, ADR-0484), the reference whiteboard's root bar in the
 * slots it keeps: Layout, a menu of the map's six layouts, and Branch color, a menu of the eight
 * branch colors, each one change and one undo step over the whole map (`board.mindmap.layout`,
 * `board.mindmap.color`). It shows only over a root selected alone, a shape marked `mapRoot`; every
 * other shape's bar is as it was. The rest of the root's bar, the node shape, font size, bold,
 * link, text color, highlight, lock and More, is the shape's own.
 *
 * ```mermaid
 * flowchart LR
 *   ROOT["A root selected alone"] --> LAYOUT["Layout: board.mindmap.layout {id, layout}"]
 *   ROOT --> COLOR["Branch color: board.mindmap.color {id, color}"]
 * ```
 */
import { type BoardColor, colorLabel } from "@notorious/model/blocks";
import { MAP_LAYOUTS } from "@notorious/protocol";
import {
  type ControlChoice,
  type ControlState,
  type SceneBlock,
  SECTION_GROUP,
  SECTION_ORDER,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { translate, worded } from "./shapesWords.ts";
import { mapLayoutIcon } from "./mindMapRootTool.ts";

/**
 * The branch colors a root's menu offers, the palette's eight hues in the order a colorful map
 * hands them to its first level branches (`MAP_BRANCH_COLORS` in the connectors plugin).
 */
export const MAP_COLOR_CHOICES: readonly BoardColor[] = Object.freeze([
  "violet",
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "pink",
]);

/**
 * The root a selection is, or undefined: exactly one block, a shape marked `mapRoot`.
 */
export function selectedRoot(selection: SelectionView): SceneBlock | undefined {
  const [only, second] = selection.blocks;
  return only !== undefined && second === undefined && only.style.mapRoot === true
    ? only
    : undefined;
}

/**
 * The layout the selected root lays its map out in; `right_tree` for a root that names none.
 */
export function layoutState(selection: SelectionView): ControlState {
  const root = selectedRoot(selection);
  return root === undefined ? undefined : root.style.mapLayout ?? "right_tree";
}

/**
 * The branch color the selected root draws in: its own border when that is one of the eight.
 */
export function colorState(selection: SelectionView): ControlState {
  const border = selectedRoot(selection)?.style.border;
  return MAP_COLOR_CHOICES.find((color) => color === border);
}

/**
 * The six layouts as a menu's choices, each laying the selected root's map out in it.
 */
export const MAP_LAYOUT_CHOICES: readonly ControlChoice[] = Object.freeze(
  MAP_LAYOUTS.map((layout): ControlChoice =>
    Object.freeze({
      id: layout,
      get label(): string {
        return translate("tool.shape.mapLayout", { layout });
      },
      icon: mapLayoutIcon(layout),
      command: "board.mindmap.layout",
      inputs: (selection: SelectionView) => {
        const root = selectedRoot(selection);
        return root === undefined ? [] : [{ id: root.id, layout }];
      },
    })
  ),
);

/**
 * The eight branch colors as a menu's choices, each a swatch coloring the whole map's branches.
 */
export const MAP_COLOR_MENU: readonly ControlChoice[] = Object.freeze(
  MAP_COLOR_CHOICES.map((color): ControlChoice =>
    Object.freeze({
      id: color,
      get label(): string {
        return colorLabel(color);
      },
      swatch: color,
      command: "board.mindmap.color",
      inputs: (selection: SelectionView) => {
        const root = selectedRoot(selection);
        return root === undefined ? [] : [{ id: root.id, color }];
      },
    })
  ),
);

/**
 * A root's own section: Layout and Branch color, shown over a root selected alone.
 */
export const MAP_SECTION: ToolbarSection = Object.freeze({
  id: "mindmap",
  order: SECTION_ORDER.shapeType,
  priority: 36,
  group: SECTION_GROUP.shape,
  mode: "block",
  shows: (selection: SelectionView) => selectedRoot(selection) !== undefined,
  controls: Object.freeze([
    worded<ToolbarControl>("bar.map.layout", {
      id: "layout",
      kind: "menu",
      icon: "git-branch",
      action: Object.freeze({ choices: MAP_LAYOUT_CHOICES }),
      state: layoutState,
      enabled: () => true,
    }),
    worded<ToolbarControl>("bar.map.color", {
      id: "branch-color",
      kind: "menu",
      icon: "palette",
      action: Object.freeze({ choices: MAP_COLOR_MENU }),
      state: colorState,
      enabled: () => true,
    }),
  ]),
});
