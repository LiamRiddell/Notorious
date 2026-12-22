/// <reference lib="dom" />
/**
 * @module
 * The long press's precise marquee (#162), on the small board (fixtures.ts): pressed on the
 * frame's empty inside and held, the drag draws a dashed marquee under a crosshair and takes the
 * two stickies it holds, never the notes it only clips; `board.selection.area` with the same
 * rectangle and `precise` selects the same blocks; a quick drag over the same rectangle is the
 * ordinary marquee and takes the clipped notes too.
 */
import { boardToScreen } from "@notorious/canvas";
import { expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pathBetween, sendPointer } from "./gestures.ts";

/**
 * The board rectangle the plays draw: round both stickies, clipping the two notes beside them by
 * ten units. The plays press at its bottom right corner and drag to the top left: a card's header
 * band (its name pill row, 40 units above the card at this zoom, spec 3.3) is a grip, so a press at
 * the top left of this rectangle, 40 units above `note-days`, lands on the note and moves it.
 */
const AREA = Object.freeze({ x: 690, y: 20, w: 330, h: 480 });

/**
 * Long-presses, drags round the stickies, and checks the precise marquee and the command agree.
 */
export async function longPressSelectsPrecisely(): Promise<void> {
  const state = await settledHarness();
  const camera = state.camera();
  const from = boardToScreen(camera, { x: AREA.x + AREA.w, y: AREA.y + AREA.h });
  const to = boardToScreen(camera, { x: AREA.x, y: AREA.y });
  let dashed = false;
  let crosshair = false;
  await dragOnCanvas(state.canvas, from, to, {
    holdMs: 650,
    onStep: () => {
      dashed ||= state.overlay()?.preciseMarquee === true;
      crosshair ||= state.canvas.style.cursor === "crosshair";
    },
  });
  expectTrue(dashed, "the precise marquee drawn dashed");
  expectTrue(crosshair, "the crosshair while it is drawn");
  const stickies = ["sticky-pack", "sticky-ask"];
  await waitForList(
    () => [...state.selection()].sort(),
    [...stickies].sort(),
    "only the stickies",
  );
  // The command with the same rectangle, precise, selects exactly what the gesture did.
  state.run("board.selection.clear", {});
  await waitForList(() => state.selection(), [], "nothing selected");
  state.run("board.selection.area", { ...AREA, mode: "precise" });
  await waitForList(
    () => [...state.selection()].sort(),
    [...stickies].sort(),
    "the same by name",
  );
  // A quick drag over the same rectangle is the ordinary marquee: the clipped notes come too.
  state.run("board.selection.clear", {});
  await dragOnCanvas(state.canvas, from, to);
  const touched = [...state.selection()].sort();
  expectSameList(
    touched,
    ["note-days", "note-plan", "sticky-ask", "sticky-pack"],
    "the ordinary marquee's touch",
  );
  expectTrue(
    state.overlay()?.preciseMarquee !== true,
    "no dashed marquee left",
  );
}

/**
 * The dash patterns the canvas is given while `act` runs, one entry per `setLineDash` call.
 */
async function dashesWhile(act: () => Promise<void>): Promise<number[][]> {
  const prototype = CanvasRenderingContext2D.prototype;
  const original = prototype.setLineDash;
  const seen: number[][] = [];
  prototype.setLineDash = function (this: CanvasRenderingContext2D, segments: Iterable<number>) {
    seen.push([...segments]);
    return original.call(this, [...segments]);
  };
  try {
    await act();
  } finally {
    prototype.setLineDash = original;
  }
  return seen;
}

/**
 * With Precise selection on, a plain press on the board's empty ground and a drag round the two
 * stickies, held before the release: the marquee is stroked dashed (4 on, 4 off), with no long
 * press, and the selection mid-drag is the two stickies the marquee covers at least 90 percent,
 * never the two notes it only clips. The pointer stays down, so the picture shows the marquee
 * mid-drag (#3292, #2965).
 */
export async function preciseSelectionMarqueeHeldMidDrag(): Promise<void> {
  const state = await settledHarness();
  state.setPreciseSelection(true);
  const camera = state.camera();
  const from = boardToScreen(camera, { x: AREA.x + AREA.w, y: AREA.y + AREA.h });
  const to = boardToScreen(camera, { x: AREA.x, y: AREA.y });
  sendPointer(state.canvas, "pointerdown", from);
  const path = pathBetween(from, to, 8);
  for (const point of path.slice(0, -1)) {
    sendPointer(state.canvas, "pointermove", point);
    await animationFrames(1);
  }
  // The last move is drawn while the canvas is watched for the dash it is given.
  const dashes = await dashesWhile(async () => {
    sendPointer(state.canvas, "pointermove", to);
    await animationFrames(3);
  });
  expectTrue(state.overlay()?.preciseMarquee === true, "the overlay says the marquee is precise");
  expectTrue(
    dashes.some((segments) => segments.length === 2 && segments.every((length) => length === 4)),
    `the marquee is stroked dashed, 4 on and 4 off (${JSON.stringify(dashes)})`,
  );
  await waitForList(
    () => [...state.selection()].sort(),
    ["sticky-ask", "sticky-pack"],
    "only the blocks the marquee covers, mid-drag",
  );
  expectTrue(
    !state.selection().includes("note-days") && !state.selection().includes("note-plan"),
    "the notes it only clips are not taken",
  );
  // The pointer is still down: the picture is of the marquee mid-drag.
  expectTrue((state.overlay()?.marquee ?? null) !== null, "the marquee is still being drawn");
}
