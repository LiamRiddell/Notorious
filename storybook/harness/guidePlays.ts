/// <reference lib="dom" />
/**
 * @module
 * Alignment guides and snapping from the audit's Snapping and alignment guides table (#21,
 * docs/features/canvas-interactions.md) on the real board, played for the coverage check
 * (#1377): a sticky dragged near another's top line snaps onto it with a guide drawn while the
 * drag lasts; Ctrl held turns that off for the drag; only blocks on screen are lined up with;
 * Snap to grid puts a dragged corner on the grid; "Align objects" off moves blocks with no guide;
 * and a frame's bottom side resized near a note's bottom line snaps onto it.
 */
import { gridSpacing, type Point, type Rect } from "@notorious/canvas";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, type DragOptions } from "./gestures.ts";
import {
  expectBlocksInView,
  handleOnScreen,
  keepClearOfTheEdge,
  KIND_ROW,
} from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * How far from the other stickies' top line the dragged sticky's top is brought, in board units:
 * inside the 6 screen pixel reach at 100%, so it snaps.
 */
const NEAR = 3;

/**
 * What one drag of the spacing board's lower sticky showed and where it left the sticky.
 */
interface Dragged {
  /**
   * The most guides any step of the drag drew.
   */
  readonly guides: number;
  /**
   * The guides' opacity at each step that drew one (#1724).
   */
  readonly alphas: readonly number[];
  /**
   * The sticky once let go.
   */
  readonly box: Rect;
}

/**
 * Drags "sticky-drag" up until its top is NEAR units below the line the other two stickies' tops
 * share (y 0), with `options`, counting the guides the overlay draws on the way.
 */
async function dragTowardsTheTopLine(
  state: HarnessState,
  options: DragOptions = {},
  line = 0,
): Promise<Dragged> {
  const block = expectDefined(state.block("sticky-drag"), "the sticky to drag");
  const from = expectDefined(state.blockOnScreen("sticky-drag"), "the sticky on screen");
  const zoom = state.camera().zoom;
  const by = (line + NEAR - block.y) * zoom;
  let guides = 0;
  const alphas: number[] = [];
  const to: Point = { x: from.x, y: from.y + by };
  await dragOnCanvas(state.canvas, from, to, {
    ...options,
    steps: 12,
    onStep: () => {
      const frame = state.overlay();
      guides = Math.max(guides, frame?.guides.length ?? 0);
      if ((frame?.guides.length ?? 0) > 0) alphas.push(frame?.guideAlpha ?? 1);
    },
  });
  const moved = expectDefined(state.block("sticky-drag"), "the sticky after the drag");
  return { guides, alphas, box: { x: moved.x, y: moved.y, w: moved.w, h: moved.h } };
}

/**
 * Puts the lower sticky back where the board started it, as a change from the board.
 */
async function putBack(state: HarnessState): Promise<void> {
  const back = state.remote([
    { command: "board.block.move", input: { id: "sticky-drag", x: 300, y: 400 } },
  ]);
  expectTrue(back, "the sticky put back");
  await waitUntil(() => state.block("sticky-drag")?.y === 400, "the sticky where it started");
}

/**
 * Dragged up near the line the other two stickies' tops share, the sticky snaps onto it and a
 * guide is drawn across them while the drag lasts; once let go no guide is left.
 */
export async function guidesWhileMoving(): Promise<void> {
  const state = await settledHarness();
  const dragged = await dragTowardsTheTopLine(state);
  expectTrue(dragged.guides > 0, "a guide drawn while the sticky lines up");
  // The guide fades in over duration-fast (#1724): its first frame is not yet whole.
  expectTrue(
    (dragged.alphas[0] ?? 1) < 1,
    `the guide faded in (${dragged.alphas.map((alpha) => alpha.toFixed(2)).join(", ")})`,
  );
  expectEqual(dragged.box.y, 0, "the sticky's top snapped onto the line");
  expectEqual(state.overlay()?.guides.length ?? 0, 0, "no guide once let go");
}

/**
 * The same drag with Ctrl held moves the sticky exactly with the pointer: no guide, no snap.
 */
export async function ctrlTurnsSnappingOff(): Promise<void> {
  const state = await settledHarness();
  const dragged = await dragTowardsTheTopLine(state, { ctrlKey: true });
  expectEqual(dragged.guides, 0, "no guide with Ctrl held");
  expectNear(dragged.box.y, NEAR, 0.5, "the sticky left where the pointer put it");
}

/**
 * Ctrl is the precise move and Alt the copy (ADR-0417 addendum): held together, the drag drops a
 * copy where the pointer put it, with no guide and no snap, and the sticky dragged stays put.
 */
export async function ctrlStaysPreciseWhileAltCopies(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const dragged = await dragTowardsTheTopLine(state, { ctrlKey: true, altKey: true });
  expectEqual(dragged.guides, 0, "no guide with Ctrl held, Alt or not");
  expectEqual(dragged.box.y, 400, "the sticky dragged stays where it was");
  await waitUntil(
    () => state.blocks().some((block) => !before.has(block.id)),
    "the copy Alt drops",
  );
  const copy = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "the copy",
  );
  expectNear(copy.y, NEAR, 0.5, "the copy left where the pointer put it, unsnapped");
}

/**
 * A sticky added far off screen, its top on a line of its own, is no line to snap to: the drag
 * towards it lands where the pointer put it. Brought on screen, the same drag snaps onto it.
 */
