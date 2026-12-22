/**
 * Where a row dragged in the Layers panel lands (#140, ADR-0134): ordinary drops above and below
 * a row, a drop on the row's own place, and rows past either end, which are held to the ends.
 */
import { assertEquals } from "@std/assert";
import { droppedPlace } from "../src/layerDrop.ts";

Deno.test("layers panel: a dragged row lands at the place the drop line shows", () => {
  // Four rows from the top: places 3, 2, 1, 0 from the bottom.
  assertEquals(droppedPlace(3, 0, "before", 4), 3);
  assertEquals(droppedPlace(0, 3, "after", 4), 0);
  assertEquals(droppedPlace(0, 2, "after", 4), 1);
  assertEquals(droppedPlace(2, 0, "after", 4), 2);
  // Dropped on its own place, it stays.
  assertEquals(droppedPlace(1, 1, "before", 4), 2);
  assertEquals(droppedPlace(1, 1, "after", 4), 2);
  // Rows past either end are held to the ends.
  assertEquals(droppedPlace(0, 99, "after", 4), 0);
  assertEquals(droppedPlace(3, -5, "before", 4), 3);
  assertEquals(droppedPlace(0, 0, "before", 1), 0);
});

Deno.test("layers panel: a list of no rows, or a row before the first, stays within the list", () => {
  assertEquals(droppedPlace(0, 0, "after", 0), 0);
  assertEquals(droppedPlace(-1, -1, "before", 3), 2);
});
