/// <reference lib="dom" />
/**
 * @module
 * Plays of a frame's contents fading when it hides them (#2478, ADR-0514): a block drawn as a
 * ghost during the fade is never in the spatial index, so a press where it was finds no block of
 * it, and an undo during the fade leaves one clean state, the contents drawn whole again.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { pressOnBarOrInMore, toolbarAtRest, toolbarShown } from "./toolbarPlays.ts";

/**
 * The stickies Sprint holds on the two frames board.
 */
const STICKIES = ["sticky-one", "sticky-two"] as const;

/**
 * Whether two drawn colors are the same to the eye (each channel within two of 255).
 */
function sameColor(
  one: readonly number[],
  other: readonly number[],
): boolean {
  return one.every((channel, at) => Math.abs(channel - (other[at] ?? -999)) <= 2);
}

/**
 * Whether the sticky `id` is still drawn. A card the board draws as a kit card is an element with
 * its own opacity, which a ghost keeps mounted while it fades and which is gone once the block is
 * hidden; otherwise the canvas shows something at its middle that is not the frame's cover, read
 * at the frame's far corner where no sticky sits.
 */
function stickyIsDrawn(state: HarnessState, id: string): boolean {
  if (state.kitCardsDrawn()) {
    const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
    return card !== null &&
      Number.parseFloat(getComputedStyle(card).opacity) > 0.02;
  }
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  const frame = expectDefined(
    state.blockBounds("frame-sprint"),
    "Sprint's box",
  );
  const cover = { x: frame.x + frame.w * 0.92, y: frame.y + frame.h * 0.92 };
  return !sameColor(state.drawnColorAt(middle), state.drawnColorAt(cover));
}

/**
 * Reads, a frame at a time for `frames` frames, whether the sticky is drawn, and answers each.
 */
async function drawnForFrames(
  state: HarnessState,
  frames: number,
): Promise<boolean[]> {
  const seen: boolean[] = [];
  for (let frame = 0; frame < frames; frame++) {
    seen.push(stickyIsDrawn(state, "sticky-one"));
    await animationFrames(1);
  }
  return seen;
}

/**
 * Selects Sprint and presses Hide contents, answering once the board has it hidden.
 */
export async function hideSprint(state: HarnessState): Promise<void> {
  state.select(["frame-sprint"]);
  await waitUntil(toolbarShown, "the toolbar over Sprint");
  await toolbarAtRest();
  await pressOnBarOrInMore("frame.content.hide", "Hide contents");
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden === true,
    "Sprint hides its contents",
  );
}

/**
 * A press where a sticky was, during and after the fade, finds none of the frame's contents: a
 * ghost is only drawn, never in the index.
 */
export async function ghostsAreNeverHit(): Promise<void> {
  const state = await settledHarness();
  const where = STICKIES.map((id) => state.blockOnScreen(id));
  expectTrue(
    where.every((point) => point !== undefined),
    "the stickies are on screen first",
  );
  await hideSprint(state);
  // The ghost layer: the sticky is still drawn at the start of the fade, and over the cover once
  // it is done (the frame's cover is opaque at once, and what fades is drawn over it).
  expectTrue(
    (await drawnForFrames(state, 8)).some((drawn) => drawn),
    "the sticky is drawn as a ghost while the frame's contents fade",
  );
  // The fade runs for duration-swap; the first press lands inside it, the second after.
  for (const point of where) {
    if (point === undefined) continue;
    await clickOnCanvas(state.canvas, point);
    expectTrue(
      state.selection().every((id) => !STICKIES.some((sticky) => sticky === id)),
      "a press on a ghost selects none of the hidden stickies",
    );
  }
  await new Promise((resolve) => setTimeout(resolve, 400));
  await clickOnCanvas(state.canvas, where[0] ?? { x: 0, y: 0 });
  expectTrue(
    state.selection().every((id) => !STICKIES.some((sticky) => sticky === id)),
    "nor once the fade has finished",
  );
  expectTrue(
    (await drawnForFrames(state, 4)).every((drawn) => !drawn),
    "a hidden sticky is drawn no more once the fade is done",
  );
}

/**
 * With motion reduced, hiding a frame's contents draws no ghost at all: the sticky is gone from
 * the very first frame the board draws, and shown again it is drawn whole from the first frame.
 */
