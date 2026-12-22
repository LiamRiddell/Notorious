/// <reference lib="dom" />
/**
 * @module
 * The Pressed, Focus and Reduced motion states of a block the board draws and the kit gives no
 * header (a shape, a drawing, an image) (#1909, S2, #1749), played on the real board by the id of
 * the block. What a person touches on such a block is its selection's handle, so Pressed is a
 * resize handle held (the board drawing no handles and the box's line, then let go; the board draws only the
 * resize box's line while a resize holds, as the reference whiteboard does, so the picture shows that line and the size pill), Reduced motion is
 * the handle keeping its size under the pointer, and Focus is the keyboard on the board's
 * stop with the block selected, which keeps the selection and its handles drawn.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas, sendPointer } from "./gestures.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * Selects block `id` and waits until its bottom right handle is drawn and the press that selected
 * can no longer count as the first click of a double click.
 */
async function selectedWithItsHandle(id: string): Promise<HarnessState> {
  const state = await settledHarness();
  state.select([id]);
  await waitUntil(
    () => (state.overlay()?.handles ?? []).some((entry) => entry.handle === "se"),
    `the bottom right handle of ${id} drawn`,
  );
  await new Promise((resolve) => setTimeout(resolve, 500));
  return state;
}

/**
 * Whether a resize is held: the board draws no handles then (#3327) and keeps the box's line.
 */
function resizeHolds(state: HarnessState): boolean {
  const frame = state.overlay();
  return frame !== null && frame !== undefined && frame.handles.length === 0 &&
    frame.box !== null;
}

/**
 * Presses the bottom right handle of `at` and moves it a few pixels, which fills it at its hover
 * size, then back to `at`, with the pointer still down.
 */
async function pressedHandle(
  state: HarnessState,
  at: { x: number; y: number },
): Promise<void> {
  sendPointer(state.canvas, "pointerdown", at);
  sendPointer(state.canvas, "pointermove", { x: at.x + 8, y: at.y + 8 });
  await waitUntil(
    () => resizeHolds(state),
    "the resize held",
  );
  sendPointer(state.canvas, "pointermove", at);
  await animationFrames(3);
}

/**
 * The bottom right handle of `id` pressed and moved a few pixels draws no handles and keeps the box's line (held), and let go back on its first place it is not, with the block the size it was. The
 * play then presses it again and ends with the handle held, so the story's picture shows the
 * resize in progress; the page ends the hold when the story unmounts.
 */
export async function handleIsPressedWhileHeld(id: string): Promise<void> {
  const state = await selectedWithItsHandle(id);
  const before = expectDefined(state.block(id), id);
  const at = handleOnScreen(state, "se");
  expectEqual(
    resizeHolds(state),
    false,
    "the handle at rest",
  );
  await pressedHandle(state, at);
  sendPointer(state.canvas, "pointerup", at);
  await waitUntil(
    () => !resizeHolds(state),
    "the handle let go",
  );
  const after = expectDefined(state.block(id), `${id} once let go`);
  expectNear(after.w, before.w, 2, "the block is the width it was");
  await pressedHandle(state, at);
  expectEqual(
    resizeHolds(state),
    true,
    "the handle held for the picture",
  );
}

/**
 * With motion reduced, the pointer on the bottom right handle of `id` names it (its edge turns
 * blue) but it keeps its size at every frame: color changes are kept, growth is dropped. The block
 * is selected by command, since a stroke is hit only on its ink.
 */
export async function handleKeepsItsSizeWhenStill(id: string): Promise<void> {
  const state = await selectedWithItsHandle(id);
  const at = handleOnScreen(state, "se");
  await withReducedMotion(async () => {
    await hoverOnCanvas(state.canvas, at);
    for (let frame = 0; frame < 20; frame++) {
      expectEqual(
        state.overlay()?.handle?.growth ?? 0,
        0,
        `no growth at frame ${frame}`,
      );
      await animationFrames(1);
    }
    expectEqual(state.overlay()?.handle?.name, "se", "the se handle is named");
  });
}

/**
 * The keyboard on the board's stop with block `id` selected keeps the selection and its handles
 * drawn. The keyboard stays on the stop at the end, so the story's picture shows the focus ring.
 */
export async function keyboardStopKeepsTheSelection(id: string): Promise<void> {
  const state = await selectedWithItsHandle(id);
  const stop = expectDefined(
    document.querySelector<HTMLElement>(
      '[data-board-focus][role="application"]',
    ) ?? undefined,
    "the board's stop",
  );
  stop.focus();
  await animationFrames(3);
  expectEqual(document.activeElement, stop, "the keyboard on the board's stop");
  expectEqual(state.selection().join(), id, "the block still selected");
  expectTrue(
    (state.overlay()?.handles.length ?? 0) > 0,
    "its handles still drawn",
  );
}
