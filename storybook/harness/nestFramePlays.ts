/// <reference lib="dom" />
/**
 * @module
 * Play steps for nesting a frame by dropping it (#144), on the frame contents board: frame
 * "Small" dragged by its name until it lies wholly inside frame "Loose" shows Loose as the target
 * and nests in it on release; Loose dragged then carries Small; and Small dragged half out of
 * Loose leaves for the board.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pointerStep } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { LOOSE_FRAME, SMALL_FRAME } from "./frameContentsFixtures.ts";

/**
 * A board point on the canvas, as the camera shows it now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * Where frame `id`'s name band is grabbed: `inset` units in from its left edge, just above it.
 */
function bandOf(state: HarnessState, id: string, inset = 40): Point {
  const frame = expectDefined(state.block(id), id);
  const zoom = state.camera().zoom;
  const corner = onScreen(state, { x: frame.x, y: frame.y });
  return { x: corner.x + inset * zoom, y: corner.y - 10 };
}

/**
 * Small dropped wholly inside Loose shows Loose as the target and nests in it; Loose dragged
 * then carries Small with it.
 */
export async function frameDroppedInsideNests(): Promise<void> {
  const state = await settledHarness();
  const zoom = state.camera().zoom;
  // From Small's place to 20 units inside Loose's top left corner.
  const dx = (LOOSE_FRAME.x + 20 - SMALL_FRAME.x) * zoom;
  const dy = (LOOSE_FRAME.y + 20 - SMALL_FRAME.y) * zoom;
  const from = bandOf(state, "frame-small");
  const to = { x: from.x + dx, y: from.y + dy };
  pointerStep(state.canvas, "pointerdown", from);
  pointerStep(state.canvas, "pointermove", { x: from.x + 10, y: from.y + 10 });
  pointerStep(state.canvas, "pointermove", to);
  await animationFrames(2);
  const drawn = expectDefined(
    state.overlay() ?? undefined,
    "the overlay mid-drag",
  );
  expectTrue(
    drawn.dropTarget !== null,
    "Loose outlined as the frame Small will nest in",
  );
  pointerStep(state.canvas, "pointerup", to);
  await waitUntil(
    () => state.block("frame-small")?.parent === "frame-loose",
    "Small in Loose",
  );
  // Loose dragged 300 units down, by its band right of Small's, carries Small and its sticky.
  const small = expectDefined(state.block("frame-small"), "Small");
  const band = bandOf(state, "frame-loose", 300);
  await dragOnCanvas(
    state.canvas,
    band,
    { x: band.x, y: band.y + 300 * zoom },
    { ctrlKey: true },
  );
  await waitUntil(
    () => state.block("frame-loose")?.y === LOOSE_FRAME.y + 300,
    "Loose moved",
  );
  await state.settled();
  const moved = expectDefined(state.block("frame-small"), "Small after");
  expectSameList(
    [moved.x, moved.y],
    [small.x, small.y + 300],
    "Small moved with Loose",
  );
  expectEqual(moved.parent, "frame-loose", "Small still in Loose");
}

/**
 * Small nested in Loose and dragged half out of it leaves for the board.
 */
export async function frameDraggedOutLeaves(): Promise<void> {
  const state = await settledHarness();
  state.remote([
    {
      command: "board.block.move",
      input: {
        id: "frame-small",
        x: LOOSE_FRAME.x + 20,
        y: LOOSE_FRAME.y + 20,
      },
    },
    {
      command: "board.block.reparent",
      input: { id: "frame-small", parent: "frame-loose" },
    },
  ]);
  await waitUntil(
    () => state.block("frame-small")?.parent === "frame-loose",
    "Small in Loose",
  );
  const zoom = state.camera().zoom;
  const from = bandOf(state, "frame-small");
  // 300 units left: half of Small now lies past Loose's left edge.
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x - 120 * zoom, y: from.y },
    { ctrlKey: false },
  );
  await waitUntil(
    () => state.block("frame-small")?.parent === null,
    "Small back on the board",
  );
  expectTrue(
    state.block("frame-small")?.x === LOOSE_FRAME.x - 100,
    "Small where it was dropped",
  );
}
