import { assert, assertAlmostEquals, assertEquals, assertThrows } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import {
  arcToCubics,
  intoKitBox,
  MAX_PATH_DATA,
  pathTokens,
  readPathData,
  writePathData,
} from "../iconPathData.ts";

/**
 * The point a cubic curve reaches `along` its length, from 0 to 1.
 */
function cubicAt(
  from: readonly [number, number],
  curve: readonly number[],
  along: number,
): [number, number] {
  const [ax = 0, ay = 0, bx = 0, by = 0, x = 0, y = 0] = curve;
  const rest = 1 - along;
  const [w0, w1, w2, w3] = [
    rest ** 3,
    3 * rest * rest * along,
    3 * rest * along * along,
    along ** 3,
  ];
  return [w0 * from[0] + w1 * ax + w2 * bx + w3 * x, w0 * from[1] + w1 * ay + w2 * by + w3 * y];
}

Deno.test("icon path data: reads every command, relative and absolute, into absolute points", () => {
  const commands = readPathData("M10 10h5v5l-5 0zm2 2c1 1 2 2 3 3s1 1 2 2q1 1 2 2t2 2");
  assertEquals(commands.map((command) => command.kind).join(""), "MLLLZMCCQQ");
  assertEquals(commands[1]?.points, [15, 10]);
  assertEquals(commands[2]?.points, [15, 15]);
  // After a close the pen is back at the start, so the relative move starts there.
  assertEquals(commands[5]?.points, [12, 12]);
  // The smooth curve mirrors the last control point.
  assertEquals(commands[7]?.points.slice(0, 2), [16, 16]);
  assertEquals(commands[9]?.points.slice(0, 2), [20, 20]);
});

Deno.test("icon path data: a move's later pairs are lines, as SVG reads them", () => {
  const commands = readPathData("M0 0 10 0 10 10z");
  assertEquals(commands.map((command) => command.kind).join(""), "MLLZ");
});

Deno.test("icon path data: an arc becomes cubics that stay on its circle", () => {
  // A half circle of radius 8 from (0, 0) to (16, 0), sweeping clockwise.
  const curves = arcToCubics(0, 0, [8, 8, 0, 0, 1, 16, 0]);
  assertEquals(curves.length, 2);
  let from: [number, number] = [0, 0];
  for (const curve of curves) {
    for (const along of [0.25, 0.5, 0.75]) {
      const [x, y] = cubicAt(from, curve, along);
      assertAlmostEquals(Math.hypot(x - 8, y), 8, 0.01);
    }
    from = [curve[4] ?? 0, curve[5] ?? 0];
  }
  assertAlmostEquals(from[0], 16, 1e-9);
  assertAlmostEquals(from[1], 0, 1e-9);
});

Deno.test("icon path data: boundary arcs: no radius is a line, the same point is nothing", () => {
  assertEquals(arcToCubics(0, 0, [0, 8, 0, 0, 1, 16, 0]), [[0, 0, 16, 0, 16, 0]]);
  assertEquals(arcToCubics(4, 4, [8, 8, 0, 0, 1, 4, 4]), []);
  // A radius too small to reach is scaled up, so the arc still ends where it says.
  const curves = arcToCubics(0, 0, [1, 1, 0, 0, 1, 100, 0]);
  assertAlmostEquals(curves.at(-1)?.[4] ?? 0, 100, 1e-6);
});

Deno.test("icon path data: arc flags written with nothing between them are read", () => {
  assertEquals(pathTokens("a8 8 0 01 16 16")[0]?.values, [8, 8, 0, 0, 1, 16, 16]);
  assertEquals(pathTokens("M1.5.5")[0]?.values, [1.5, 0.5]);
  assertEquals(pathTokens("M1e2-3")[0]?.values, [100, -3]);
});

Deno.test("icon path data: moves into the kit's box and writes whole relative units", () => {
  const moved = intoKitBox(readPathData("M32,32H224V224H32Z"), 256);
  assertEquals(moved[0]?.points, [120, -840]);
  assertEquals(writePathData(moved), "M120-840h720v720h-720z");
});

Deno.test("icon path data: rounding never adds up along a path", () => {
  // Thirds round each way; each point is rounded absolute, so the end lands on its own rounding.
  const commands = readPathData(`M0 0${" l0.4 0".repeat(30)}`);
  const written = writePathData(commands);
  const ends = readPathData(written);
  assertEquals(ends.at(-1)?.points, [12, 0]);
});

Deno.test("icon path data: hostile: refuses data that is not path data", () => {
  const bad = [
    "",
    "10 10",
    "M0",
    "M0 0 1",
    "Z1",
    "M0 0 L1 1 X",
    "M0 0<script>",
    "url(javascript:alert(1))",
    "M1e999 0",
    "M0 0".repeat(MAX_PATH_DATA),
    ...TEXT_EDGES.filter((text) => text !== ""),
  ];
  for (const data of bad) {
    assertThrows(() => readPathData(data), Error, undefined, data.slice(0, 30));
  }
  assertThrows(() => intoKitBox([], 0), Error);
  assertThrows(() => intoKitBox([], Number.NaN), Error);
  assert(writePathData([]) === "");
});
