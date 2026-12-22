/**
 * @module
 * Tests for `viewPending` (../src/store/boardStore.ts, #3372): the zoom card and the minimap are skeletons
 * until the board's camera arrives, and a camera that arrives (any zoom, any position) ends it.
 */
import { assert, assertEquals } from "@std/assert";
import { shownPercent, useBoardStore, viewPending } from "../src/store/boardStore.ts";

Deno.test("view pending: true until a camera arrives, false after, true again when it is let go", () => {
  useBoardStore.setState({ camera: null, zoomTarget: null });
  assert(viewPending(useBoardStore.getState()), "no camera: pending");
  useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 0.33 });
  assert(!viewPending(useBoardStore.getState()), "a camera: not pending");
  assertEquals(shownPercent(useBoardStore.getState()), 33);
  useBoardStore.setState({ camera: null });
  assert(viewPending(useBoardStore.getState()));
});

Deno.test("view pending: only a missing camera is pending, never a zero or an extreme one", () => {
  for (const zoom of [0, 0.0001, 1, 400, Number.MAX_SAFE_INTEGER]) {
    assert(!viewPending({ camera: { x: 0, y: 0, zoom } }), `zoom ${zoom}`);
  }
  assert(viewPending({ camera: null }));
});
