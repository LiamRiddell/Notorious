/**
 * @module
 * The Mermaid diagram block kind (#1263, ADR-0334): a block whose text is the Mermaid source of a
 * flowchart, a sequence, state, class or entity relationship diagram, a Gantt chart, a mind map or
 * any other diagram Mermaid draws, so an agent or a person puts a diagram on the board by writing
 * its text. The board stores only the source, as plain text any writer edits; the page draws it
 * through the diagram interface (`@notorious/diagrams`), whose one adapter loads Mermaid the first
 * time a diagram is shown and draws it with no script and no outside address.
 *
 * Every export writes the source, so nothing is lost and nothing is locked in: Markdown as a
 * fenced `mermaid` code block, which GitHub, Obsidian and most Markdown tools draw; JSON Canvas as
 * a text node holding the same fence, which Obsidian draws; CSV as a row with the diagram's type
 * and its source. The page writes the drawing itself as SVG or PNG, and the source alone as a
 * `.mmd` file.
 *
 * The diagrams plugin's model part (ADR-0368, ADR-0391): what a Mermaid source is (its keyword and
 * type, its fence, its file extension and the starter source) stays the model's (`mermaidSource.ts`
 * there), since the core's import, a note's reader and the core's export read it; the kind's
 * definition, its size, its style and its writers are here.
 *
 * ```mermaid
 * flowchart LR
 *   TEXT["text: Mermaid source"] --> PAGE["Page: diagram interface,<br/>drawn on first need"]
 *   PAGE --> CARD["Card and canvas: the drawing"]
 *   PAGE --> IMAGE["SVG and PNG"]
 *   TEXT --> FILES["Markdown, JSON Canvas, CSV, .mmd"]
 * ```
 */
import {
  type Block,
  canvasKind,
  canvasNodeStyle,
  defineBlock,
  fencedMermaid,
  mermaidMarkdown,
  mermaidType,
  type Size,
  type StyleDeclarations,
} from "@notorious/model/blocks";

/**
 * The Mermaid diagram's nouns. Mermaid is a name, so it keeps its capital.
 */
export const MERMAID_NOUN = Object.freeze({
  bare: "Mermaid diagram",
  indefinite: "a Mermaid diagram",
  plural: "Mermaid diagrams",
});

/**
 * The most characters a diagram's source holds: Mermaid's own limit (`maxTextSize`), past which it
 * draws nothing, so a longer source is refused when it is written rather than left undrawable.
 */
export const MAX_MERMAID_SOURCE = 50_000;

/**
 * The size a new diagram is placed at: room for a flowchart of a few steps.
 */
export const MERMAID_SIZE: Size = Object.freeze({ w: 480, h: 320 });

/**
 * The room round a diagram's drawing inside its card, in board units, the same on the canvas, on
 * the card and in a picture.
 */
export const MERMAID_INSET = 16;

/**
 * How many pills the skeleton of a diagram being drawn shows, close up and on the canvas alike: a
 * sign of what is coming, since the drawing's own shape is not known until it is made.
 */
export const SKELETON_NODES = 6;

/**
 * The Markdown file a board's diagrams are written into, each as a fenced code block.
 */
export const MERMAID_SECTION = "Diagrams";

/**
 * The Mermaid diagram's style: it takes none. Its colors are its source's, chosen by Mermaid's
 * theme for the board's light or dark look, or by the source's own front matter.
 */
const MERMAID_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({});

/**
 * A diagram's Markdown entry: its source as a fenced code block.
 */
function markdownEntry(block: Pick<Block, "text">): string {
  return `${mermaidMarkdown(block.text)}\n`;
}

/**
 * The Mermaid diagram's definition.
 */
export const MERMAID = defineBlock({
  kind: "mermaid",
  noun: MERMAID_NOUN,
  defaultSize: MERMAID_SIZE,
  minimumSize: { w: 40, h: 40 },
  resize: "free",
  layer: "card",
  marquee: "touch",
  fields: {
    title: "none",
    body: true,
    // It folds to its summary strip, as the reference whiteboard's diagram does (#1905, diagram.md
    // section 6).
    collapsible: true,
    target: false,
    maxText: MAX_MERMAID_SOURCE,
    diagram: true,
  },
  style: MERMAID_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  originalSize: () => null,
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "none",
    typing: "none",
    activation: "source",
    onCreate: "edit",
    drawToAdd: "none",
    dots: "hover",
    handles: "all",
    kindRows: Object.freeze(["edit", "collapse"]),
    // Its header above the card, drawn by the canvas's shared header layer (§3.6).
    // Its icon is blue, the one tone a header carries (M0.1).
    header: Object.freeze({ icon: "workflow", tone: "blue" }),
  }),
  formats: {
    jsonCanvas: {
      // Obsidian draws the fence in a text node; Notorious reads its kind back.
      write: (block) => ({
        type: "text",
        text: mermaidMarkdown(block.text),
        notorious: { kind: "mermaid", style: {} },
      }),
      // A node that says it is a diagram, or a plain one holding one `mermaid` fence and nothing
      // else (as Obsidian keeps one), reads back as a diagram of its source.
      read: (node, place) => {
        if (node.type !== "text") return null;
        const fenced = fencedMermaid(node.text);
        const plain = node.color === undefined && fenced !== undefined ? "mermaid" : undefined;
        if (canvasKind(node, plain) !== "mermaid") return null;
        return {
          ...place,
          kind: "mermaid",
          text: fenced ?? node.text,
          ...canvasNodeStyle(node, { style: MERMAID_STYLE, noun: MERMAID_NOUN }),
        };
      },
    },
    markdown: { section: MERMAID_SECTION, entry: markdownEntry },
    csv: {
      columns: ["diagram", "source"],
      row: (block) => [mermaidType(block.text), block.text],
    },
  },
});
