/**
 * @module
 * Where a block goes at a dropped line's free end (#118, #528, ADR-0209): its side facing back
 * along the line, and its box with that side's middle on the end, for a line leaving each side, a
 * level tie going to the sides, from an `auto` start's middle, and nothing for numbers that are
 * not finite or a size that is not above zero.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { dropPlace, facingBackSide, sideOrigin } from "../blocks.ts";

const START = { kind: "sticky", x: 0, y: 0, w: 200, h: 100 };

Deno.test("drop place: the side facing back along the line holds the end", () => {
  const right = dropPlace(START, "right", { x: 400, y: 50 }, { w: 200, h: 100 });
  assertEquals(right, { side: "left", rect: { x: 400, y: 0, w: 200, h: 100 } });
  const down = dropPlace(START, "bottom", { x: 100, y: 300 }, { w: 80, h: 60 });
  assertEquals(down, { side: "top", rect: { x: 60, y: 300, w: 80, h: 60 } });
  const left = dropPlace(START, "left", { x: -300, y: 50 }, { w: 200, h: 100 });
  assertEquals(left?.side, "right");
  assertEquals(left?.rect.x, -500);
  // An auto start leaves from its middle; up and to the left mostly up takes the bottom side.
  assertEquals(dropPlace(START, "auto", { x: 60, y: -400 }, { w: 10, h: 10 })?.side, "bottom");
});

Deno.test("drop place: a level tie goes to the sides; each side holds its middle", () => {
  assertEquals(facingBackSide({ x: 0, y: 0 }, { x: 10, y: 10 }), "left");
  assertEquals(facingBackSide({ x: 0, y: 0 }, { x: -10, y: -10 }), "right");
  assertEquals(sideOrigin("top", 20, 10), { x: 10, y: 0 });
  assertEquals(sideOrigin("bottom", 20, 10), { x: 10, y: 10 });
  assertEquals(sideOrigin("left", 20, 10), { x: 0, y: 5 });
  assertEquals(sideOrigin("right", 20, 10), { x: 20, y: 5 });
});

Deno.test("hostile: numbers that are not finite and sizes not above zero place nothing", () => {
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && value > 0) continue;
    assertEquals(dropPlace(START, "right", { x: 400, y: 50 }, { w: value, h: 100 }), null);
    if (!Number.isFinite(value)) {
      assertEquals(dropPlace(START, "right", { x: value, y: 50 }, { w: 1, h: 1 }), null);
      assertEquals(
        dropPlace({ ...START, w: value }, "right", { x: 1, y: 1 }, { w: 1, h: 1 }),
        null,
      );
    }
  }
});