export async function reducedHideDrawsNoGhost(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    stickyIsDrawn(state, "sticky-one"),
    "the sticky is drawn before the hide",
  );
  await hideSprint(state);
  // The board takes the hide a frame or two after the model has it: the scene's view is waited
  // for, and then the card has had its frame to go. A ghost would be drawn for 200 ms after that.
  await waitUntil(
    () => state.concealed("sticky-one"),
    "the scene hides the frame's stickies",
  );
  await animationFrames(2);
  const frames = await drawnForFrames(state, 10);
  expectTrue(
    frames.every((drawn) => !drawn),
    `no ghost is drawn with motion reduced (drawn, frame by frame: ${frames.join(", ")})`,
  );
  // Take the hide back, so the next play starts from the board as it was, and see the contents
  // whole from the first frame.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden !== true,
    "the undo shows Sprint's contents again",
  );
  await waitUntil(
    () => stickyIsDrawn(state, "sticky-one"),
    "the sticky is drawn again",
  );
}

/**
 * Hide contents and take it back during the fade: the board ends with Sprint shown and its
 * stickies drawn whole, one state, whichever frame of the fade the undo came in.
 */
export async function undoDuringFadeIsClean(): Promise<void> {
  const state = await settledHarness();
  await hideSprint(state);
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden !== true,
    "the undo shows Sprint's contents again",
  );
  // Let a fade that was in flight finish, then read one clean state.
  await new Promise((resolve) => setTimeout(resolve, 500));
  await animationFrames(2);
  for (const id of STICKIES) {
    expectTrue(state.blockOnScreen(id) !== undefined, `${id} is drawn again`);
  }
  expectEqual(
    state.block("frame-sprint")?.contentHidden === true,
    false,
    "Sprint shows its contents",
  );
}

/**
 * The opacity of the sticky's card now: 0 when it is not drawn, else its computed opacity.
 */
function stickyOpacity(id: string): number {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return card === null ? 0 : Number.parseFloat(getComputedStyle(card).opacity);
}

/**
 * Hide contents, wait out the fade, then show them again: the contents are not popped in whole but
 * fade in, so at some frame at the start the sticky is drawn neither whole nor not at all, and in
 * the end it is whole (#2478).
 */
export async function showFadesIn(): Promise<void> {
  const state = await settledHarness();
  await hideSprint(state);
  await waitUntil(
    () => !stickyIsDrawn(state, "sticky-one"),
    "the hide's fade is over",
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  // Show them again with the board's own undo, as a person would.
  await pressKey("z", { ctrlKey: true });
  const seen: number[] = [];
  for (let frame = 0; frame < 16; frame++) {
    seen.push(stickyOpacity("sticky-one"));
    await animationFrames(1);
  }
  expectTrue(
    seen.some((opacity) => opacity > 0.02 && opacity < 0.98),
    `the contents fade in, neither popped in whole nor late (opacity by frame: ${
      seen.map((one) => one.toFixed(2)).join(", ")
    })`,
  );
  const started = performance.now();
  const later: number[] = [];
  const notes: string[] = [];
  while (stickyOpacity("sticky-one") <= 0.98) {
    if (performance.now() - started > 3000) {
      expectTrue(
        false,
        `the sticky is whole again (opacity by frame after the fade began ${
          seen.map((one) => one.toFixed(2)).join(", ")
        }, then ${later.slice(-8).map((one) => one.toFixed(2)).join(", ")}; model ${
          notes.slice(-4).join(" ")
        }; runs ${JSON.stringify(state.log().slice(-4))})`,
      );
      return;
    }
    later.push(stickyOpacity("sticky-one"));
    notes.push(
      `${state.block("frame-sprint")?.contentHidden === true ? "H" : "s"}${
        state.concealed("sticky-one") ? "c" : "-"
      }${document.querySelectorAll('[data-block="sticky-one"]').length}`,
    );
    await animationFrames(1);
  }
}

/**
 * A board opened or loaded again with a frame that hides its contents draws them hidden from the
 * first frame: nothing of them fades out as if they had just been hidden (#2478).
 */
export async function loadedHiddenStaysHidden(): Promise<void> {
  const state = await settledHarness();
  await hideSprint(state);
  await waitUntil(
    () => !stickyIsDrawn(state, "sticky-one"),
    "the hide's fade is over",
  );
  state.reload();
  const seen = await drawnForFrames(state, 12);
  expectTrue(
    seen.every((drawn) => !drawn),
    `a hidden frame's contents are not drawn after a load, frame by frame: ${seen.join(", ")}`,
  );
}
