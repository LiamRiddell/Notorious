/**
 * @module
 * Boards for the Frames panel stories (#104): three frames, one nested in another and one hiding
 * its content, with a sticky in each; and a board of `count` empty frames, ten to a row, for the
 * long list.
 */
import { FRAME } from "@notorious/model/blocks";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The frames board's ids, in the panel's order.
 */
export const PANEL_FRAMES = Object.freeze({
  plan: "frame-plan",
  week: "frame-week",
  later: "frame-later",
});

/**
 * Three frames: "Plan" holding "Week one", and "Later" below them hiding its content.
 */
export function framesPanelBoard(): HarnessBoard {
  // The three frames first, then a sticky inside the nested one and one inside the hidden one.
  return {
    blocks: [
      note({
        id: PANEL_FRAMES.plan,
        kind: FRAME.kind,
        x: 0,
        y: 0,
        w: 900,
        h: 560,
        title: "Plan",
      }),
      note({
        id: PANEL_FRAMES.week,
        kind: FRAME.kind,
        x: 60,
        y: 80,
        w: 480,
        h: 360,
        title: "Week one",
        parent: PANEL_FRAMES.plan,
      }),
      note({
        id: PANEL_FRAMES.later,
        kind: FRAME.kind,
        x: 0,
        y: 900,
        w: 700,
        h: 400,
        title: "Later",
        contentHidden: true,
      }),
      note({
        id: "sticky-week",
        kind: "sticky",
        x: 120,
        y: 160,
        title: "",
        text: "Book",
        parent: PANEL_FRAMES.week,
      }),
      note({
        id: "sticky-later",
        kind: "sticky",
        x: 80,
        y: 1000,
        title: "",
        text: "Pack",
        parent: PANEL_FRAMES.later,
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * `count` empty frames named "Frame 1" onwards, ten to a row (500 at most).
 */
export function manyFramesBoard(count: number): HarnessBoard {
  const total = Number.isFinite(count) ? Math.max(0, Math.min(500, Math.floor(count))) : 0;
  return {
    blocks: Array.from({ length: total }, (_unused, index) =>
      note({
        id: `frame-${String(index).padStart(3, "0")}`,
        kind: FRAME.kind,
        x: (index % 10) * 500,
        y: Math.floor(index / 10) * 400,
        w: 420,
        h: 300,
        title: `Frame ${index + 1}`,
      })),
    connectors: [],
    results: [],
  };
}
