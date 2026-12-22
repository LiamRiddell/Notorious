/**
 * @module
 * The note: a card with a heading row and body text that Solve works out line by line. Its
 * eight handles set its size, and its stored height is a minimum: it is drawn taller when its
 * content needs it (ADR-0087). It is written to JSON Canvas as a
 * text node and to Markdown as a file of its own.
 */
import { defineBlock, type Size } from "./definition.ts";
import type { StyleDeclarations } from "./style.ts";
import {
  BLOCK_BORDER_STYLES,
  FONT_FAMILIES,
  TEXT_ALIGNS,
  VERTICAL_ALIGNS,
} from "@notorious/protocol";
import {
  canvasKind,
  canvasNodeStyle,
  canvasStyle,
  cardFile,
  cardFromMarkdown,
  cardMarkdown,
  textWithResults,
} from "./exportParts.ts";
import { OPACITY_SHAPE, OPACITY_TEXT } from "./styleParts.ts";
import { fencedMermaid } from "./mermaidSource.ts";

/**
 * The note's nouns.
 */
const NOTE_NOUN = Object.freeze({ bare: "note", indefinite: "a note", plural: "notes" });

/**
 * The note's style: the fields it takes, their defaults and their toolbar groups (ADR-0056).
 */
const NOTE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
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
  borderStyle: { type: "choice", group: "shape", choices: BLOCK_BORDER_STYLES, default: "solid" },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 0,
    maximum: 24,
    step: 1,
    auto: false,
    default: 1,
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
  fontFamily: { type: "choice", group: "text", choices: FONT_FAMILIES, default: "mono" },
  fontSize: {
    type: "number",
    group: "text",
    minimum: 8,
    maximum: 288,
    step: 1,
    auto: false,
    default: 14,
  },
  textAlign: { type: "choice", group: "text", choices: TEXT_ALIGNS, default: "left" },
  verticalAlign: { type: "choice", group: "text", choices: VERTICAL_ALIGNS, default: "top" },
});

/**
 * The size a note starts at, and goes back to with Scale to original size (#78).
 */
const NOTE_SIZE: Size = Object.freeze({ w: 320, h: 180 });

/**
 * The note's definition.
 */
export const NOTE = defineBlock({
  kind: "note",
  relationshipMarks: ["[[", "]]"],
  noun: NOTE_NOUN,
  defaultSize: NOTE_SIZE,
  minimumSize: { w: 160, h: 40 },
  resize: "grows-with-content",
  layer: "card",
  marquee: "touch",
  fields: { title: "heading", body: true, collapsible: true, target: false, votes: true },
  style: NOTE_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  // A new note's size; its height is a minimum, so the note still grows to fit its content.
  originalSize: () => NOTE_SIZE,
  solve: true,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "text",
    typing: "append",
    activation: "edit",
    onCreate: "edit",
    drawToAdd: "box",
    dots: "hover",
    handles: "corners",
    // Copy as Markdown first, the note's own (#1840), then Fit height to content (#3281), then
    // Collapse or expand.
    kindRows: Object.freeze(["copy-markdown", "fit-height", "collapse"]),
    // Its header above the card, drawn by the canvas's shared header layer (§3.6).
    header: Object.freeze({ icon: "notepad-text" }),
  }),
  formats: {
    jsonCanvas: {
      write: (block, results) => ({
        type: "text",
        text: cardMarkdown(block, results).trimEnd(),
        ...canvasStyle(block),
      }),
      // A text node with no color is a note; a sticky's carries its color. A styled block says
      // its kind itself.
      // A plain node holding one `mermaid` fence and nothing else is a diagram (#1263).
      read: (node, place) =>
        node.type === "text" &&
          canvasKind(
              node,
              node.color === undefined && fencedMermaid(node.text) === undefined
                ? "note"
                : undefined,
            ) === "note"
          ? {
            ...place,
            kind: "note",
            ...cardFromMarkdown(node.text),
            ...canvasNodeStyle(node, { style: NOTE_STYLE, noun: NOTE_NOUN }),
          }
          : null,
    },
    markdown: {
      file: cardFile,
    },
    csv: {
      columns: ["title", "text"],
      row: (block, _links, results = []) => [block.title, textWithResults(block.text, results)],
    },
  },
});
