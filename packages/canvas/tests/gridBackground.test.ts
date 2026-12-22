/**
 * @module
 * Tests for the board's grid background (../src/gridBackground.ts, #149, #183): the two levels
 * drawn at each zoom and the finer one's fade, the step blocks snap to, dots and lines at each
 * level, the first cell placed within one cell of the corner, and a camera that cannot be drawn
 * drawing no grid.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  GRID_LEVELS,
  GRID_STYLES,
  gridBackground,
  gridColor,
  gridLevels,
  gridSpacing,
  isGridStyle,
} from "../src/gridBackground.ts";

/**
 * The background that draws no grid.
 */
const NONE = { image: "none", size: "auto", position: "0px 0px" };

/**
 * The two levels at a zoom, as [step, alpha] pairs, finer first; or null.
 */
function levelsAt(zoom: number): [number, number][] | null {
  const levels = gridLevels(zoom);
  if (levels === null) return null;
  const pairs: [number, number][] = [[levels.fine.step, levels.fine.alpha]];
  if (levels.coarse !== null) pairs.push([levels.coarse.step, levels.coarse.alpha]);
  return pairs;
}

Deno.test("grid levels: the finest level 12 px apart or more, and the next coarser", () => {
  assertEquals(GRID_LEVELS, [20, 100, 500, 2_500, 12_500]);
  // 1%: 2,500 is 25 px apart, full, under 12,500.
  assertEquals(levelsAt(0.01), [[2_500, 1], [12_500, 1]]);
  // 5%: 500 is 25 px apart.
  assertEquals(levelsAt(0.05), [[500, 1], [2_500, 1]]);
  // 10%: 100 is only 10 px apart, so 500 (50 px) is the finer.
  assertEquals(levelsAt(0.1), [[500, 1], [2_500, 1]]);
  // 33%: 100 is 33 px apart.
  assertEquals(levelsAt(0.33), [[100, 1], [500, 1]]);
  // 100%: 20 px, two thirds of the way from 12 to 24 px.
  const at100 = levelsAt(1) ?? [];
  assertEquals(at100[0]?.[0], 20);
  assertAlmostEquals(at100[0]?.[1] ?? 0, 8 / 12);
  assertEquals(at100[1], [100, 1]);
  // 400%: 20 is 80 px apart.
  assertEquals(levelsAt(4), [[20, 1], [100, 1]]);
  for (const zoom of [Number.NaN, 0, -1, Number.POSITIVE_INFINITY]) {
    assertEquals(gridLevels(zoom), null, `zoom ${zoom}`);
  }
});

Deno.test("grid levels: zooming never pops, the finer level fading out as it is swapped", () => {
  // Just above and below the zoom where 20 units are 12 px: the finer level goes from nothing
  // at 20 to full at 100, with the 100 level drawn on both sides of the swap.
  const above = gridLevels(12 / 20 + 1e-9);
  const below = gridLevels(12 / 20 - 1e-9);
  assertEquals(above?.fine.step, 20);
  assertAlmostEquals(above?.fine.alpha ?? 1, 0, 1e-6);
  assertEquals(above?.coarse?.step, 100);
  assertEquals(below?.fine.step, 100);
  assertEquals(below?.fine.alpha, 1);
});

Deno.test("grid levels: from 1% to 400% some level is always drawn", () => {
  for (let i = 0; i <= 200; i++) {
    const zoom = 0.01 * Math.pow(400, i / 200);
    const grid = gridBackground("dots", { x: 0, y: 0, zoom });
    assert(grid.image !== "none", `zoom ${zoom}`);
  }
});

Deno.test("grid spacing: blocks snap to the finest level drawn", () => {
  assertEquals(gridSpacing(1), 20);
  assertEquals(gridSpacing(4), 20);
  assertEquals(gridSpacing(0.25), 100);
  assertEquals(gridSpacing(0.01), 2_500);
  for (const zoom of NUMERIC_EDGES.filter((value) => !(Number.isFinite(value) && value > 0))) {
    assertEquals(gridSpacing(zoom), 20, `zoom ${zoom}`);
  }
});

