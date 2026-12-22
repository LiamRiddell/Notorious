/**
 * @module
 * Tests of the check's rectangle and color arithmetic: ordinary cases, edges (touching boxes, zero
 * sizes, fully transparent colors) and hostile input (forms the reader must refuse, numbers that
 * are not finite).
 */
import { assertAlmostEquals, assertEquals } from "@std/assert";
import {
  areaOf,
  bottomOf,
  centerDistance,
  contains,
  describeBox,
  expand,
  intersection,
  isDrawn,
  largestOverreach,
  overreach,
  rightOf,
} from "../core/geometry.ts";
import {
  colorDistance,
  composite,
  contrastRatio,
  describeColor,
  parseColor,
  relativeLuminance,
  TRANSPARENT,
} from "../core/color.ts";

const box = { x: 10, y: 20, w: 100, h: 40 };

Deno.test("edges, area and drawn state of a box", () => {
  assertEquals(rightOf(box), 110);
  assertEquals(bottomOf(box), 60);
  assertEquals(areaOf(box), 4000);
  assertEquals(areaOf({ x: 0, y: 0, w: -5, h: 10 }), 0);
  assertEquals(isDrawn(box), true);
  assertEquals(isDrawn({ x: 0, y: 0, w: 0.5, h: 10 }), false);
});

Deno.test("intersection of meeting, touching and apart boxes", () => {
  assertEquals(intersection(box, { x: 100, y: 50, w: 50, h: 50 }), { x: 100, y: 50, w: 10, h: 10 });
  assertEquals(intersection(box, { x: 110, y: 20, w: 10, h: 10 }), null);
  assertEquals(intersection(box, { x: 500, y: 500, w: 1, h: 1 }), null);
});

Deno.test("containment allows half a pixel by default and nothing more", () => {
  assertEquals(contains(box, { x: 9.6, y: 20, w: 100, h: 40 }), true);
  assertEquals(contains(box, { x: 9, y: 20, w: 100, h: 40 }), false);
  assertEquals(contains(box, { x: 9, y: 20, w: 100, h: 40 }, 1), true);
});

Deno.test("overreach measures each side and its largest", () => {
  const reach = overreach(box, { x: 0, y: 25, w: 130, h: 40 });
  assertEquals(reach, { start: 10, end: 20, top: 0, bottom: 5 });
  assertEquals(largestOverreach(reach), 20);
  assertEquals(largestOverreach(overreach(box, box)), 0);
});

Deno.test("expand grows and shrinks without a negative size", () => {
  assertEquals(expand(box, 2), { x: 8, y: 18, w: 104, h: 44 });
  assertEquals(expand(box, -100), { x: 110, y: 120, w: 0, h: 0 });
});

Deno.test("center distance and the short description", () => {
  assertEquals(centerDistance({ x: 0, y: 0, w: 10, h: 10 }, { x: 30, y: 40, w: 10, h: 10 }), 50);
  assertEquals(describeBox({ x: 1.26, y: 2, w: 3.33, h: 4 }), "3.3x4 at 1.3,2");
});

Deno.test("parseColor reads the computed forms and hex", () => {
  assertEquals(parseColor("rgb(10, 20, 30)"), { red: 10, green: 20, blue: 30, alpha: 1 });
  assertEquals(parseColor("rgba(10, 20, 30, 0.5)"), { red: 10, green: 20, blue: 30, alpha: 0.5 });
  assertEquals(parseColor("rgb(10 20 30 / 50%)"), { red: 10, green: 20, blue: 30, alpha: 0.5 });
  assertEquals(parseColor("#fff"), { red: 255, green: 255, blue: 255, alpha: 1 });
  assertEquals(parseColor("#0b84dd80"), { red: 11, green: 132, blue: 221, alpha: 128 / 255 });
  assertEquals(parseColor("transparent"), TRANSPARENT);
});

Deno.test("parseColor refuses forms it does not read", () => {
  for (
    const hostile of ["", "red", "linear-gradient(red, blue)", "#12", "rgb(a, b, c)", "__proto__"]
  ) {
    assertEquals(parseColor(hostile), null, hostile);
  }
});

Deno.test("composite lays a translucent color over another", () => {
  const seen = composite({ red: 0, green: 0, blue: 0, alpha: 0.5 }, {
    red: 255,
    green: 255,
    blue: 255,
    alpha: 1,
  });
  assertAlmostEquals(seen.red, 127.5);
  assertEquals(seen.alpha, 1);
  assertEquals(composite(TRANSPARENT, TRANSPARENT), TRANSPARENT);
});

Deno.test("contrast follows WCAG 2 at the ends and for a known pair", () => {
  const black = { red: 0, green: 0, blue: 0, alpha: 1 },
    white = { red: 255, green: 255, blue: 255, alpha: 1 };
  assertAlmostEquals(contrastRatio(black, white), 21, 0.001);
  assertAlmostEquals(contrastRatio(white, white), 1, 0.001);
  assertAlmostEquals(relativeLuminance(white), 1, 0.0001);
  // #767676 on white is the classic 4.54 to 1.
  assertAlmostEquals(
    contrastRatio({ red: 118, green: 118, blue: 118, alpha: 1 }, white),
    4.54,
    0.01,
  );
});

Deno.test("color distance and description", () => {
  assertEquals(
    colorDistance({ red: 1, green: 2, blue: 3, alpha: 1 }, { red: 1, green: 5, blue: 3, alpha: 1 }),
    3,
  );
  assertEquals(describeColor({ red: 1.4, green: 2, blue: 3, alpha: 1 }), "rgb(1, 2, 3)");
  assertEquals(describeColor({ red: 1, green: 2, blue: 3, alpha: 0.25 }), "rgba(1, 2, 3, 0.25)");
});
