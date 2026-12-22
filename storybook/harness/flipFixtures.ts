/**
 * @module
 * The board the flip stories open (#163, ADR-0218): a block arrow at x 0 and a triangle at x 200,
 * each 100 wide, joined from the arrow's right side to the triangle's left side, so a horizontal
 * flip swaps them and moves the line's ends to the other sides; and a sticky alone below them,
 * which only ever types the letter.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The block arrow, where it starts.
 */
export const FLIP_ARROW = Object.freeze({
  id: "shape-arrow",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
});

/**
 * The triangle, where it starts.
 */
export const FLIP_TRIANGLE = Object.freeze({
  id: "shape-triangle",
  x: 200,
  y: 0,
  w: 100,
  h: 100,
});

/**
 * The sticky alone below them.
 */
export const FLIP_STICKY = Object.freeze({
  id: "sticky-alone",
  x: 0,
  y: 300,
  w: 220,
  h: 200,
});

/**
 * A block with its defaults filled in.
 */
function block(
  fields: Partial<SceneBlock> & Pick<SceneBlock, "id" | "x" | "y" | "kind">,
): SceneBlock {
  return {
    w: 100,
    h: 100,
    title: "",
    text: "",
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
 * The flip board: the arrow, the triangle, the line between them, and the sticky.
 */
export function flipBoard(): HarnessBoard {
  return {
    blocks: [
      // The two shapes the flips act on, then a lone sticky that stays out of the connector.
      block({
        ...FLIP_ARROW,
        kind: "shape",
        style: { shape: "right_arrow", fill: "light_blue" },
      }),
      block({
        ...FLIP_TRIANGLE,
        kind: "shape",
        style: { shape: "triangle", fill: "light_green" },
      }),
      block({ ...FLIP_STICKY, kind: "sticky", text: "Alone" }),
    ],
    connectors: [{
      id: "line-pair",
      from: FLIP_ARROW.id,
      to: FLIP_TRIANGLE.id,
      fromAnchor: "right",
      toAnchor: "left",
      label: "",
    }],
    results: [],
  };
}
