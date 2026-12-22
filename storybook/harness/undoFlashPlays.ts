/// <reference lib="dom" />
/**
 * @module
 * Play steps for the flash an undo leaves on the blocks it changed (#1715, design specification
 * 4.11.1): the sticky an undo put back rings in the selection color once, the ring fading over
 * `duration-flash`, and under reduced motion no ring is drawn at all (ADR-0412). Keys are
 * dispatched on what has focus, as the browser sends them.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { keyOnFocus } from "./railPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * How many frames a play watches for a ring: one flash lasts a second, so a few frames after the
 * undo land inside it.
 */
const WATCHED_FRAMES = 6;

/**
 * The strengths of the rings the overlay drew last, one per flashing block.
 */
function strengths(state: HarnessState): number[] {
  return (state.overlay()?.flashes ?? []).map((ring) => ring.strength);
}

/**
 * Moves the per-kind board's sticky 200 units right, then undoes the move from the board with
 * Ctrl+Z and waits for the sticky to be back where it began. The sticky stays on screen, so the
 * camera does not move and the flash is all there is to see.
 */
async function undoneStickyMove(state: HarnessState): Promise<void> {
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  const sticky = expectDefined(state.block("kind-sticky"), "the sticky");
  const from = expectDefined(state.blockOnScreen(sticky.id), "the sticky on screen");
  const zoom = state.camera().zoom;
  await dragOnCanvas(state.canvas, from, { x: from.x + 200 * zoom, y: from.y });
  await waitUntil(() => state.block(sticky.id)?.x !== sticky.x, "the sticky moved");
  await animationFrames(WATCHED_FRAMES);
  expectEqual(strengths(state).length, 0, "no ring before the undo: a move flashes nothing");
  await clickOnCanvas(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element").focus();
  await keyOnFocus("z", { ctrlKey: true });
  await waitUntil(() => state.block(sticky.id)?.x === sticky.x, "Ctrl+Z put the sticky back");
}

/**
 * Ctrl+Z puts a moved sticky back, and the sticky rings once: a ring drawn in the frames after
 * the undo, its strength between nothing and whole, going down as the flash runs out.
 */
export async function undoFlashesTheChangedBlock(): Promise<void> {
  const state = await settledHarness();
  await undoneStickyMove(state);
  const seen: number[] = [];
  for (let frame = 0; frame < WATCHED_FRAMES; frame++) {
    seen.push(...strengths(state));
    await animationFrames(1);
  }
  expectTrue(seen.length > 0, "the undo ringed the sticky it changed");
  expectTrue(
    seen.every((strength) => strength > 0 && strength <= 1),
    `each ring was drawn at a strength in (0, 1] (${seen.join(", ")})`,
  );
  const first = expectDefined(seen[0], "the first ring");
  const last = expectDefined(seen.at(-1), "the last ring");
  expectTrue(last <= first, `the ring fades and never grows (${seen.join(", ")})`);
}

/**
 * With Reduce motion on, the same undo draws no ring: the person asked for no flicker, so the
 * selection alone says what changed.
 */
export async function undoFlashesNothingUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await withReducedMotion(async () => {
    await undoneStickyMove(state);
    for (let frame = 0; frame < WATCHED_FRAMES; frame++) {
      expectEqual(strengths(state).length, 0, "no ring under reduced motion");
      await animationFrames(1);
    }
  });
}
