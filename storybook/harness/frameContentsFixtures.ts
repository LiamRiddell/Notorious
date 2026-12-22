/**
 * @module
 * The board for what frames hold (#142, #128): frame "Sprint" holds three stickies, two joined by a
 * connector and the third joined to a note outside; frame "Review" holds a sticky and a sticky
 * locked in place by Ana; frame "Clipped" clips its contents and holds a sticky hanging over its
 * right edge, and frame "Loose" holds one hanging over the same way without clipping it (#134);
 * frame "Small" sits alone below them, small enough to nest in "Loose" (#144).
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * A block with its defaults filled in.
 */
function block(
  id: string,
  kind: string,
  place: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  },
  words: { readonly title?: string; readonly text?: string },
  parent: string | null,
): SceneBlock {
  return {
    id,
    kind,
    ...place,
    title: words.title ?? "",
    text: words.text ?? "",
    parent,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Where frame "Clipped" sits: 400 by 300, its sticky reaching 80 units past its right edge, as
 * frame "Loose"'s does past its own.
 */
export const CLIPPED_FRAME = Object.freeze({ x: 700, y: 420, w: 400, h: 300 });

/**
 * Where frame "Loose" sits, beside "Clipped".
 */
export const LOOSE_FRAME = Object.freeze({ x: 1250, y: 420, w: 400, h: 300 });

/**
 * Where frame "Small" sits, alone below the others: 200 by 150, so it fits in "Loose" left of
 * Loose's sticky.
 */
export const SMALL_FRAME = Object.freeze({ x: 1000, y: 800, w: 200, h: 150 });

/**
 * The three stickies inside "Sprint".
 */
export const SPRINT_STICKIES = Object.freeze([
  "sticky-plan",
  "sticky-make",
  "sticky-ship",
]);

/**
 * A 220 by 200 sticky with `text` at `x`, `y`, held by the frame `parent`.
 */
function sticky(
  id: string,
  x: number,
  y: number,
  text: string,
  parent: string,
): ReturnType<typeof block> {
  return block(id, "sticky", { x, y, w: 220, h: 200 }, { text }, parent);
}

/**
 * The blocks of the delete frame board: two frames, a note outside them, and a sticky locked
 * in place inside the second frame, then the clipped, loose and small frames.
 */
function frameContentsBlocks(): HarnessBoard["blocks"] {
  return [
    // Sprint and its three stickies come first, then the note outside any frame.
    block("frame-sprint", "frame", { x: 0, y: 0, w: 820, h: 300 }, {
      title: "Sprint",
    }, null),
    sticky("sticky-plan", 40, 60, "Plan", "frame-sprint"),
    sticky("sticky-make", 300, 60, "Make", "frame-sprint"),
    sticky("sticky-ship", 560, 60, "Ship", "frame-sprint"),
    block(
      "note-outside",
      "note",
      { x: 1000, y: 60, w: 300, h: 200 },
      { title: "Release notes", text: "Version 0.8" },
      null,
    ),
    block("frame-review", "frame", { x: 0, y: 420, w: 560, h: 300 }, {
      title: "Review",
    }, null),
    sticky("sticky-review", 40, 480, "Demo", "frame-review"),
    {
      ...sticky("sticky-kept", 300, 480, "Locked", "frame-review"),
      locked: true,
      lockedBy: { kind: "person", name: "Ana" },
    },
    {
      ...block(
        "frame-clipped",
        "frame",
        CLIPPED_FRAME,
        { title: "Clipped" },
        null,
      ),
      clip: true,
    },
    sticky("sticky-over", 960, 480, "Over", "frame-clipped"),
    block("frame-loose", "frame", LOOSE_FRAME, { title: "Loose" }, null),
    sticky("sticky-loose", 1510, 480, "Loose", "frame-loose"),
    block("frame-small", "frame", SMALL_FRAME, { title: "Small" }, null),
  ];
}

/**
 * The delete frame board.
 */
export function frameContentsBoard(): HarnessBoard {
  return {
    blocks: frameContentsBlocks(),
    connectors: [
      {
        id: "line-plan-make",
        from: "sticky-plan",
        to: "sticky-make",
        label: "",
      },
      {
        id: "line-ship-notes",
        from: "sticky-ship",
        to: "note-outside",
        label: "",
      },
    ],
    results: [],
  };
}
