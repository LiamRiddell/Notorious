/**
 * @module
 * Equal spacing guides on the real board (#986, ADR-0235): a sticky dragged into the gap between
 * two others snaps midway, with each equal gap marked while the drag holds it.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas } from "./gestures.ts";

/**
 * Drags the lower sticky up into the row, a few units right of midway between the two above:
 * while it is held there, both gaps are marked at 200 units; let go, it sits exactly midway.
 */
export async function equalGapsWhileDragging(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(
    state.blockOnScreen("sticky-drag"),
    "the sticky to drag on screen",
  );
  const zoom = state.camera().zoom;
  // Board offset: from (300, 400) to (403, 0), three units past midway, level with the row.
  const to = { x: from.x + 103 * zoom, y: from.y - 400 * zoom };
  let marked: readonly {
    readonly gap: number;
    readonly gaps: readonly unknown[];
  }[] = [];
  await dragOnCanvas(state.canvas, from, to, {
    steps: 12,
    onStep: () => {
      marked = state.overlay()?.spacing ?? marked;
    },
  });
  // The last frames of the drag held the equal gaps, marked on the horizontal axis.
  expectEqual(marked.length, 1, "one equal gap marked");
  expectEqual(Math.round(marked[0]?.gap ?? 0), 200, "the gap's size");
  expectEqual(marked[0]?.gaps.length, 2, "both gaps marked");
  await waitUntil(
    () => state.block("sticky-drag")?.x === 400,
    "the sticky placed midway",
  );
  expectEqual(
    state.block("sticky-drag")?.y,
    0,
    "level with the row, as its top aligned",
  );
  expectTrue(
    (state.overlay()?.spacing ?? []).length === 0,
    "the marks gone once it is let go",
  );
}
