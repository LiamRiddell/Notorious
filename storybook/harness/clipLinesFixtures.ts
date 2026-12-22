/**
 * @module
 * The board for lines through clipping frames (#1102, ADR-0287): frame "Above" and frame "Below"
 * both clip. "Above" holds sticky "In" and sticky "Over", which hangs half out of its right edge;
 * "Below" holds sticky "In two"; sticky "Out" sits on the board beside them. Line "In to Out" is
 * cut at the edge of "Above", line "Over to Out" starts outside it and shows nothing, and line
 * "In to In two" shows a stretch in each frame and none between them.
 */
import { blockDefinition, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * Where frame "Above" sits.
 */
export const ABOVE_FRAME = Object.freeze({ x: 0, y: 0, w: 400, h: 300 });

/**
 * Where frame "Below" sits, under "Above".
 */
export const BELOW_FRAME = Object.freeze({ x: 0, y: 400, w: 400, h: 300 });

/**
 * A block with its defaults filled in.
 */
function block(
  id: string,
  kind: string,
  place: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
  title: string,
  parent: string | null,
): SceneBlock {
  // A block's name is its title when its kind is named, and its text otherwise.
  const named = blockDefinition(kind)?.fields.title === "name";
  return {
    id,
    kind,
    ...place,
    title: named ? title : "",
    text: named ? "" : title,
    parent,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The clip lines board.
 */
export function clipLinesBoard(): HarnessBoard {
  const frame = (
    id: string,
    place: { readonly x: number; readonly y: number; readonly w: number; readonly h: number },
    title: string,
  ): SceneBlock => ({
    ...block(id, "frame", place, title, null),
    clip: true,
  });
  // Two clipping frames and the stickies in them, then the three lines that cross their edges.
  return {
    blocks: [
      frame("frame-above", ABOVE_FRAME, "Above"),
      block("sticky-in", "sticky", { x: 40, y: 80, w: 140, h: 120 }, "In", "frame-above"),
      block("sticky-over", "sticky", { x: 320, y: 190, w: 160, h: 100 }, "Over", "frame-above"),
      frame("frame-below", BELOW_FRAME, "Below"),
      block("sticky-in-two", "sticky", { x: 40, y: 480, w: 140, h: 120 }, "In two", "frame-below"),
      block("sticky-out", "sticky", { x: 700, y: 80, w: 140, h: 120 }, "Out", null),
    ],
    connectors: [
      { id: "line-in-out", from: "sticky-in", to: "sticky-out", label: "" },
      { id: "line-over-out", from: "sticky-over", to: "sticky-out", label: "" },
      { id: "line-in-in-two", from: "sticky-in", to: "sticky-in-two", label: "" },
    ],
    results: [],
  };
}