export async function onlyBlocksOnScreenAreLinedUpWith(): Promise<void> {
  const state = await settledHarness();
  const line = 337;
  const added = state.remote([{
    command: "board.block.add",
    input: { block: { id: "sticky-far", kind: "sticky", x: 5_000, y: line, w: 200, h: 200 } },
  }]);
  expectTrue(added, "a sticky added far off screen");
  await waitUntil(() => state.block("sticky-far") !== undefined, "the far sticky on the board");
  const unseen = await dragTowardsTheTopLine(state, { steps: 12 }, line);
  expectEqual(unseen.guides, 0, "no guide to a block off screen");
  expectNear(unseen.box.y, line + NEAR, 0.5, "no snap to a block off screen");
  await putBack(state);
  const moved = state.remote([
    { command: "board.block.move", input: { id: "sticky-far", x: 600, y: line } },
  ]);
  expectTrue(moved, "the far sticky brought on screen");
  await waitUntil(() => state.blockOnScreen("sticky-far") !== undefined, "the sticky on screen");
  await animationFrames(2);
  const seen = await dragTowardsTheTopLine(state, {}, line);
  expectTrue(seen.guides > 0, "a guide to the block on screen");
  expectEqual(seen.box.y, line, "the snap onto the block on screen");
}

/**
 * With Snap to grid on, a sticky dragged by an odd distance lands with its top left corner on the
 * grid's finest level; off again, the next drag lands where the pointer put it.
 */
export async function snapToGridPutsTheCornerOnIt(): Promise<void> {
  const state = await settledHarness();
  state.run("app.view.snap_to_grid", { on: true });
  const spacing = gridSpacing(state.camera().zoom);
  const from = expectDefined(state.blockOnScreen("sticky-drag"), "the sticky on screen");
  await dragOnCanvas(state.canvas, from, { x: from.x + 37, y: from.y + 53 });
  const snapped = expectDefined(state.block("sticky-drag"), "the sticky after the drag");
  expectEqual(snapped.x % spacing, 0, `its left on the ${spacing} unit grid (${snapped.x})`);
  expectEqual(snapped.y % spacing, 0, `its top on the ${spacing} unit grid (${snapped.y})`);
  state.run("app.view.snap_to_grid", { on: false });
  await putBack(state);
  const again = expectDefined(state.blockOnScreen("sticky-drag"), "the sticky on screen again");
  await dragOnCanvas(state.canvas, again, { x: again.x + 37, y: again.y + 53 });
  const free = expectDefined(state.block("sticky-drag"), "the sticky off the grid");
  const zoom = state.camera().zoom;
  expectNear(free.x, 300 + 37 / zoom, 1, "off, the sticky's left where the pointer put it");
  expectNear(free.y, 400 + 53 / zoom, 1, "off, the sticky's top where the pointer put it");
}

/**
 * With "Align objects" off the drag that snapped draws no guide and moves the sticky exactly; on
 * again, it snaps once more.
 */
export async function alignObjectsOffDrawsNoGuide(): Promise<void> {
  const state = await settledHarness();
  state.setAlignment(false);
  const off = await dragTowardsTheTopLine(state);
  expectEqual(off.guides, 0, "no guide with Align objects off");
  expectNear(off.box.y, NEAR, 0.5, "no snap with Align objects off");
  state.setAlignment(true);
  await putBack(state);
  const on = await dragTowardsTheTopLine(state);
  expectTrue(on.guides > 0, "a guide once Align objects is on again");
  expectEqual(on.box.y, 0, "the snap once Align objects is on again");
}

/**
 * The frame's bottom side, pulled up by its bottom right corner, to 3 units under the note's bottom
 * line snaps onto it, with a guide, and with Ctrl held it stops where the pointer put it.
 */
export async function guidesWhileResizing(): Promise<void> {
  const state = await settledHarness();
  const frame = expectDefined(state.block("kind-frame"), "the frame");
  // The note's bottom as it is drawn, which is where the guides read it: the kit may draw a note
  // taller than it is stored, to show all it holds.
  const drawn = expectDefined(state.blockBounds("kind-note"), "the note on screen");
  const camera = state.camera();
  const line = Math.round(camera.y + (drawn.y + drawn.h) / camera.zoom);
  for (const ctrlKey of [false, true]) {
    // Each run starts from the same view, with the handle clear of the edge scroll's zone.
    state.setCamera(camera);
    state.select(["kind-frame"]);
    await waitForList(() => state.selection(), ["kind-frame"], "the frame selected");
    await animationFrames(2);
    await keepClearOfTheEdge(state, "se");
    expectBlocksInView(state, KIND_ROW);
    // A frame offers its corner handles alone (`rulesOf`, R1), so its bottom side is pulled by its
    // bottom right corner, moved straight up so the right side stays where it is.
    const bottom = handleOnScreen(state, "se");
    const zoom = state.camera().zoom;
    const up = (frame.y + frame.h - (line + NEAR)) * zoom;
    let guides = 0;
    await dragOnCanvas(state.canvas, bottom, { x: bottom.x, y: bottom.y - up }, {
      ctrlKey,
      steps: 12,
      onStep: () => {
        guides = Math.max(guides, state.overlay()?.guides.length ?? 0);
      },
    });
    const resized = expectDefined(state.block("kind-frame"), "the frame after the resize");
    const end = resized.y + resized.h;
    if (ctrlKey) expectNear(end, line + NEAR, 0.5, "Ctrl: the side where the pointer put it");
    else expectEqual(end, line, "the side snapped onto the note's bottom line");
    expectTrue(ctrlKey ? guides === 0 : guides > 0, `the guides with Ctrl ${ctrlKey}`);
    const back = state.remote([{
      command: "board.block.resize",
      input: { id: "kind-frame", w: frame.w, h: frame.h },
    }]);
    expectTrue(back, "the frame put back");
    await waitUntil(() => state.block("kind-frame")?.h === frame.h, "the frame as it was");
  }
}
