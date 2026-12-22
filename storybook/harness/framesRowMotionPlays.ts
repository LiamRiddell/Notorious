/// <reference lib="dom" />
/**
 * @module
 * The Frames panel's rows as the board changes (§4.7.4, #1711): a frame someone adds fades its row
 * in, a frame someone removes leaves an inert copy of its row fading where it was while the rows
 * below glide up to close the gap; under reduced motion no row animates and no copy is left.
 */
import { FRAME } from "@notorious/model/blocks";
import { expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { PANEL_FRAMES } from "./framesPanelBoard.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * The id of the frame the plays add.
 */
const ADDED = "frame-added";

/**
 * The open panel, or null.
 */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-frames-panel]");
}

/**
 * The row of frame `id`, or null.
 */
function row(id: string): HTMLElement | null {
  return panel()?.querySelector<HTMLElement>(`[data-frame-row="${id}"]`) ?? null;
}

/**
 * Whether one of `element`'s keyframe animations has a frame where `property` holds `wanted`.
 */
function animates(element: Element | null, property: string, wanted: (value: string) => boolean) {
  return (element?.getAnimations() ?? []).some((animation) =>
    animation.effect instanceof KeyframeEffect &&
    animation.effect.getKeyframes().some((frame) => wanted(String(frame[property] ?? "")))
  );
}

/**
 * Every animation the panel's rows and copies run now.
 */
function rowAnimations(): Animation[] {
  // A hover's or a press's transition is the row's own state, not the list's motion.
  return [...(panel()?.querySelectorAll("[data-frame-row], [data-row-leaving]") ?? [])]
    .flatMap((element) => element.getAnimations())
    .filter((animation) => !(animation instanceof CSSTransition));
}

/**
 * Opens the panel with its three frames.
 */
async function openPanel(state: HarnessState): Promise<void> {
  state.run("app.frames.toggle", { visible: true });
  await waitUntil(() => row(PANEL_FRAMES.later) !== null, "the Frames panel with its rows");
  await animationFrames(3);
}

/**
 * Someone else adds a frame to the right of the others.
 */
function addFrame(state: HarnessState): void {
  const added = state.remote([{
    command: "board.block.add",
    input: {
      block: { id: ADDED, kind: FRAME.kind, x: 1400, y: 0, w: 400, h: 300, title: "Added" },
    },
  }], "Sam");
  expectTrue(added, "the frame added");
}

/**
 * Someone else removes the nested frame, Week one.
 */
function removeFrame(state: HarnessState): void {
  const removed = state.remote([{
    command: "board.block.remove",
    input: { id: PANEL_FRAMES.week },
  }], "Sam");
  expectTrue(removed, "the frame removed");
}

/**
 * A frame added fades its row in; a frame removed leaves a fading copy and the rows below glide.
 */
export async function framesRowsMove(): Promise<void> {
  const state = await settledHarness();
  await openPanel(state);
  addFrame(state);
  await waitUntil(
    () => animates(row(ADDED), "opacity", (value) => value === "0"),
    "the added frame's row fading in",
  );
  removeFrame(state);
  await waitUntil(
    () =>
      row(PANEL_FRAMES.week) === null &&
      panel()?.querySelector("[data-row-leaving][aria-hidden='true'][inert]") !== null,
    "an inert copy of the removed row fading where it was",
  );
  expectTrue(
    animates(row(PANEL_FRAMES.later), "transform", (value) => value.includes("translateY")),
    "the row below glides up to close the gap",
  );
  await waitUntil(
    () => panel()?.querySelector("[data-row-leaving]") === null,
    "the copy gone once it faded",
  );
}

/**
 * Under reduced motion the same changes animate no row and leave no copy.
 */
export async function framesRowsStillReduced(): Promise<void> {
  await withReducedMotion(async () => {
    const state = await settledHarness();
    await openPanel(state);
    addFrame(state);
    await waitUntil(() => row(ADDED) !== null, "the added frame's row");
    expectEqual(rowAnimations().length, 0, "no row animates as a frame is added");
    removeFrame(state);
    await waitUntil(() => row(PANEL_FRAMES.week) === null, "the removed frame's row gone");
    expectEqual(rowAnimations().length, 0, "no row animates as a frame is removed");
    expectTrue(panel()?.querySelector("[data-row-leaving]") === null, "no copy left");
  });
}
