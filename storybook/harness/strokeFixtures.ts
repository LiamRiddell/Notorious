/**
 * @module
 * The board the drawing stories open (#167, ADR-0106): a pen line drawn as a wave in the theme's
 * ink, a highlighter swipe in yellow over a sticky, a dot, and a straight blue line; and the empty
 * space beside them where the pen draws.
 */
import { NO_STYLE, placedStroke, type StrokePoint } from "@notorious/model/blocks";
import { STROKE } from "@notorious/plugin-drawings/model";
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard } from "./fixtures/baseBoards.ts";
import { ArgumentError } from "@notorious/validation/errors";

/**
 * A drawing of `points`, drawn on the board, as the pen adds one: its box around the line and its
 * points from the box's corner.
 */
function drawing(
  id: string,
  points: readonly StrokePoint[],
  style: SceneBlock["style"],
): SceneBlock {
  const placed = placedStroke(points, style.borderWidth ?? 4);
  if (placed === null) throw new ArgumentError({ message: `the drawing ${id} has no points` });
  return {
    id,
    kind: STROKE.kind,
    ...placed.box,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style,
    points: placed.points,
  };
}

/**
 * A wave 300 units long, its pressure rising and falling as a pen's does.
 */
function wave(): StrokePoint[] {
  return Array.from({ length: 61 }, (_, step) => ({
    x: step * 5,
    y: 60 + Math.sin(step / 6) * 40,
    pressure: 0.3 + 0.6 * Math.sin((step / 60) * Math.PI),
  }));
}

/**
 * A wave of 24 points across `w` and `h`, its phase turned by `index`, so every drawing of a
 * generated board has a list of its own and a line of its own.
 */
function cellWave(index: number, w: number, h: number): StrokePoint[] {
  return Array.from({ length: 24 }, (_, step) => ({
    x: (step / 23) * (w - 16) + 8,
    y: h / 2 + Math.sin(step / 3 + index) * (h / 2 - 12),
    pressure: 0.3 + 0.6 * Math.sin((step / 23) * Math.PI),
  }));
}

/**
 * The generated board of `count` cells with a drawing in each (#1544): a wave in the cell, every
 * third drawn with the highlighter, for the performance probe: 10,000 drawings panned and zoomed
 * against the same frame rate budget as the largest board.
 */
export function drawingsGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const blocks = board.blocks.map((given, index): SceneBlock => {
    const style: SceneBlock["style"] = index % 3 === 2
      ? { pen: "highlighter", border: "yellow", borderWidth: 16 }
      : { pen: "pen", borderWidth: 4 };
    const placed = drawing(given.id, cellWave(index, given.w, given.h), style);
    return { ...placed, x: given.x + placed.x, y: given.y + placed.y };
  });
  return { ...board, blocks, results: [] };
}

/**
 * The drawings board.
 */
export function strokesBoard(): HarnessBoard {
  return {
    blocks: [
      // The sticky the highlighter swipes across.
      {
        id: "sticky-under",
        kind: "sticky",
        x: 0,
        y: 200,
        w: 220,
        h: 200,
        title: "",
        text: "Highlighted",
        parent: null,
        collapsed: false,
        z: "",
        locked: false,
        lockedBy: null,
        style: NO_STYLE,
      },
      // The wave, the swipe, a dot and a straight line, each as the pen places one.
      drawing("stroke-wave", wave(), { pen: "pen", borderWidth: 6 }),
      drawing(
        "stroke-highlight",
        [{ x: -20, y: 300, pressure: 0.5 }, { x: 240, y: 290, pressure: 0.5 }],
        { pen: "highlighter", border: "yellow", borderWidth: 16 },
      ),
      drawing("stroke-dot", [{ x: 360, y: 60, pressure: 0.5 }], {
        pen: "pen",
        borderWidth: 12,
      }),
      drawing(
        "stroke-line",
        [{ x: 300, y: 260, pressure: 0.5 }, { x: 440, y: 400, pressure: 0.5 }],
        { pen: "pen", border: "blue", borderWidth: 4 },
      ),
      // A pen line faded to half (#1899), and a line turned and flipped.
      drawing(
        "stroke-faded",
        [{ x: 0, y: 460, pressure: 0.5 }, { x: 200, y: 500, pressure: 0.5 }],
        { pen: "pen", border: "red", borderWidth: 12, strokeOpacity: 0.5 },
      ),
      {
        ...drawing(
          "stroke-turned",
          [{ x: 320, y: 460, pressure: 0.5 }, { x: 460, y: 480, pressure: 0.5 }, {
            x: 440,
            y: 540,
            pressure: 0.5,
          }],
          { pen: "pen", border: "green", borderWidth: 8 },
        ),
        rotation: 30,
        flipX: true,
      },
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The palette colors the stroke ink board draws a fat pen line in, one each.
 */
export const STROKE_INK_COLORS: readonly string[] = [
  "blue",
  "red",
  "dark_green",
  "violet",
  "black",
];

/**
 * The board of the stroke ink story (#3026): one straight pen line 60 units wide for each of
 * STROKE_INK_COLORS (`stroke-ink-<color>`), 120 apart, wide enough that a pixel in the middle of
 * each is solid at 34% and its card's fill is plain at 36%.
 */
export function strokeInkBoard(): HarnessBoard {
  const blocks = STROKE_INK_COLORS.map((color, index) => {
    const line = drawing(
      `stroke-ink-${color}`,
      [{ x: 0, y: 0, pressure: 0.5 }, { x: 240, y: 0, pressure: 0.5 }],
      { pen: "pen", border: color, borderWidth: 60 },
    );
    return { ...line, x: line.x, y: line.y + index * 120 };
  });
  return { blocks, connectors: [], results: [] };
}
