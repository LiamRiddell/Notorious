/**
 * @module
 * Where an open list leaves a dialog's scrolling body when it closes, so a list opening in the Export
 * dialog does not leave the form scrolled away from the row the person was on (#4048). The body goes
 * back to where it was when only the list's own scrolling into view moved it, and stays where the
 * person put it when they scrolled it meanwhile.
 */
import { assertEquals } from "@std/assert";
import { scrollAfterList } from "../src/openSelect.tsx";

Deno.test("scrollAfterList: moved only by the list, the body goes back to where it was", () => {
  assertEquals(scrollAfterList(0, 120, 120), 0);
  assertEquals(scrollAfterList(40, 160, 160), 40);
});

Deno.test("scrollAfterList: a body the person scrolled since is left where they put it", () => {
  assertEquals(scrollAfterList(0, 120, 300), 300);
  assertEquals(scrollAfterList(40, 40, 10), 10);
});

Deno.test("scrollAfterList: hostile: positions that are not numbers or are negative leave a sane place", () => {
  assertEquals(scrollAfterList(Number.NaN, 120, 120), 120);
  assertEquals(scrollAfterList(0, Number.POSITIVE_INFINITY, 80), 80);
  assertEquals(scrollAfterList(-50, 10, 10), 0);
});
