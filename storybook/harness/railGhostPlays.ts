/// <reference lib="dom" />
/**
 * @module
 * The ghost of a block dragged from the rail (#1739, design specification 4.22): over the board it
 * is the kind's default size at the board's zoom at `opacity-dimmed`, with the pointer at its middle;
 * over the rail it shrinks to the header's 32 pixel chip and the cursor says no drop; stopped with
 * Escape it flies back to its source and is gone, and nothing is written.
 */
import { OPACITY } from "@notorious/ui/motion";
import { STICKY } from "@notorious/plugin-stickies/model";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clientPoint, pressKey } from "./gestures.ts";
import { railButton, railReady } from "./railPlays.ts";

/**
 * The fields every pointer event of the drag shares.
 */
export const POINTER_FIELDS = {
  bubbles: true,
  cancelable: true,
  composed: true,
  pointerId: 1,
  isPrimary: true,
};

/**
 * The ghost under the pointer, or null.
 */
function ghost(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-rail-ghost]");
}

/**
 * Moves the pointer, the button down, to the page point `at` and lets a frame draw.
 */
export async function movePointerTo(at: { clientX: number; clientY: number }): Promise<void> {
  globalThis.dispatchEvent(
    new PointerEvent("pointermove", { ...POINTER_FIELDS, ...at, buttons: 1 }),
  );
  await animationFrames(2);
}

/**
 * A sticky dragged over the board is the sticky's own size at the board's zoom, dimmed, with the
 * pointer at its middle; over the rail it is the chip and the cursor refuses; Escape sends it back.
 */
export async function ghostLooksRight(): Promise<void> {
  const state = await settledHarness();
  await railReady();
  const source = railButton(STICKY.kind);
  const box = source.getBoundingClientRect();
  const start = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  source.dispatchEvent(
    new PointerEvent("pointerdown", { ...POINTER_FIELDS, ...start, button: 0, buttons: 1 }),
  );
  const board = clientPoint(state.canvas, expectDefined(state.emptyPoint(), "an empty point"));
  await movePointerTo({ clientX: (start.clientX + board.clientX) / 2, clientY: board.clientY });
  await movePointerTo(board);
  const over = expectDefined(ghost() ?? undefined, "the ghost over the board");
  const size = expectDefined(blockDefinition(STICKY.kind), "the sticky").defaultSize;
  const zoom = state.camera().zoom;
  const drawn = over.getBoundingClientRect();
  expectEqual(over.dataset["ghostOver"], "board", "over the board");
  expectNear(drawn.width, size.w * zoom, 1, "the sticky's width at the board's zoom");
  expectNear(drawn.height, size.h * zoom, 1, "the sticky's height at the board's zoom");
  expectNear(drawn.left + drawn.width / 2, board.clientX, 1, "the pointer at its middle");
  // It fades in over duration-fast, so a busy machine may read it part of the way there.
  await waitUntil(
    () => Math.abs(Number(getComputedStyle(over).opacity) - OPACITY["opacity-dimmed"]) <= 0.02,
    "the ghost at opacity-dimmed",
  );
  expectTrue(document.documentElement.style.cursor !== "not-allowed", "a drop is allowed here");
  // Over the rail it shrinks to the header's chip and the cursor says no drop.
  await movePointerTo({ clientX: box.left + box.width / 2, clientY: box.top + box.height * 3 });
  const chip = expectDefined(ghost() ?? undefined, "the ghost over the rail")
    .getBoundingClientRect();
  expectNear(chip.width, 32, 1, "the chip's width");
  expectNear(chip.height, 32, 1, "the chip's height");
  expectEqual(document.documentElement.style.cursor, "not-allowed", "the cursor refuses");
  // Escape sends it back to its source and writes nothing.
  const before = state.blocks().length;
  await pressKey("Escape");
  await waitUntil(() => ghost() === null, "the ghost gone after its flight");
  expectEqual(document.documentElement.style.cursor, "", "the cursor as before");
  expectEqual(state.blocks().length, before, "nothing written");
  globalThis.dispatchEvent(
    new PointerEvent("pointerup", { ...POINTER_FIELDS, ...board, buttons: 0 }),
  );
}
