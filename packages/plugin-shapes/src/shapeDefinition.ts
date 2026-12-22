/**
 * @module
 * The shape (#49, #131, #994, ADR-0082, ADR-0241): a block drawn as one of 86 outlines, the
 * reference whiteboard's 21 basic ones (a rectangle, a circle, a rhombus, an arrow), its 24
 * flowchart ones (a decision, a terminator, a document, a database), nine basic UML ones (a class,
 * an actor, a package) eight network ones (a server, a router, a laptop) twelve BPMN basics (an
 * event, a gateway, a pool) and twelve wireframe shapes (a browser, a button, a toggle), with text
 * inside it and no title. Its outline is the style field
 * `shape`, so it travels, copies, undoes and exports as every other style field does, and an
 * outline this build does not know (one a newer build wrote) is kept as stored and read as a
 * rectangle. Its text holds at most 6,000 characters, as the reference whiteboard's does. It
 * resizes freely down to 8 by 8 board units.
 *
 * It is written to JSON Canvas as a text node holding its text, in its fill's color, with its
 * kind and style under `notorious`, so an import reads it back as the same shape; to Markdown as
 * a list entry in a "Shapes" file, its outline's name first; and to CSV as a row of its outline
 * and its text.
 *
 * The definition is the shapes plugin's (#1544, ADR-0368): data and pure functions with no I/O,
 * handed to the model in every process that reads a board through `SHAPES_MODEL`
 * (`shapesModel.ts`), which the app joins before anything reads a block. A process composed
 * without it keeps a stored shape byte for byte as a kind it does not know. Its outlines
 * (`shapeOutline`, `outlineOf`) stay the model's, since a connector attaches to them and a sticky
 * draws them.
 */
import {
  BORDER_STYLES,
  FONT_FAMILIES,
  MAP_LAYOUTS,
  SHAPE_TYPES,
  type ShapeType,
  TEXT_ALIGNS,
  VERTICAL_ALIGNS,
} from "@notorious/protocol";
import {
  type Block,
  canvasKind,
  canvasNodeStyle,
  canvasRichText,
  type CanvasStyle,
  defineBlock,
  exportedColor,
  flipText,
  markdownText,
  OPACITY_SHAPE,
  OPACITY_TEXT,
  readStyle,
  type RichTextRule,
  rotationText,
  type Size,
  type StyleDeclarations,
  turnedWords,
  withCanvasRichText,
} from "@notorious/model/blocks";

/**
 * The most characters a shape's text holds, as the reference whiteboard's.
 */
export const MAX_SHAPE_TEXT = 6_000;

/**
 * The outline a shape is drawn as when its style names none, or names one this build does not
 * know.
 */
export const DEFAULT_SHAPE: ShapeType = "rectangle";

/**
 * The Markdown section a board's shapes are written under.
 */
export const SHAPES_SECTION = "Shapes";

/**
 * The shape's nouns.
 */
const SHAPE_NOUN = Object.freeze({ bare: "shape", indefinite: "a shape", plural: "shapes" });

/**
 * The shape's style (ADR-0082): its outline; a white fill and a border in the theme's text color,
 * 2 units wide, each with its opacity and the border's dash; square corners, which a rounded
 * rectangle draws rounded; and its text in the sans, sized to fit, centered both ways, as the
 * reference whiteboard draws a shape's text.
 */
const SHAPE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  shape: { type: "choice", group: "shape", choices: SHAPE_TYPES, default: DEFAULT_SHAPE },
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "white",
  },
  fillOpacity: OPACITY_SHAPE,
  border: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: true,
    default: "auto",
  },
  borderOpacity: OPACITY_SHAPE,
  borderStyle: { type: "choice", group: "shape", choices: BORDER_STYLES, default: "solid" },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 24,
    step: 1,
    auto: false,
    default: 2,
  },
  cornerRadius: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 100,
    step: 1,
    auto: false,
    default: 0,
  },
  textColor: {
    type: "color",
    group: "text",
    palette: "board",
    custom: true,
    none: false,
    auto: true,
    default: "auto",
  },
  textOpacity: OPACITY_TEXT,
  fontFamily: { type: "choice", group: "text", choices: FONT_FAMILIES, default: "sans" },
  fontSize: {
    type: "number",
    group: "text",
    minimum: 8,
    maximum: 288,
    step: 1,
    auto: true,
    default: "auto",
  },
  textAlign: { type: "choice", group: "text", choices: TEXT_ALIGNS, default: "center" },
  verticalAlign: { type: "choice", group: "text", choices: VERTICAL_ALIGNS, default: "middle" },
  // A mind map's root (#1902, ADR-0423): stored, never derived, since a map can hold a cycle; a
  // shape with none set is no root. Its layout is the map's, right_tree when none is set.
  mapRoot: { type: "toggle", group: "block", default: false },
  mapLayout: { type: "choice", group: "block", choices: MAP_LAYOUTS, default: "right_tree" },
});

