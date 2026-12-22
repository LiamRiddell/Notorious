/**
 * @module
 * The zoom control's level while a step or a glide is under way (#157): it shows where the zoom
 * is heading, so repeated presses read the level they reach, and goes back to the camera's zoom
 * once the camera arrives.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { shownPercent, useBoardStore, zoomReached } from "../src/store/boardStore.ts";

Deno.test("zoom target: shown while the camera eases there, let go on arrival", () => {
  const store = useBoardStore.getState();
  store.setCamera({ x: 0, y: 0, zoom: 1 });
  store.setZoomTarget(1.25);
  assertEquals(shownPercent(useBoardStore.getState()), 125);
  useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 1.1 });
  assertEquals(shownPercent(useBoardStore.getState()), 125, "still heading there");
  useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 1.2499 });
  assertEquals(useBoardStore.getState().zoomTarget, null, "arrived within 0.2%");
  assertEquals(shownPercent(useBoardStore.getState()), 125);
  useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 0.87 });
  assertEquals(shownPercent(useBoardStore.getState()), 87);
});

Deno.test("zoom target: a target that is not a positive number is none", () => {
  for (const value of NUMERIC_EDGES) {
    useBoardStore.getState().setZoomTarget(value);
    const kept = useBoardStore.getState().zoomTarget;
    assertEquals(kept, Number.isFinite(value) && value > 0 ? value : null, String(value));
  }
  useBoardStore.getState().setZoomTarget(null);
  assertEquals(zoomReached({ x: 0, y: 0, zoom: 2 }, null), true);
  assertEquals(zoomReached({ x: 0, y: 0, zoom: Number.NaN }, 2), true);
  assertEquals(zoomReached({ x: 0, y: 0, zoom: 1 }, 2), false);
});

Deno.test("zoom target: the board's own target with the camera replaces the kept one (#1405)", () => {
  const store = useBoardStore.getState();
  store.setCamera({ x: 0, y: 0, zoom: 1 });
  store.setZoomTarget(1.25);
  // A wheel scroll stopped the glide at 112.4%: the board heads for the zoom it has.
  useBoardStore.getState().setCamera({ x: 0, y: 40, zoom: 1.124 }, 1.124);
  assertEquals(useBoardStore.getState().zoomTarget, null);
  assertEquals(shownPercent(useBoardStore.getState()), 112);
  // A target the board gives that is not a positive number is none.
  store.setZoomTarget(1.25);
  for (const value of NUMERIC_EDGES) {
    useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 1 }, value);
    const usable = Number.isFinite(value) && value > 0 &&
      !zoomReached({ x: 0, y: 0, zoom: 1 }, value);
    assertEquals(useBoardStore.getState().zoomTarget, usable ? value : null, String(value));
  }
  // No target given keeps the one there is.
  store.setZoomTarget(2);
  useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 1.5 });
  assertEquals(useBoardStore.getState().zoomTarget, 2);
  store.setZoomTarget(null);
});
