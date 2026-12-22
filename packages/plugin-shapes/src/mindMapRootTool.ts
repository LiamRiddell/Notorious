/**
 * @module
 * Making a mind map from the rail (#1902, ADR-0423): the Shapes flyout's Mind map section holds
 * the reference whiteboard's six layouts as tiles (right tree, top down tree, right elbows, top
 * down elbows, two sided and two sided colorful). Picking one arms the shape tool with it, and a
 * click places the map's root: a full radius pill 160 by 56 with a 2 unit border in the first
 * branch color, marked
 * `mapRoot` with the layout picked, its text open for typing. The root is a shape like any other,
 * so it exports as one; its children are added with Tab or its plus circles
 * (`board.mindmap.child`).
 *
 * ```mermaid
 * flowchart LR
 *   TILE["Mind map tile"] -->|"app.tool.set shape, mind_map_right_tree"| ARMED["Shape tool armed"]
 *   ARMED -->|"a click"| ROOT["Root pill, mapRoot, mapLayout"]
 *   ROOT -->|"a plus circle or Tab"| CHILD["board.mindmap.child"]
 * ```
 */
import { type BlockStyle, type Size } from "@notorious/model/blocks";
import { MAP_LAYOUTS } from "@notorious/protocol";
import type { ToolVariant } from "@notorious/app/plugin";
import { translate } from "./shapesWords.ts";

/**
 * One of a mind map's layouts (ADR-0423).
 */
export type MapLayout = (typeof MAP_LAYOUTS)[number];

/**
 * What every mind map choice's id starts with, before its layout.
 */
const MIND_MAP_PREFIX = "mind_map_";

/**
 * The size a root is placed at by a click: the reference whiteboard's pill, about 150 by 55, on the
 * board's grid.
 */
export const MAP_ROOT_SIZE: Size = Object.freeze({ w: 160, h: 56 });

/**
 * The first branch color, which the root is edged in until the map's branch colors say otherwise.
 */
export const MAP_ROOT_BORDER = "violet";

/**
 * Each layout's tile glyph, from the kit's icons.
 */
const LAYOUT_ICONS: Readonly<Record<MapLayout, string>> = Object.freeze({
  right_tree: "list-tree",
  down_tree: "network",
  right_elbows: "git-branch",
  down_elbows: "workflow",
  two_sided: "mind-map",
  two_sided_colorful: "share-2",
});

/**
 * The glyph of a layout's tile and menu row, from the kit's icons.
 */
export function mapLayoutIcon(layout: MapLayout): string {
  return LAYOUT_ICONS[layout];
}

/**
 * The layout a choice names, or undefined for a choice that is no mind map's (an outline, a name
 * from a newer build, a prototype word).
 */
export function mapLayoutOf(variant: string | undefined): MapLayout | undefined {
  if (variant === undefined || !variant.startsWith(MIND_MAP_PREFIX)) return undefined;
  const named = variant.slice(MIND_MAP_PREFIX.length);
  return MAP_LAYOUTS.find((layout) => layout === named);
}

/**
 * The Mind map tiles, one for each of the reference whiteboard's six layouts, in the Shapes slot's
 * library under their own category: the reference whiteboard's Shapes flyout has none, so More
 * shapes holds them.
 */
export const MIND_MAP_CHOICES: readonly ToolVariant[] = Object.freeze(
  MAP_LAYOUTS.map((layout) =>
    Object.freeze({
      id: `${MIND_MAP_PREFIX}${layout}`,
      icon: LAYOUT_ICONS[layout],
      tile: true,
      flyout: false as const,
      // The words are made when read, in the language shown then.
      get label(): string {
        return translate("tool.shape.mapLayout", { layout });
      },
      get category(): string {
        return translate("tool.shape.mindMap");
      },
    })
  ),
);

/**
 * The style a root starts with in `layout`: no fill, as a new shape has, a full radius pill edged
 * 2 units in the first branch color, marked as the map's root.
 */
export function mapRootStyle(layout: MapLayout): BlockStyle {
  return Object.freeze({
    fill: "none",
    shape: "round_rectangle",
    cornerRadius: MAP_ROOT_SIZE.h / 2,
    border: MAP_ROOT_BORDER,
    borderWidth: 2,
    mapRoot: true,
    mapLayout: layout,
  });
}

/**
 * The size a click places for a choice: a root's for a mind map's, none otherwise, so a shape
 * takes the kind's own.
 */
export function shapeSizeFor(variant: string | undefined): Size | undefined {
  return mapLayoutOf(variant) === undefined ? undefined : MAP_ROOT_SIZE;
}
