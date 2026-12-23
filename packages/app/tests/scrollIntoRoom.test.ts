/**
 * @module
 * How far a scrolling body moves to show a part clear of its edge shadows (scrollIntoRoom.ts,
 * #4047): the part's foot clear of the foot's shadow, nothing moved for a part already in room, a
 * part taller than the body shown from its start, and nothing moved for numbers that are not
 * numbers.
 */
import { assertEquals } from "@std/assert";
import { scrollToShow } from "../src/scrollIntoRoom.ts";

const BODY = { top: 0, bottom: 300 };

Deno.test("scrollToShow: a part below the foot is moved up past the shadow's room", () => {
  assertEquals(scrollToShow(BODY, { top: 400, bottom: 450 }, 0, 24), 174);
  // Its foot is in view but inside the shadow: moved just far enough to clear it.
  assertEquals(scrollToShow(BODY, { top: 250, bottom: 290 }, 0, 24), 14);
});

Deno.test("scrollToShow: a part already in room moves nothing", () => {
  assertEquals(scrollToShow(BODY, { top: 100, bottom: 150 }, 24, 24), 0);
  assertEquals(scrollToShow(BODY, { top: 24, bottom: 276 }, 24, 24), 0);
});

Deno.test("scrollToShow: a part taller than the body shows its start, not its end", () => {
  assertEquals(scrollToShow(BODY, { top: 100, bottom: 500 }, 0, 24), 100);
  assertEquals(scrollToShow(BODY, { top: 100, bottom: 500 }, 24, 24), 76);
});

Deno.test("hostile: numbers that are not numbers move nothing, a squeezed body stays finite", () => {
  assertEquals(scrollToShow(BODY, { top: Number.NaN, bottom: 50 }, 0, 24), 0);
  assertEquals(
    scrollToShow({ top: 0, bottom: Number.POSITIVE_INFINITY }, { top: 4, bottom: 5 }, 0, 0),
    0,
  );
  assertEquals(scrollToShow(BODY, { top: 400, bottom: 450 }, Number.NaN, 24), 0);
  const squeezed = scrollToShow({ top: 0, bottom: 10 }, { top: 400, bottom: 450 }, 24, 24);
  assertEquals(Number.isFinite(squeezed), true);
});
