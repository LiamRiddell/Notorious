/**
 * @module
 * The shape text board (#1824): the nine basic outlines at their default size, each holding "A
 * longer label here", and under them a row of six default rectangles holding one word each, so a play
 * can read the type size Auto gave every card.
 */
import type { ShapeType } from "@notorious/model/blocks";
import { MAX_SHAPE_TEXT } from "@notorious/plugin-shapes/model";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The nine outlines the alpha offers.
 */
export const NINE_OUTLINES: readonly ShapeType[] = [
  "rectangle",
  "round_rectangle",
  "circle",
  "triangle",
  "rhombus",
  "parallelogram",
  "star",
  "wedge_round_rectangle_callout",
  "right_arrow",
];

/**
 * The one word each of the six shapes of the last row holds, of different lengths.
 */
export const ONE_WORDS: readonly string[] = ["Hi", "Plan", "Circle", "Rhombus", "Decide", "Ship"];

/**
 * The board: the nine outlines in a row of five and a row of four, then the six one word shapes.
 */
export function shapeTextBoard(): HarnessBoard {
  // Rows of 260 units hold the 200 unit shapes with room between them.
  const outlines = NINE_OUTLINES.map((type, index) =>
    note({
      id: `shape-text-${type}`,
      kind: "shape",
      x: (index % 5) * 260,
      y: Math.floor(index / 5) * 260,
      w: 200,
      h: 200,
      text: "A longer label here",
      style: { shape: type },
    })
  );
  const words = ONE_WORDS.map((text, index) =>
    note({
      id: `shape-word-${index}`,
      kind: "shape",
      x: index * 260,
      y: 520,
      w: 200,
      h: 200,
      text,
    })
  );
  return { blocks: [...outlines, ...words], connectors: [], results: [] };
}

/**
 * The text of the long shape: sentences of plain words, one short of the most a shape holds.
 */
export function longShapeText(): string {
  const sentence = "The plan keeps every step small and every owner named. ";
  return sentence.repeat(Math.ceil(MAX_SHAPE_TEXT / sentence.length)).slice(0, MAX_SHAPE_TEXT - 1);
}

/**
 * The board of the long text story (#3454): one default shape holding almost the most text a
 * shape may hold, 5,999 characters.
 */
export function longShapeTextBoard(): HarnessBoard {
  return {
    blocks: [
      note({
        id: "shape-long-text",
        kind: "shape",
        x: 0,
        y: 0,
        w: 320,
        h: 240,
        text: longShapeText(),
      }),
    ],
    connectors: [],
    results: [],
  };
}
