import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  type AlphaAt,
  discDiameter,
  READ_REACH,
  ringWidth,
  solidRun,
} from "../harness/overlayReadings.ts";
import { expectHeldReadings } from "../harness/heldSize.ts";
import { StoryCheckError } from "../harness/assertions.ts";

/**
 * A disc of `radius` at (`cx`, `cy`): solid inside, a soft shadow of alpha 120 for 3 pixels beyond.
 */
function disc(cx: number, cy: number, radius: number): AlphaAt {
  // Drawn on the pixel grid as a canvas holds it: each pixel answers for its own middle.
  return (x, y) => {
    const distance = Math.hypot(Math.floor(x) + 0.5 - cx, Math.floor(y) + 0.5 - cy);
    return distance <= radius ? 255 : distance <= radius + 3 ? 120 : 0;
  };
}

/**
 * A ring on the right of a box whose edge is at `edge`: `width` pixels of alpha 90 from the edge on.
 */
function ring(edge: number, width: number): AlphaAt {
  return (x) => x >= edge && x < edge + width ? 90 : 0;
}

Deno.test("overlay readings: a disc is measured across within a pixel, the same every time", () => {
  for (const diameter of [5, 11, 13, 24, 44]) {
    const drawn = disc(300.5, 200.5, diameter / 2);
    const read = discDiameter(drawn, 300.5, 200.5);
    assertEquals(Math.abs(read - diameter) <= 1, true, `a disc of ${diameter} read ${read}`);
    // The center a pixel off or half a pixel off is read to the same size, a half pixel of error cancels.
    assertEquals(discDiameter(drawn, 300.5, 200.5), read);
    assertEquals(Math.abs(discDiameter(drawn, 300.1, 200.1) - read) <= 1, true);
  }
});

Deno.test("overlay readings: the soft shadow is not part of the handle", () => {
  assertEquals(Math.abs(discDiameter(disc(300.5, 200.5, 5.5), 300.5, 200.5) - 11) <= 1, true);
  assertEquals(solidRun(disc(300.5, 200.5, 5.5), 300.5, 200.5, 1) < 5, true);
});

Deno.test("overlay readings: a disc that scales with the zoom is read as larger at the larger zoom", () => {
  const sizes = [0.25, 1, 4].map((zoom) =>
    discDiameter(disc(300.5, 200.5, 5.5 * zoom), 300.5, 200.5)
  );
  assertEquals(sizes.every((size, at) => at === 0 || size > (sizes[at - 1] ?? 0)), true);
  assertEquals(Math.abs((sizes[2] ?? 0) - 44) <= 1, true);
});

Deno.test("overlay readings: nothing drawn, a point that is not finite and a full canvas are bounded", () => {
  assertEquals(discDiameter(() => 0, 300, 200), 0);
  for (const bad of NUMERIC_EDGES) {
    if (Number.isFinite(bad)) continue;
    assertEquals(discDiameter(disc(300.5, 200.5, 5), bad, 200), 0);
    assertEquals(ringWidth(ring(100, 4), bad, 50), 0);
    assertEquals(ringWidth(ring(100, 4), 100, bad), 0);
  }
  // A canvas solid everywhere is cut off at the reach, never read for ever.
  assertEquals(discDiameter(() => 255, 300, 200) <= Math.round(2 * READ_REACH * Math.SQRT2), true);
  assertEquals(ringWidth(() => 255, 10, 10), READ_REACH);
});

Deno.test("overlay readings: a ring is counted from the edge pixel to its last pixel", () => {
  assertEquals(ringWidth(ring(100, 4), 100, 50), 4);
  assertEquals(ringWidth(ring(100, 5), 100.4, 50), 5);
  assertEquals(ringWidth(ring(100, 4), 90, 50), 0);
  assertEquals(ringWidth(ring(100, 4), 100, 50) === ringWidth(ring(100, 8), 100, 50), false);
});

Deno.test("overlay readings: a held reading with no tolerance names a pixel of drift", () => {
  const same = [0.25, 1, 4].map((zoom) => ({ zoom, width: 11, height: 11, layout: "" }));
  expectHeldReadings("the handle", same, 0);
  const drift = [{ zoom: 0.25, width: 11, height: 11, layout: "" }, {
    zoom: 4,
    width: 12,
    height: 12,
    layout: "",
  }];
  expectHeldReadings("the handle", drift);
  let thrown: unknown;
  try {
    expectHeldReadings("the handle", drift, 0);
  } catch (error) {
    thrown = error;
  }
  assertEquals(thrown instanceof StoryCheckError, true);
});
