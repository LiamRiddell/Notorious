/**
 * @module
 * The board for the picture text story (#1419): the everyday run's default sticky reading "Call
 * the plumber today" (240 by 240) and rectangle reading "Budget" (220 by 140), and a pink sticky
 * reading "Ship" (200 by 160), side by side, so a picture of them is compared line by line with
 * their cards.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The blocks the picture is compared on, by id, left to right.
 */
export const PICTURE_TEXT_IDS: readonly string[] = Object.freeze([
  "sticky-plumber",
  "shape-budget",
  "sticky-ship",
]);

/**
 * A block with no style beyond `style`, at `x`, `y`, `w` by `h`, holding `text`.
 */
function block(
  fields: Pick<SceneBlock, "id" | "kind" | "x" | "y" | "w" | "h" | "text"> & {
    readonly style?: SceneBlock["style"];
  },
): SceneBlock {
  return {
    title: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The picture text board: the default sticky, the rectangle and the pink sticky, 60 apart.
 */
export function pictureTextBoard(): HarnessBoard {
  // The issue's two blocks at their sizes, then a sticky with a color of its own, whose text
  // keeps its color's ink.
  return {
    blocks: [
      block({
        id: "sticky-plumber",
        kind: "sticky",
        x: 0,
        y: 0,
        w: 240,
        h: 240,
        text: "Call the plumber today",
      }),
      block({ id: "shape-budget", kind: "shape", x: 300, y: 50, w: 220, h: 140, text: "Budget" }),
      block({
        id: "sticky-ship",
        kind: "sticky",
        x: 580,
        y: 40,
        w: 200,
        h: 160,
        text: "Ship",
        style: Object.freeze({ fill: "pink" }),
      }),
    ],
    connectors: [],
    results: [],
  };
}