Deno.test("grid background: dots 1.5 px on the crossings, the fading level mixed with transparency", () => {
  const grid = gridBackground("dots", { x: 0, y: 0, zoom: 1 });
  // The coarser level first (on top), then the finer at two thirds.
  assertEquals(grid.size, "100px 100px, 20px 20px");
  // Each dot sits in the middle of a cell placed half a cell back: on the crossing at 0.
  assertEquals(grid.position, "50px 50px, 10px 10px");
  assert(grid.image.includes("0.75px"), grid.image);
  assert(grid.image.includes("color-mix(in srgb, var(--canvas-dot) 66.7%, transparent)"));
  // At 400% both levels are full, so neither is mixed.
  assert(!gridBackground("dots", { x: 0, y: 0, zoom: 4 }).image.includes("color-mix"));
});

Deno.test("grid background: lines are two layers a level, the coarser 1.5 times as strong", () => {
  const grid = gridBackground("lines", { x: 0, y: 0, zoom: 4 });
  assertEquals(grid.size, "400px 400px, 400px 400px, 80px 80px, 80px 80px");
  assertEquals((grid.image.match(/linear-gradient/g) ?? []).length, 4);
  // The finer at two thirds of the coarser's strength.
  assert(grid.image.includes("color-mix(in srgb, var(--canvas-dot) 66.7%, transparent)"));
  assert(grid.image.startsWith("linear-gradient(to right, var(--canvas-dot) 1px"));
});

Deno.test("grid background: none, and a level at no strength, draw nothing", () => {
  assertEquals(gridBackground("none", { x: 3, y: 4, zoom: 1 }), NONE);
  // At 60% the 20 level is exactly 12 px apart, at no strength: only the 100 level is drawn.
  const grid = gridBackground("dots", { x: 0, y: 0, zoom: 0.6 });
  assertEquals(grid.size.split(", ").length, 1);
});

Deno.test("grid background: far from the origin the first cell stays within one cell", () => {
  for (const x of [1e7, -1e7, 123456.789, 1e15]) {
    const grid = gridBackground("lines", { x, y: x, zoom: 0.37 });
    for (const [index, size] of grid.size.split(", ").entries()) {
      const cell = Number.parseFloat(size);
      const offset = Number.parseFloat(grid.position.split(", ")[index] ?? "");
      assert(offset >= 0 && offset < cell + 1e-6, `${x} gives ${grid.position}`);
    }
  }
});

Deno.test("grid background: a camera that cannot be drawn draws no grid", () => {
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value) && value > 0) continue;
    assertEquals(gridBackground("dots", { x: 0, y: 0, zoom: value }), NONE, `zoom ${value}`);
  }
  for (const value of NUMERIC_EDGES.filter((number) => !Number.isFinite(number))) {
    assertEquals(gridBackground("lines", { x: value, y: 0, zoom: 1 }), NONE, `x ${value}`);
  }
  // A style that is not one of the three draws nothing rather than a broken image.
  for (const word of [...PROTOTYPE_WORDS, "Dots", "grid", ""]) {
    assertEquals(
      Reflect.apply(gridBackground, undefined, [word, { x: 0, y: 0, zoom: 1 }]),
      NONE,
      word,
    );
  }
});

Deno.test("grid background: the styles, and gray text in forced colors", () => {
  assertEquals(GRID_STYLES, ["dots", "lines", "none"]);
  for (const style of GRID_STYLES) assert(isGridStyle(style));
  for (const word of [...PROTOTYPE_WORDS, "Lines", " dots", 1, null]) {
    assertEquals(isGridStyle(word), false, String(word));
  }
  assertEquals(gridColor(true), "GrayText");
  assertEquals(gridColor(false), "var(--canvas-dot)");
  assert(gridBackground("dots", { x: 0, y: 0, zoom: 4 }, "GrayText").image.includes("GrayText"));
});

Deno.test("grid background: working out a frame's grid costs well under 0.2 ms", () => {
  // The issue's budget is 0.2 ms a frame for the grid; this is the JavaScript part of it, at
  // 2,000 zooms and places across the levels.
  const started = performance.now();
  for (let i = 0; i < 2_000; i++) {
    const zoom = 0.01 * Math.pow(400, (i % 200) / 200);
    gridBackground(i % 2 === 0 ? "dots" : "lines", { x: i * 13.7, y: -i * 7.1, zoom });
  }
  const each = (performance.now() - started) / 2_000;
  assert(each < 0.2, `${each} ms a frame`);
});
