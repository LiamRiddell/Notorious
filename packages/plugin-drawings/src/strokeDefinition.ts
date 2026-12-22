/**
 * @module
 * The stroke (#167, ADR-0106): a freehand drawing made with the pen or the highlighter, kept as
 * its raw points (strokePoints.ts) inside its box, so it is drawn again at any size. Its style is
 * the ink's color (`border`), the line's width (`borderWidth`), what drew it (`pen`) and how opaque
 * it draws (`strokeOpacity`, 0.1 to 1, #1899): with none set the pen draws opaque and the
 * highlighter at 35 percent. A handle scales it whole, keeping its proportions, and its points are
 * drawn scaled from their own bounds into the box. It turns about its middle and flips, which
 * mirrors its points in its box, and holds no text. It is written to JSON Canvas as a text node holding an SVG of the line, its points under
 * `notorious` so an import draws it again exactly; to Markdown as that SVG in a "Drawings" file;
 * and to CSV as a row naming its tool, color, width and its SVG path.
 *
 * The definition and its writers are the drawings plugin's model part (#1544, ADR-0390); the
 * stroke's wire shape stays the protocol's, and its ink and its points in its box
 * (`strokeInk.ts`) stay the model's, which the scene's live ink and the eraser read too.
 */
import { MAX_STROKE_OFFSET, PEN_TOOLS, STROKE_POINTS } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  canvasKind,
  canvasNodeStyle,
  defineBlock,
  exportedColor,
  MINIMUM_STROKE_OPACITY,
  PEN_WIDTH,
  strokeInk,
  strokePointsInBox,
  type StrokeShape,
  type StyleDeclarations,
} from "@notorious/model/blocks";

/**
 * The stroke's nouns: a drawing, as the reference whiteboard names what its pen makes.
 */
const STROKE_NOUN = Object.freeze({
  bare: "drawing",
  indefinite: "a drawing",
  plural: "drawings",
});

/**
 * The Markdown file a board's drawings are written into, one SVG each.
 */
export const STROKE_SECTION = "Drawings";

/**
 * The ink a file outside Notorious draws a stroke in when its color follows the theme: the
 * theme's ink token (`foreground`, light), which a test holds this to.
 */
export const EXPORT_INK = "#0a0a0a";

/**
 * The stroke's style: its ink, its width, its tool and its opacity. Its ink follows the theme's
 * foreground (`auto`) until one is chosen. Its opacity has no stored default worth reading: a
 * drawing with none draws as its tool does (`strokeInk`), so the declared 1 is only the field's
 * ceiling.
 */
const STROKE_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  border: {
    type: "color",
    group: "shape",
    palette: "board",
    custom: true,
    none: false,
    auto: true,
    default: "auto",
  },
  borderWidth: {
    type: "number",
    group: "shape",
    minimum: 1,
    maximum: 24,
    step: 1,
    auto: false,
    default: PEN_WIDTH,
  },
  pen: { type: "choice", group: "shape", choices: PEN_TOOLS, default: "pen" },
  strokeOpacity: {
    type: "number",
    group: "shape",
    minimum: MINIMUM_STROKE_OPACITY,
    maximum: 1,
    step: 0.05,
    auto: false,
    default: 1,
  },
});

/**
 * A number for an SVG attribute: two decimal places at most.
 */
function svgNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * The SVG path of a stroke's line through its points, from its top left corner: a move to the
 * first point and a line to each of the rest, or a line on the spot for a single point (a dot).
 */
export function strokePath(block: StrokeShape): string {
  const points = strokePointsInBox(block);
  const [first, ...rest] = points;
  if (first === undefined) return "";
  const start = `M${svgNumber(first.x)} ${svgNumber(first.y)}`;
  if (rest.length === 0) return `${start} L${svgNumber(first.x)} ${svgNumber(first.y)}`;
  return `${start} ${
    rest.map((point) => `L${svgNumber(point.x)} ${svgNumber(point.y)}`).join(" ")
  }`;
}

/**
 * A stroke as a standalone SVG of its box: its line, round at its ends and corners, in its ink.
 */
export function strokeSvg(block: StrokeShape): string {
  const { width, opacity } = strokeInk(block);
  const ink = exportedColor(block.style.border) ?? EXPORT_INK;
  const w = svgNumber(block.w);
  const h = svgNumber(block.h);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ` +
    `viewBox="0 0 ${w} ${h}"><path d="${strokePath(block)}" fill="none" stroke="${ink}" ` +
    `stroke-width="${svgNumber(width)}" stroke-opacity="${svgNumber(opacity)}" ` +
    `stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

/**
 * The points a JSON Canvas node carries under `notorious`, checked as an edit checks them, or
 * undefined for none or a list that is not a stroke's.
 */
function canvasPoints(points: unknown): number[] | undefined {
  const read = check(STROKE_POINTS, points);
  if (!read.ok) return undefined;
  return read.value.every((value) => Math.abs(value) <= MAX_STROKE_OFFSET) ? read.value : undefined;
}

/**
 * The stroke's definition.
 */
export const STROKE = defineBlock({
  kind: "stroke",
  noun: STROKE_NOUN,
  defaultSize: { w: 40, h: 40 },
  minimumSize: { w: 1, h: 1 },
  resize: "keep-ratio",
  layer: "card",
  marquee: "touch",
  fields: { title: "none", body: false, collapsible: false, target: false, points: true },
  style: STROKE_STYLE,
  canContain: false,
  // A pen stroke turns about its middle, as the reference whiteboard turns one (#1818, ADR-0104),
  // and flips (ADR-0218).
  rotatable: true,
  flips: true,
  solve: false,
  // A drawing is the size it was drawn or scaled to; there is no other size to go back to.
  originalSize: () => null,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "none",
    typing: "none",
    activation: "nothing",
    onCreate: "select",
    drawToAdd: "ink",
    dots: "none",
    handles: "all",
    kindRows: Object.freeze(["turn-into-shape", "flip-horizontal", "flip-vertical"]),
  }),
  formats: {
    jsonCanvas: {
      // Other tools draw the SVG; Notorious reads the points back.
      write: (block) => ({
        type: "text",
        text: strokeSvg(block),
        notorious: { kind: "stroke", style: block.style, points: block.points ?? [] },
      }),
      read: (node, place) => {
        if (node.type !== "text" || canvasKind(node, undefined) !== "stroke") return null;
        const points = canvasPoints(node.notorious?.points);
        if (points === undefined) return null;
        return {
          ...place,
          kind: "stroke",
          points,
          ...canvasNodeStyle(node, { style: STROKE_STYLE, noun: STROKE_NOUN }),
        };
      },
    },
    markdown: {
      section: STROKE_SECTION,
      entry: (block) => `${strokeSvg(block)}\n`,
    },
    csv: {
      columns: ["tool", "color", "line_width", "path"],
      row: (block) => {
        const { pen, width } = strokeInk(block);
        return [
          pen,
          exportedColor(block.style.border) ?? EXPORT_INK,
          String(width),
          strokePath(block),
        ];
      },
    },
  },
});
