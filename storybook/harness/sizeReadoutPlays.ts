/// <reference lib="dom" />
/**
 * @module
 * Play steps for the size readout while resizing (#72), on the board with one block of each kind:
 * the frame, selected alone, is resized by its bottom right corner, and on every step a pill under
 * it reads its width and height in whole board units, the last reading the size it was left at;
 * the pill is gone once the handle is let go.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas } from "./gestures.ts";
import { insideEdgeBand } from "./kindPlays.ts";

/**
 * The frame's bottom right corner dragged out 60 by 40 pixels, Ctrl held so nothing snaps: each
 * step reads `w × h` under the frame, the last its new size, and nothing once released.
 */
export async function sizeReadoutWhileResizing(): Promise<void> {
  const state = await settledHarness();
  state.select(["kind-frame"]);
  await waitUntil(
    () => (state.overlay()?.handles.length ?? 0) > 0,
    "the frame's handles",
  );
  const bounds = expectDefined(
    state.blockBounds("kind-frame"),
    "the frame on the canvas",
  );
  const corner = { x: bounds.x + bounds.w, y: bounds.y + bounds.h };
  // Every step of the drag records what the size pill reads at that moment.
  const readings: string[] = [];
  // Short of the board's edge band, which would scroll the board for as long as it is held (#1386).
  await dragOnCanvas(
    state.canvas,
    corner,
    insideEdgeBand(state.canvas, {
      x: corner.x + 60,
      y: corner.y + 40,
    }),
    {
      ctrlKey: true,
      onStep: () => {
        const text = state.overlay()?.size?.text;
        if (text !== undefined) readings.push(text);
      },
    },
  );
  expectTrue(
    readings.length > 0,
    "the pill read the size while the corner was dragged",
  );
  expectTrue(
    readings.every((text) => /^\d+ × \d+$/.test(text)),
    `whole units (${readings})`,
  );
  // Once released, the last reading matches the frame's stored size and the pill goes away.
  const frame = expectDefined(
    state.block("kind-frame"),
    "the frame after the resize",
  );
  expectEqual(
    readings.at(-1),
    `${frame.w} × ${frame.h}`,
    "the last reading is its new size",
  );
  await waitUntil(
    () => (state.overlay()?.size ?? null) === null,
    "the pill gone on release",
  );
}
