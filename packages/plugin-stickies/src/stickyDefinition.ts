/**
 * @module
 * The sticky: a colored card of short text, with a title only when one is set, shown as a bold
 * first line. Solve works out its lines as it does a note's. It keeps its stored width and height,
 * and its text is fitted inside them with font size Auto (ADR-0085). Its four corners scale it,
 * keeping its shape, its text refitting as it grows (ADR-0086). It is written to JSON Canvas as a yellow text node ("3"), or in its
 * fill's color with its style when it has one, and to
 * Markdown as a file of its own.
 *
 * The definition is the stickies plugin's (#1544, ADR-0384): data and pure functions with no I/O,
 * handed to the model in every process that reads a board through `STICKIES_MODEL`
 * (`stickiesModel.ts`), which the app joins before anything reads a block. A process composed
 * without it keeps a stored sticky byte for byte as a kind it does not know.
 */
import { FONT_FAMILIES, STICKY_SHAPES, TEXT_ALIGNS, VERTICAL_ALIGNS } from "@notorious/protocol";
import {
  authorExportName,
  type Block,
  canvasKind,
  canvasNodeStyle,
  canvasRichText,
  canvasStyle,
  cardFile,
  cardFromMarkdown,
  cardMarkdown,
  DEFAULT_STICKY_COLOR,
  defineBlock,
  type MarkdownFile,
  readStyle,
  type RichTextRule,
  type Size,
  type StickyShape,
  stickyShapeOfSize,
  stickySize,
  type StyleDeclarations,
  textWithResults,
  withCanvasRichText,
} from "@notorious/model/blocks";

/**
 * The JSON Canvas preset color a sticky is written in: yellow.
 */
export const STICKY_CANVAS_COLOR = "3";

/**
 * What a sticky's text takes of rich text (ADR-0121): bold, italic, underline, strikethrough and
 * links, as the reference whiteboard's stickies do; no lists, which keeps Tab for making the next
 * sticky, and no color, since a sticky's ink follows its fill.
 */
export const STICKY_TEXT: RichTextRule = Object.freeze({
  marks: Object.freeze(["bold", "italic", "underline", "strike", "link"] as const),
  lists: false,
});

/**
 * The sticky's nouns.
 */
const STICKY_NOUN = Object.freeze({ bare: "sticky", indefinite: "a sticky", plural: "stickies" });

/**
 * The sticky's style: the fields it takes, their defaults and their toolbar groups (ADR-0056).
 */
const STICKY_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  fill: {
    type: "color",
    group: "shape",
    palette: "sticky",
    // A color of the person's own or a brand color as well as the sixteen (#1800), its ink
    // computed to 4.5 to 1 as the board palette's is; custom hex was always in the style schema.
    custom: true,
    none: false,
    auto: false,
    default: DEFAULT_STICKY_COLOR,
  },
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
  stickyShape: { type: "choice", group: "shape", choices: STICKY_SHAPES, default: "square" },
  // Off unless a person turns it on, as the reference whiteboard's is (#206, ADR-0185).
  showAuthor: { type: "toggle", group: "block", default: false },
});

/**
 * The size a sticky starts at: S square.
 */
const STICKY_SIZE: Size = stickySize("square", "S");

/**
 * A sticky's Markdown file: the card's, and, while its person shows its author (#206, ADR-0185), a
 * last paragraph `(by Name)`, an agent as `(by Agent: Name)`. The name is the whole cleaned name,
 * with what Markdown would read as markup escaped. A sticky that shows no author, or has none,
 * adds nothing.
 */
function stickyFile(block: Block, results: Parameters<typeof cardFile>[1]): MarkdownFile {
  const file = cardFile(block, results);
  const name = authorExportName(block.author);
  if (name === "" || readStyle(STICKY, block.style).showAuthor !== true) return file;
  const escaped = name.replace(/[\\[\]<>*_`]/g, (char) => `\\${char}`);
  return { ...file, text: `${file.text.trimEnd()}\n\n(by ${escaped})\n` };
}

/**
 * The shape a sticky has: the one it stores, else the one its proportions are nearest (a sticky from
 * a newer build's shape, or one an import made). The Shape command, the bar's size cell and the
 * Shape menu all read it here, so they cannot disagree.
 */
export function stickyShapeOfBlock(
  block: { readonly style: unknown; readonly w: number; readonly h: number },
): StickyShape {
  return readStyle(STICKY, block.style).stickyShape ?? stickyShapeOfSize(block);
}

/**
 * The sticky's definition.
 */
export const STICKY = defineBlock({
  kind: "sticky",
  relationshipMarks: ["[", "]"],
  noun: STICKY_NOUN,
  defaultSize: STICKY_SIZE,
  minimumSize: { w: 80, h: 40 },
  resize: "keep-ratio",
  layer: "card",
  marquee: "touch",
  fields: {
    title: "optional-line",
    body: true,
    collapsible: false,
    target: false,
    richText: STICKY_TEXT,
    tags: true,
    author: true,
    votes: true,
  },
  style: STICKY_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  // The S size of the shape its proportions are nearest.
  originalSize: (block) => stickySize(stickyShapeOfSize(block), "S"),
  solve: true,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "text",
    typing: "replace",
    activation: "edit",
    onCreate: "select",
    drawToAdd: "box-ratio",
    // The reference whiteboard outlines no sticky on hover and shows its dots once it is selected
    // (ADR-0442).
    dots: "selected",
    handles: "all",
    hoverOutline: false,
    // Edit, Color, Shape and Size, first in the menu (sticky.md §7, #1891).
    kindRows: Object.freeze(["edit", "sticky-color", "sticky-shape", "sticky-size"]),
  }),
  formats: {
    jsonCanvas: {
      write: (block, results) => ({
        type: "text",
        text: cardMarkdown(block, results).trimEnd(),
        ...canvasRichText(block, canvasStyle(block, STICKY_CANVAS_COLOR)),
      }),
      read: (node, place) =>
        node.type === "text" &&
          canvasKind(node, node.color === STICKY_CANVAS_COLOR ? "sticky" : undefined) === "sticky"
          ? {
            ...place,
            kind: "sticky",
            ...withCanvasRichText(cardFromMarkdown(node.text), node, STICKY_TEXT),
            ...canvasNodeStyle(node, { style: STICKY_STYLE, noun: STICKY_NOUN }),
          }
          : null,
    },
    markdown: {
      file: stickyFile,
    },
    csv: {
      // The author column always names who last changed the text, shown or not (#206).
      columns: ["title", "text", "author"],
      row: (block, _links, results = []) => [
        block.title,
        textWithResults(block.text, results),
        authorExportName(block.author),
      ],
    },
  },
});
