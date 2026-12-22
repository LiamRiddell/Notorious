/**
 * @module
 * The docked column's resize edge keys (agent chat step 4, #3175): an arrow on the separator is taken
 * by the edge and goes no further, so it never pans the board the page's own keys move.
 */
import { assertEquals } from "@std/assert";
import { DOCK_WIDTH_MAX, DOCK_WIDTH_MIN } from "../src/chatStore.ts";
import { keyOnEdge, RESIZE_STEP } from "../src/dockedColumn.tsx";

/**
 * A key event that records what the handler did with it.
 */
function keyEvent(key: string) {
  const seen = { prevented: false, stopped: false };
  return {
    seen,
    event: {
      key,
      preventDefault: () => {
        seen.prevented = true;
      },
      stopPropagation: () => {
        seen.stopped = true;
      },
    },
  };
}

Deno.test("an arrow on the edge resizes and goes no further, so the board is not panned (#3175)", () => {
  const widths: number[] = [];
  const { seen, event } = keyEvent("ArrowLeft");
  assertEquals(keyOnEdge(event, 400, false, (width) => widths.push(width)), true);
  assertEquals(widths, [400 + RESIZE_STEP]);
  assertEquals(seen, { prevented: true, stopped: true });
});

Deno.test("the arrows swap in a mirrored layout, and Home and End go to the ends", () => {
  const widths: number[] = [];
  keyOnEdge(keyEvent("ArrowRight").event, 400, true, (width) => widths.push(width));
  keyOnEdge(keyEvent("Home").event, 400, false, (width) => widths.push(width));
  keyOnEdge(keyEvent("End").event, 400, false, (width) => widths.push(width));
  assertEquals(widths, [400 + RESIZE_STEP, DOCK_WIDTH_MIN, DOCK_WIDTH_MAX]);
});

Deno.test("a key the edge does not use is left for the page", () => {
  for (const key of ["ArrowUp", "a", "Enter", "__proto__", "", "Tab"]) {
    const { seen, event } = keyEvent(key);
    assertEquals(keyOnEdge(event, 400, false, () => assertEquals(true, false)), false);
    assertEquals(seen, { prevented: false, stopped: false });
  }
});

Deno.test("a width at either end of the range stays inside it", () => {
  const widths: number[] = [];
  keyOnEdge(keyEvent("ArrowLeft").event, DOCK_WIDTH_MAX, false, (width) => widths.push(width));
  keyOnEdge(keyEvent("ArrowRight").event, DOCK_WIDTH_MIN, false, (width) => widths.push(width));
  assertEquals(widths, [DOCK_WIDTH_MAX, DOCK_WIDTH_MIN]);
});