/**
 * The outline a shape is drawn as: the one its style names, or a rectangle for none or for a name
 * this build does not know.
 */
export function shapeTypeOf(block: Pick<Block, "style">): ShapeType {
  return readStyle(SHAPE, block.style).shape ?? DEFAULT_SHAPE;
}

/**
 * An outline's name as a person reads it: `round_rectangle` is "Round rectangle".
 */
export function shapeLabel(shape: ShapeType): string {
  const words = shape.replaceAll("_", " ");
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/**
 * What a shape carries under `notorious` in JSON Canvas, and its color: its kind and its style,
 * always, so an import reads it back as a shape and not as a note.
 */
function canvasLook(block: Block): CanvasStyle {
  const color = exportedColor(block.style.fill);
  return {
    ...(color === undefined ? {} : { color }),
    notorious: { kind: "shape", style: block.style },
  };
}

/**
 * A shape's Markdown entry: a list item naming its outline, then its text, each line after the
 * first indented so it stays in the item.
 */
function markdownEntry(block: Block): string {
  const turned = turnedWords(block);
  const label = `${shapeLabel(shapeTypeOf(block))}${turned === "" ? "" : `, ${turned}`}`;
  const text = markdownText(block.text, block).trim();
  if (text === "") return `- ${label}`;
  return `- ${label}: ${text.split(/\r?\n/).join("\n  ")}`;
}

/**
 * The size a shape starts at, and goes back to with Scale to original size (#78): the reference
 * whiteboard's default basic shape, 120 by 120 on screen at 100% (ADR-0432, fiveStars
 * parity/kinds/shape.md).
 */
export const SHAPE_SIZE: Size = Object.freeze({ w: 120, h: 120 });

/**
 * What a shape's text takes of rich text (ADR-0121): bold, italic, underline, strikethrough, color
 * and highlight, as the reference whiteboard's shapes do; no links and no lists.
 */
export const SHAPE_RICH: RichTextRule = Object.freeze({
  marks: Object.freeze(["bold", "italic", "underline", "strike", "color", "highlight"] as const),
  lists: false,
});

/**
 * The shape's definition.
 */
export const SHAPE = defineBlock({
  kind: "shape",
  relationshipMarks: ["([", "])"],
  noun: SHAPE_NOUN,
  defaultSize: SHAPE_SIZE,
  minimumSize: { w: 8, h: 8 },
  resize: "free",
  layer: "card",
  marquee: "touch",
  fields: {
    title: "none",
    body: true,
    collapsible: false,
    target: false,
    maxText: MAX_SHAPE_TEXT,
    richText: SHAPE_RICH,
  },
  style: SHAPE_STYLE,
  canContain: false,
  rotatable: true,
  flips: true,
  originalSize: () => SHAPE_SIZE,
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "text",
    typing: "replace",
    activation: "edit",
    onCreate: "select",
    drawToAdd: "box",
    dots: "hover",
    handles: "all",
    // Its own three rows, then the shared Flip submenu (shape.md §7, #1895).
    kindRows: Object.freeze(["edit", "shape-type", "shape-reset-size", "flip"]),
  }),
  formats: {
    jsonCanvas: {
      write: (block) => ({
        type: "text",
        text: markdownText(block.text, block),
        ...canvasRichText(block, canvasLook(block)),
      }),
      // Only a node Notorious wrote is a shape; any other tool's text node is a note.
      read: (node, place) =>
        node.type === "text" && canvasKind(node, undefined) === "shape"
          ? {
            ...place,
            kind: "shape",
            ...withCanvasRichText({ text: node.text.slice(0, MAX_SHAPE_TEXT) }, node, SHAPE_RICH),
            ...canvasNodeStyle(node, { style: SHAPE_STYLE, noun: SHAPE_NOUN }),
          }
          : null,
    },
    markdown: { section: SHAPES_SECTION, entry: markdownEntry },
    csv: {
      columns: ["shape", "text", "rotation", "flip"],
      row: (block) => [shapeTypeOf(block), block.text, rotationText(block), flipText(block)],
    },
  },
});
