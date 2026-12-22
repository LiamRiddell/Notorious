/**
 * @module
 * The text block (#171, ADR-0079): free text for headings and labels anywhere on the board, with
 * no card around it. Its width is set by its text as it is typed (`widthMode` `auto`), or by a
 * side handle, the text wrapping at it (`fixed`); its height always follows its text. A corner
 * handle scales it whole, its type size with it. It is written to JSON Canvas as a text node that
 * says it is a text block, to Markdown as a paragraph in a "Text" file in board order, and to CSV
 * as a row holding its text.
 */
import { defineBlock } from "./definition.ts";
import type { StyleDeclarations } from "./style.ts";
import {
  FONT_FAMILIES,
  INLINE_MARKS,
  STYLE_LIMITS,
  TEXT_ALIGNS,
  WIDTH_MODES,
} from "@notorious/protocol";
import type { RichTextRule } from "./textMarks.ts";
import {
  canvasKind,
  canvasNodeStyle,
  canvasRichText,
  markdownText,
  rotationText,
  turnedWords,
  withCanvasRichText,
} from "./exportParts.ts";
import { OPACITY_SHAPE, OPACITY_TEXT } from "./styleParts.ts";
import type { Block } from "./block.ts";

/**
 * The text block's nouns.
 */
const TEXT_NOUN = Object.freeze({
  bare: "text block",
  indefinite: "a text block",
  plural: "text blocks",
});

/**
 * What a text block's text takes of rich text (ADR-0121): every mark, and lists, as the reference
 * whiteboard's text does.
 */
export const TEXT_RICH: RichTextRule = Object.freeze({
  marks: INLINE_MARKS,
  lists: true,
});

/**
 * The Markdown file a board's text blocks are written into, one paragraph each.
 */
export const TEXT_SECTION = "Text";

/**
 * The room round a text block's text, in board units: 8 across and 4 down, as the kit's
 * TextBlock pads it. Its lines start this far inside its box.
 */
export const TEXT_INSET = Object.freeze({ x: 8, y: 4 });

/**
 * A text block's line height as a share of its type size, on the page and on the canvas alike.
 */
export const TEXT_LEADING = 1.4;

/**
 * A new text block's type size, in board units.
 */
export const TEXT_FONT_SIZE = 24;

/**
 * The smallest type size a text block takes, which a corner drag stops at.
 */
export const MIN_TEXT_FONT_SIZE = STYLE_LIMITS.fontSize.min;

/**
 * The largest type size a text block takes, which a corner drag stops at.
 */
export const MAX_TEXT_FONT_SIZE = STYLE_LIMITS.fontSize.max;

/**
 * The text block's style: its text's color, typeface, size and alignment, how its width is set,
 * and its background (#1794, as the reference whiteboard's text bar offers). Its color follows the
 * theme's foreground (`auto`) until one is chosen. The background is `none` by default, so a text
 * block stored before it existed reads as it did and nothing is migrated.
 */
const TEXT_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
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
    minimum: MIN_TEXT_FONT_SIZE,
    maximum: MAX_TEXT_FONT_SIZE,
    step: 1,
    auto: false,
    default: TEXT_FONT_SIZE,
  },
  textAlign: { type: "choice", group: "text", choices: TEXT_ALIGNS, default: "left" },
  widthMode: { type: "choice", group: "block", choices: WIDTH_MODES, default: "auto" },
  fill: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: true,
    auto: false,
    default: "none",
  },
  fillOpacity: OPACITY_SHAPE,
});

/**
 * A type size scaled by `factor`, as a corner drag scales it: rounded to a tenth, and held from
 * 1 to 1,000. Undefined for a size or a factor that is not a number above zero, which scales
 * nothing.
 */
export function scaledFontSize(size: number, factor: number): number | undefined {
  if (!Number.isFinite(size) || size <= 0 || !Number.isFinite(factor) || factor <= 0) {
    return undefined;
  }
  const scaled = Math.round(size * factor * 10) / 10;
  return Math.min(MAX_TEXT_FONT_SIZE, Math.max(MIN_TEXT_FONT_SIZE, scaled));
}

/**
 * The text block's paragraph in Markdown: its text with blank lines inside it kept as line
 * breaks, so the paragraph stays one entry of the section.
 */
function paragraph(block: Block): string {
  const lines = markdownText(block.text, block).split(/\r?\n/).map((line) => line.trimEnd());
  // A turned block says so in a comment, which a reader of the rendered file does not see.
  const turned = turnedWords(block);
  return `${lines.join("  \n")}${turned === "" ? "" : ` <!-- ${turned} -->`}\n`;
}

/**
 * The text block's definition.
 */
export const TEXT = defineBlock({
  kind: "textBlock",
  noun: TEXT_NOUN,
  defaultSize: { w: 180, h: 42 },
  minimumSize: { w: 4, h: 4 },
  resize: "width-or-scale",
  layer: "card",
  marquee: "touch",
  fields: { title: "none", body: true, collapsible: false, target: false, richText: TEXT_RICH },
  style: TEXT_STYLE,
  canContain: false,
  rotatable: true,
  flips: false,
  originalSize: () => null,
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "text",
    typing: "replace",
    activation: "edit",
    onCreate: "edit",
    drawToAdd: "width",
    dots: "hover",
    handles: "all",
    kindRows: Object.freeze([]),
  }),
  formats: {
    jsonCanvas: {
      // Always says its kind, since a plain text node reads back as a note.
      write: (block) => ({
        type: "text",
        text: markdownText(block.text, block),
        ...canvasRichText(block, { notorious: { kind: "textBlock", style: block.style } }),
      }),
      read: (node, place) =>
        node.type === "text" && canvasKind(node, undefined) === "textBlock"
          ? {
            ...place,
            kind: "textBlock",
            ...withCanvasRichText({ text: node.text }, node, TEXT_RICH),
            ...canvasNodeStyle(node, { style: TEXT_STYLE, noun: TEXT_NOUN }),
          }
          : null,
    },
    markdown: {
      section: TEXT_SECTION,
      entry: paragraph,
    },
    csv: { columns: ["text", "rotation"], row: (block) => [block.text, rotationText(block)] },
  },
});
