/**
 * @module
 * Boards of stamps for the stories (#1310, ADR-0330): the generated board with every block a stamp,
 * each the next of the eighteen stamps, dropped in a corner of its cell as a vote is dropped on a
 * card, for the performance probe: 10,000 stamps panned and zoomed against the same frame rate
 * budget as the largest board.
 */
import { STAMPS } from "@notorious/model/blocks";
import { STAMP } from "@notorious/plugin-stamps/model";
import type { SceneBlock } from "@notorious/canvas";
import { generatedBoard, type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The generated board of `count` cells with a stamp in each, through every stamp in turn.
 */
export function stampsGeneratedBoard(count: unknown): HarnessBoard {
  const board = generatedBoard(count);
  const size = STAMP.defaultSize;
  const blocks = board.blocks.map((given, index): SceneBlock => ({
    ...given,
    kind: STAMP.kind,
    x: given.x + given.w - size.w,
    y: given.y,
    w: size.w,
    h: size.h,
    title: "",
    text: "",
    style: { stamp: STAMPS[index % STAMPS.length] ?? "thumbs_up" },
  }));
  return { ...board, blocks, results: [] };
}

/**
 * A small board voted on with stamps: two stickies, the first with two thumbs up and a heart on
 * it, the second with a +1, and every one of the eighteen stamps in a row under them, each placed
 * by Ana, so every face is drawn in both themes.
 */
export function stampsBoard(): HarnessBoard {
  // Every stamp is placed by Ana; a stamp and a sticky are each made by their own helper.
  const placed = { kind: "person" as const, name: "Ana", at: 1_760_000_000_000 };
  const stamp = (id: string, x: number, y: number, name: string): SceneBlock => ({
    ...note({ id, x, y }),
    kind: STAMP.kind,
    w: STAMP.defaultSize.w,
    h: STAMP.defaultSize.h,
    title: "",
    text: "",
    style: { stamp: STAMPS.find((each) => each === name) ?? "thumbs_up" },
    created: placed,
  });
  const sticky = (id: string, x: number, text: string): SceneBlock => ({
    ...note({ id, x, y: 0 }),
    kind: "sticky",
    w: 200,
    h: 200,
    title: "",
    text,
  });
  // The two stickies, the vote on them, and every stamp in a row under them.
  return {
    blocks: [
      sticky("sticky-plan", 0, "Ship the beta"),
      sticky("sticky-wait", 260, "Wait a week"),
      stamp("stamp-a", 140, 10, "thumbs_up"),
      stamp("stamp-b", 140, 66, "thumbs_up"),
      stamp("stamp-c", 84, 10, "heart"),
      stamp("stamp-d", 400, 10, "plus_one"),
      ...STAMPS.map((name, index) => stamp(`stamp-row-${index}`, index * 60, 260, name)),
    ],
    connectors: [],
    results: [],
  };
}
