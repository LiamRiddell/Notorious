/**
 * The SVG path of the true curves (arcPaths.ts, #1825): an ellipse is arc commands and no line, a
 * rounded rectangle has four arcs between four lines, and every other outline keeps its polygon.
 * Hostile: sizes and radii that are no number, zero, negative or infinite give a safe path.
 */
import { assert, assertEquals } from "@std/assert";
import { ellipsePath, roundedRectanglePath } from "../src/blocks/arcPaths.ts";
import { shapeOutline } from "../src/blocks/shapeGeometry.ts";

/**
 * How many times SVG path command `letter` appears in `path`.
 */
function count(path: string, letter: string): number {
  return [...path].filter((character) => character === letter).length;
}

Deno.test("arc paths: an oval is two arcs and no line, whatever its size", () => {
  for (const [w, h] of [[200, 100], [1_000, 1_000], [3, 3]] as const) {
    const path = shapeOutline("circle", w, h).path;
    assertEquals(count(path, "A"), 2, path);
    assertEquals(count(path, "L"), 0, path);
    assert(path.startsWith("M0 ") && path.endsWith("Z"), path);
  }
  assertEquals(shapeOutline("circle", 200, 100).path, ellipsePath(200, 100));
});

Deno.test("arc paths: a rounded rectangle has four arcs between four lines, a square one is the polygon's path", () => {
  const rounded = shapeOutline("round_rectangle", 200, 100, 12).path;
  assertEquals(count(rounded, "A"), 4, rounded);
  assertEquals(count(rounded, "L"), 4, rounded);
  assertEquals(shapeOutline("rectangle", 200, 100, 12).path, roundedRectanglePath(200, 100, 12));
  const square = shapeOutline("rectangle", 200, 100, 0).path;
  assertEquals(count(square, "A"), 0, square);
});

Deno.test("arc paths: every other outline keeps its polygon path", () => {
  for (const shape of ["triangle", "rhombus", "star", "parallelogram", "right_arrow"] as const) {
    const path = shapeOutline(shape, 200, 100).path;
    assertEquals(count(path, "A"), 0, `${shape}: ${path}`);
    assert(count(path, "L") > 1, shape);
  }
});

Deno.test("arc paths: a corner is held to half the shorter side", () => {
  const path = roundedRectanglePath(100, 40, 500);
  // Held to 20, the arcs are 20 by 20.
  assert(path.includes("A20 20 0 0 1"), path);
});

Deno.test("arc paths: hostile: sizes and radii that are no number draw nothing, or the plain rectangle", () => {
  for (const size of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(ellipsePath(size, 100), "", String(size));
    assertEquals(roundedRectanglePath(100, size, 10), "", String(size));
  }
  for (const radius of [0, -3, Number.NaN, Number.POSITIVE_INFINITY]) {
    const path = roundedRectanglePath(100, 50, radius);
    assertEquals(count(path, "A"), 0, String(radius));
    assert(!path.includes("NaN") && !path.includes("Infinity"), path);
  }
  // The outline of a hostile size is the 1 by 1 the geometry falls back to, not a broken path.
  assert(!shapeOutline("circle", Number.NaN, -1).path.includes("NaN"));
});
