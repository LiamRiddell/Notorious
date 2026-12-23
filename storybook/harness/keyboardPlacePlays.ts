/// <reference lib="dom" />
/**
 * @module
 * Blocks added from the keyboard (#4086): eight stickies in a row, each from the rail's Enter,
 * half of them with nothing selected as Escape leaves it. Each is drawn whole inside the canvas,
 * clear of the tool rail and every floating part, and clear of the blocks already there; the
 * first ones need no move of the view, the next one is right of the last where that fits, and
 * when the view is full the view follows the new one instead of putting it under the chrome.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { STICKY } from "@notorious/plugin-stickies/model";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { waitForSteadyCamera } from "./gestures.ts";
import { chromeRects } from "./emptyPoint.ts";
import type { HarnessState } from "./harnessState.ts";
import { keyOnFocus, railButton, railReady } from "./railPlays.ts";

/**
 * How many stickies the play adds.
 */
const STICKIES = 8;

/**
 * The least stickies that go in view with the view unmoved: the view of the stories holds this
 * many beside the chrome at either zoom.
 */
const LEAST_WITHOUT_A_MOVE = 3;

/**
 * Whether two rectangles share any area.
 */
function shareArea(
  first: { x: number; y: number; w: number; h: number },
  second: { x: number; y: number; w: number; h: number },
): boolean {
  return first.x < second.x + second.w && second.x < first.x + first.w &&
    first.y < second.y + second.h && second.y < first.y + first.h;
}

/**
 * Checks sticky `id` is drawn whole inside the canvas, clear of the chrome floating over it (a
 * region that covers the whole canvas is the board's own, not a part over it) and clear of every
 * other sticky and note, so the story's picture shows it in full.
 */
function expectClearInView(state: HarnessState, id: string, what: string): void {
  const bounds = expectDefined(state.blockBounds(id), `${what}: the block on screen`);
  const canvas = { x: 0, y: 0, w: state.canvas.clientWidth, h: state.canvas.clientHeight };
  const box = `x ${Math.round(bounds.x)}, y ${Math.round(bounds.y)}, ${Math.round(bounds.w)} by ${
    Math.round(bounds.h)
  } in ${canvas.w} by ${canvas.h}`;
  expectTrue(
    bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.w <= canvas.w &&
      bounds.y + bounds.h <= canvas.h,
    `${what}: the block lies inside the canvas (${box})`,
  );
  for (const chrome of chromeRects(state.canvas)) {
    if (chrome.w >= canvas.w && chrome.h >= canvas.h) continue;
    expectTrue(!shareArea(bounds, chrome), `${what}: the block clear of the chrome (${box})`);
  }
  for (const other of state.blocks()) {
    if (other.id === id || blockDefinition(other.kind)?.canContain === true) continue;
    const there = state.blockBounds(other.id);
    expectTrue(
      there === undefined || !shareArea(bounds, there),
      `${what}: the block clear of ${other.id}`,
    );
  }
}

/**
 * Adds eight stickies from the rail's Enter, one after the other, and checks each in view and
 * clear of the chrome, the first ones without the view moving.
 */
export async function eightStickiesStayInTheClear(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const start = state.camera();
  const stickiesBefore = state.blocks().filter((block) => block.kind === STICKY.kind).length;
  for (let index = 0; index < STICKIES; index++) {
    // Escape leaves nothing selected: the next one goes beside the last one placed.
    if (index % 2 === 1) state.select([]);
    const before = new Set(state.blocks().map((block) => block.id));
    railButton(STICKY.kind).focus();
    await keyOnFocus("Enter");
    await waitUntil(() => state.blocks().length === before.size + 1, `sticky ${index + 1} added`);
    await waitForSteadyCamera(() => state.camera());
    const added = expectDefined(
      state.blocks().find((block) => !before.has(block.id)),
      `sticky ${index + 1}`,
    );
    expectClearInView(state, added.id, `sticky ${index + 1} from the keyboard`);
    if (index < LEAST_WITHOUT_A_MOVE) {
      const camera = state.camera();
      expectEqual(
        [camera.x, camera.y, camera.zoom].join(),
        [start.x, start.y, start.zoom].join(),
        `the view stays for sticky ${index + 1}`,
      );
    }
  }
  expectEqual(
    state.blocks().filter((block) => block.kind === STICKY.kind).length,
    stickiesBefore + STICKIES,
    "eight stickies added",
  );
}
