/**
 * @module
 * The shape's context toolbar (#92), in the reference whiteboard's order and grouped as the owner
 * settled (ADR-0076), text first and then the shape: its type, a menu showing the outline the
 * selection has and opening as the shape library does (#1029, ADR-0241): Recent, a dropdown of the
 * categories (Basic, Flowchart, UML, Network) opened on the selected shape's, or on Basic over a
 * mixed selection, and that category's outlines as tiles, with a search across every category. Each
 * outline is one `board.shape.switch` for every selected shape (#114), which keeps their text,
 * size, style and connectors. Folded into More, the type is a submenu of the categories, each a
 * submenu of its outlines. Then the shape's typeface, size and alignment, its text color, border
 * and fill, made from its style declaration; Align for two or more; then Lock, or Unlock alone on
 * shapes locked in place (#136); then More. Bold is a mark inside the text, so it lands with the
 * text controls of an edit (#212) rather than as a style field here.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["Shape type: Recent, category, outlines"] --> FONT["Font, size"] --> ALIGN["Alignment"]
 *   ALIGN --> LOOK["Text color, border, fill"] --> LOCK["Lock or Unlock"] --> MORE["More"]
 * ```
 */
import { SHAPE_TYPES, type ShapeType } from "@notorious/model/blocks";
import {
  ALIGN_SECTION,
  type ControlChoice,
  type ControlState,
  GROUP_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  type MenuLibrary,
  pageFeatureIsOn,
  SECTION_GROUP,
  SECTION_ORDER,
  selectionValue,
  type SelectionView,
  styleSections,
  TEXT_HIGHLIGHT_SECTION,
  TEXT_MARK_SECTIONS,
  textSections,
  type ToolbarControl,
  type ToolbarSection,
  UNLOCK_SECTION,
  worded,
} from "@notorious/app/plugin";
import { translate } from "./shapesWords.ts";
import { SHAPE } from "./shapeDefinition.ts";
import { outlineIcon } from "./shapeOutlineIcons.ts";
import { shapeCategory, shapeKeywords, shapeName } from "./shapeToolChoices.ts";
import { isBasicShape, LIBRARY_OUTLINES } from "./basicShapes.ts";
import { MAP_SECTION } from "./mindMapToolbar.ts";

/**
 * The outline every selected shape is drawn as, or `mixed` when they differ.
 */
export function shapeTypeState(selection: SelectionView): ControlState {
  return selectionValue(selection.blocks, "shape");
}

/**
 * The one input switching every selected shape to `shape`, or none for no shape.
 */
function typeInputs(shape: ShapeType): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, shape }];
  };
}

/**
 * Each outline as a choice of the type menu, in the protocol's order, drawn as itself, under its
 * library category and found by its words.
 */
export const SHAPE_TYPE_CHOICES: readonly ControlChoice[] = Object.freeze(
  SHAPE_TYPES.map((shape): ControlChoice =>
    Object.freeze({
      id: shape,
      get label(): string {
        return shapeName(shape);
      },
      icon: outlineIcon(shape),
      get category(): string {
        return shapeCategory(shape);
      },
      keywords: Object.freeze([...shapeKeywords(shape)]),
      command: "board.shape.switch",
      inputs: typeInputs(shape),
      // An outline past the nine is offered only while its held feature is open (ADR-0421).
      ...(isBasicShape(shape) ? {} : { feature: LIBRARY_OUTLINES }),
    })
  ),
);

/**
 * The type menu as a library: searched for shapes, with the Shapes slot's Recent.
 */
const SHAPE_LIBRARY: MenuLibrary = Object.freeze({
  get search(): string {
    return translate("bar.shape.search");
  },
  recent: SHAPE.kind,
});

/**
 * The type menu with every outline, as a library searched by category.
 */
const LIBRARY_ACTION = Object.freeze({
  choices: SHAPE_TYPE_CHOICES,
  shows: "chosen" as const,
  library: SHAPE_LIBRARY,
});

/**
 * The type menu with the nine basic shapes, as a grid of icons.
 */
const GRID_ACTION = Object.freeze({ choices: SHAPE_TYPE_CHOICES, shows: "grid" as const });

/**
 * The shape's type: a menu drawn as the outline the selection has, Mixed over shapes of several,
 * opening as a library of one category at a time.
 */
export const SHAPE_TYPE_SECTION: ToolbarSection = Object.freeze({
  id: "shape.type",
  order: SECTION_ORDER.shapeType,
  priority: 35,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.kind.shape", {
      id: "type",
      kind: "menu",
      icon: outlineIcon("rectangle"),
      // The nine basic shapes as a card of icons, as the reference whiteboard's first grid (#1801);
      // the library of every outline, searched by category, while its held feature is open
      // (ADR-0421).
      get action() {
        return pageFeatureIsOn(LIBRARY_OUTLINES) ? LIBRARY_ACTION : GRID_ACTION;
      },
      state: shapeTypeState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The shape's whole bar: its type, its style from its declaration, the highlight over its whole
 * text (#211), Align, then Lock or Unlock; while it is edited, its text sections: its size, bold
 * to strikethrough and its alignment (#203), the text color and the highlight (#211).
 */
export const SHAPE_TOOLBAR: readonly ToolbarSection[] = Object.freeze([
  SHAPE_TYPE_SECTION,
  MAP_SECTION,
  ...styleSections(SHAPE.style),
  ...TEXT_MARK_SECTIONS,
  TEXT_HIGHLIGHT_SECTION,
  ...textSections(SHAPE),
  ALIGN_SECTION,
  GROUP_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);
