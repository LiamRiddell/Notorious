/**
 * @module
 * The shape's view (#49, ADR-0082): its card draws the shape with its text centered, edited inside
 * the shape itself at every zoom, as a sticky is: a double click puts the caret where it was
 * clicked, Enter and adding one open its text with the caret at the end, and a key typed with it
 * selected alone replaces its text, as in the reference whiteboard. Its add tool is the rail's
 * Shapes slot (S, #63), whose flyout picks the outline the next shape takes (R a rectangle, O an
 * oval), placed by a click or drawn by a drag (#58). Its toolbar is its own module
 * (shapeToolbar.ts, #92): its type, then its text and look from its style declaration, then Lock,
 * or Unlock alone on a shape locked in place. Its own menu rows (#1895) are Edit, Change shape and
 * Reset size (`shapeMenu.ts`), and a screen reader hears its outline's name in the language shown
 * ("Shape, Rhombus"). The shapes plugin hands it to the page with the shape's drawing
 * (`shapesPage.ts`, ADR-0364 addendum).
 */
import {
  type AddTool,
  type BlockContext,
  type BlockKindView,
  caretAt,
  type EditRequest,
  keptRows,
  type KindInstance,
  lazyEditing,
  plainInstance,
} from "@notorious/app/plugin";
import { translate, worded } from "./shapesWords.ts";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { SHAPE, shapeTypeOf } from "./shapeDefinition.ts";
import { shapeMenuRows } from "./shapeMenu.ts";
import { ShapeCard } from "./shapeCard.tsx";
import { fittedShape } from "./shapeFitted.ts";
import { SHAPE_CHOICES, shapeName, shapeStyleFor } from "./shapeToolChoices.ts";
import { MIND_MAP_CHOICES, shapeSizeFor } from "./mindMapRootTool.ts";
import { SHAPE_TOOLBAR } from "./shapeToolbar.ts";

/**
 * The shape's editor, loaded on the first edit or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "shape",
  () => import("./shapeEditor.tsx").then((module) => module.ShapeEditor),
  ShapeCard,
);

/**
 * The shape's text with the caret at its end.
 */
const TEXT_AT_END: EditRequest = Object.freeze({ field: "text", entry: "end" });

/**
 * The shape's running instance: its toolbar, and its kind rows (Edit, Change shape and Reset size,
 * #1895) for the selected shapes, read again when they change.
 */
function shapeInstance(context: BlockContext<"shape">): KindInstance {
  const kept = keptRows(() => shapeMenuRows(context.blocks()));
  return { ...plainInstance([], SHAPE_TOOLBAR), changed: kept.renew, menuRows: kept.rows };
}

/**
 * What a screen reader hears after the noun "Shape" (#1888, #1895): its outline's name in the
 * language shown, never its id, then the first line of its text when it has one, "Rhombus, Yes".
 */
export function shapeAccessibleName(block: SceneBlock): string {
  const line = block.text.split(/\r?\n/).map((each) => each.trim()).find((each) => each !== "");
  // The mirror cleans the whole name of hidden and reordering characters and cuts it.
  return translate("shape.mirrorName", {
    shape: shapeName(shapeTypeOf(block)),
    has: line === undefined ? "no" : "yes",
    text: line ?? "",
  });
}

/**
 * What the live region says when a shape's outline changes: "Shape, Oval" (#1888).
 */
export function shapeAccessibleChange(block: SceneBlock): string {
  return translate("shape.label", { shape: shapeName(shapeTypeOf(block)) });
}

/**
 * The shape's view.
 */
export const SHAPE_VIEW: BlockKindView<"shape"> = Object.freeze({
  kind: "shape",
  definition: SHAPE,
  tool: worded<AddTool>("shape.name", {
    get description() {
      return translate("shape.toolDescription");
    },
    key: "S",
    named: true,
    railPlace: 4,
    icon: "square",
    // The app draws the flyout beside the slot, since the kit's own Shapes flyout belongs to a
    // tool it names `shapes` and lists the line tools too.
    // The shapes, then the Mind map section's six layouts as tiles (#1902).
    variants: Object.freeze([...SHAPE_CHOICES, ...MIND_MAP_CHOICES]),
    // The reference whiteboard's Shapes and lines: the line's presets join this slot's flyout
    // (fiveStars 02).
    holdsLines: true,
    get library() {
      return translate("shape.more");
    },
    addStyle: shapeStyleFor,
    addSize: shapeSizeFor,
  }),
  card: Object.freeze({ Body: ShapeCard, offsetTop: 0, measuresHeight: false }),
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["text"] as const),
    onEnter: TEXT_AT_END,
    onPointer: caretAt,
    // The size the text is fitted to (#68), which the view zooms to when it is too small to read.
    textSize: (block: SceneBlock) => fittedShape(block).fontSize,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: SHAPE_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's shape bar is 906; 10% more is 996.
  toolbarWidth: 996,
  accessibleName: shapeAccessibleName,
  accessibleChange: shapeAccessibleChange,
  mount: (context: BlockContext<"shape">) => shapeInstance(context),
});
