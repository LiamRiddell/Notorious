/// <reference lib="dom" />
/**
 * @module
 * Play steps for frames clipping their contents (#134), on the frame contents board: frame
 * "Clipped" cuts its sticky off at its right edge, so a click or a marquee on the part cut off
 * takes nothing while a click on the part inside takes the sticky, drawn with its whole outline;
 * frame "Loose" lets its sticky hang over, and Clip content in its toolbar cuts it off too, then
 * lets it hang over again.
 */
import { boardToScreen, type Point } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, dragOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import {
  pressOnBarOrInMore,
  toolbarAtRest,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * A board point on the canvas, as the camera shows it now.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * The `clip-path` of block `id`'s kit card, or an empty text when it has none.
 */
function cardClipPath(id: string): string {
  const card = document.querySelector<HTMLElement>(
    `[data-block="${CSS.escape(id)}"]`,
  );
  return card?.style.clipPath ?? "";
}

/**
 * A click on the part of the sticky "Clipped" cuts off takes nothing; a marquee over only that
 * part takes nothing; a click on the part inside takes it, outlined whole.
 */
export async function clippedPartTakesNothing(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => cardClipPath("sticky-over").startsWith("inset("),
    "Over's card cut off",
  );
  expectEqual(cardClipPath("sticky-loose"), "", "Loose's card whole");
  // Over spans 960 to 1180 and the frame ends at 1100: a click at 1140 lands on the part cut off.
  await clickOnCanvas(state.canvas, onScreen(state, { x: 1140, y: 580 }));
  expectSameList(state.selection(), [], "nothing selected by the part cut off");
  await dragOnCanvas(
    state.canvas,
    onScreen(state, { x: 1120, y: 460 }),
    onScreen(state, { x: 1200, y: 700 }),
  );
  expectSameList(
    state.selection(),
    [],
    "nothing taken by a marquee over the part cut off",
  );
  // The part inside takes it, and its outline is its whole rectangle, so it can be dragged back.
  await clickOnCanvas(state.canvas, onScreen(state, { x: 1000, y: 580 }));
  await waitUntil(
    () => state.selection().includes("sticky-over"),
    "Over selected",
  );
  const bounds = expectDefined(
    state.blockBounds("sticky-over"),
    "Over's outline",
  );
  const zoom = state.camera().zoom;
  expectEqual(Math.round(bounds.w / zoom), 220, "the whole width outlined");
  // The sticky in the frame that does not clip is taken by the part hanging over.
  await clickOnCanvas(state.canvas, onScreen(state, { x: 1690, y: 580 }));
  await waitUntil(
    () => state.selection().includes("sticky-loose"),
    "Loose taken past the edge",
  );
}

/**
 * Clip content on "Loose" cuts its sticky off at the edge in one change, so the part hanging
 * over takes nothing; pressed again, it hangs over and is taken there again.
 */
export async function clipContentToggle(): Promise<void> {
  const state = await settledHarness();
  state.select(["frame-loose"]);
  await waitUntil(toolbarShown, "Loose's toolbar");
  await toolbarAtRest();
  // The bar folds Clip content into More when it is full (K4); on the bar it shows its state.
  const onBar = () => document.querySelector('[data-control="frame.clip.clip"]');
  const pressed = (wanted: string) =>
    onBar() === null || onBar()?.getAttribute("aria-pressed") === wanted;
  const clip = () => pressOnBarOrInMore("frame.clip.clip", "Clip content");
  expectTrue(pressed("false"), "not clipping at first");
  // Turning clipping on cuts the sticky off at the frame's edge.
  await clip();
  await waitUntil(
    () => state.block("frame-loose")?.clip === true,
    "Loose clips",
  );
  await waitUntil(
    () => cardClipPath("sticky-loose").startsWith("inset("),
    "its sticky cut off",
  );
  await waitUntil(() => pressed("true"), "pressed");
  await clickOnCanvas(state.canvas, onScreen(state, { x: 1690, y: 580 }));
  expectSameList(state.selection(), [], "the part cut off takes nothing");
  // Turning clipping off again lets the sticky hang over and be taken there.
  state.select(["frame-loose"]);
  await waitUntil(toolbarShown, "Loose's toolbar again");
  await toolbarAtRest();
  await clip();
  await waitUntil(
    () => state.block("frame-loose")?.clip === false,
    "Loose stops clipping",
  );
  await waitUntil(
    () => cardClipPath("sticky-loose") === "",
    "its sticky whole again",
  );
  await clickOnCanvas(state.canvas, onScreen(state, { x: 1690, y: 580 }));
  await waitUntil(
    () => state.selection().includes("sticky-loose"),
    "taken past the edge",
  );
  expectTrue(state.block("sticky-loose")?.x === 1510, "the sticky never moved");
}

/**
 * With Clip contents, Fit to contents and Select contents held back (ADR-0421): the toolbar of the
 * frame "Loose" is drawn with controls, and none of them is one of the three. The open case of the
 * same controls is `clipContentToggle`, which presses Clip content on the same frame.
 */
export async function frameRowsHeld(): Promise<void> {
  const state = await settledHarness();
  state.select(["frame-loose"]);
  await waitUntil(toolbarShown, "Loose's toolbar");
  await toolbarAtRest();
  // The bar may fold a control into More, so the check reads every control the bar drew.
  const controls = toolbarControls();
  expectTrue(controls.length > 0, "the frame's toolbar offers controls");
  for (const held of ["frame.clip.", "frame.fit.", "frame.select."]) {
    expectTrue(
      controls.every((control) => !control.startsWith(held)),
      `no ${held} control among ${controls.length} controls`,
    );
  }
  expectEqual(state.block("frame-loose")?.clip, undefined, "Loose does not clip");
  // The frame an open build clipped still clips: its sticky is cut off as stored.
  await waitUntil(() => cardClipPath("sticky-over").startsWith("inset("), "Over still cut off");
  expectEqual(state.block("frame-clipped")?.clip, true, "Clipped keeps its clip");
}
