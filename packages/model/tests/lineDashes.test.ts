/**
 * @module
 * Dashed and dotted lines (#96, ADR-0100): the pattern from the width, the runs on zero, short and
 * very long lines, the rhythm carried round a corner, and widths and points that are no numbers.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { dashPattern, lineRuns as flatRuns, MAX_RUNS, runPairs } from "../src/blocks/lineDashes.ts";

/**
 * The runs as pairs of points.
 */
function lineRuns(...args: Parameters<typeof flatRuns>) {
  return runPairs(flatRuns(...args));
}
import { pathBetween } from "../src/blocks/connectorPath.ts";

/**
 * How long a run is.
 */
function runLength([from, to]: readonly [{ x: number; y: number }, { x: number; y: number }]) {
  return Math.hypot(to.x - from.x, to.y - from.y);
}

Deno.test("line dashes: a dash four widths with two between, a dot with two widths clear", () => {
  assertEquals(dashPattern("solid", 4), null);
  assertEquals(dashPattern("dashed", 4), { on: 16, off: 8 });
  const dot = dashPattern("dotted", 4);
  assert(dot !== null && dot.on < 0.01 && dot.off === 12, "a dot, then three widths to the next");
});

Deno.test("line dashes: a solid line is one run, a dashed one its dashes from the start", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  assertEquals(lineRuns(line, 2, "solid"), [[{ x: 0, y: 0 }, { x: 100, y: 0 }]]);
  const dashes = lineRuns(line, 2, "dashed");
  // 8 on, 4 off: dashes at 0, 12, 24, …, 96 (the last cut at 100).
  assertEquals(dashes.length, 9);
  assertEquals(dashes[0], [{ x: 0, y: 0 }, { x: 8, y: 0 }]);
  assertEquals(dashes[1]?.[0], { x: 12, y: 0 });
  assertAlmostEquals(runLength(dashes.at(-1) ?? [{ x: 0, y: 0 }, { x: 0, y: 0 }]), 4);
  const dots = lineRuns(line, 2, "dotted");
  assertEquals(dots.length, 17, "a dot every six units");
});

Deno.test("line dashes: zero and short lines", () => {
  assertEquals(lineRuns([{ x: 5, y: 5 }, { x: 5, y: 5 }], 2, "dashed"), [], "no length, no runs");
  assertEquals(lineRuns([{ x: 0, y: 0 }], 2, "dashed"), [], "one point, no runs");
  assertEquals(lineRuns([], 2, "dotted"), []);
  // Shorter than one dash: the line is one dash, as long as it is.
  const short = lineRuns([{ x: 0, y: 0 }, { x: 3, y: 0 }], 2, "dashed");
  assertEquals(short, [[{ x: 0, y: 0 }, { x: 3, y: 0 }]]);
});

Deno.test("line dashes: a very long line is never cut into more than MAX_RUNS", () => {
  const far = [{ x: -1e9, y: 0 }, { x: 1e9, y: 0 }];
  for (const stroke of ["dashed", "dotted"] as const) {
    const runs = lineRuns(far, 1, stroke);
    assert(runs.length <= MAX_RUNS + 1, `${stroke}: ${runs.length} runs`);
    assert(runs.length > MAX_RUNS / 2, `${stroke}: still a dashed line`);
  }
});

Deno.test("line dashes: the rhythm carries round a corner without starting again", () => {
  // 10 along, then 10 down: a dash of 8, a gap of 4 ending 2 down, then a dash from 2 to 10 down.
  const bent = lineRuns([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 2, "dashed");
  assertEquals(bent[0], [{ x: 0, y: 0 }, { x: 8, y: 0 }]);
  assertEquals(bent[1], [{ x: 10, y: 2 }, { x: 10, y: 10 }]);
  // A dash across the corner is cut in two at it.
  const across = lineRuns([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 10 }], 2, "dashed");
  assertEquals(across[0], [{ x: 0, y: 0 }, { x: 4, y: 0 }]);
  assertEquals(across[1], [{ x: 4, y: 0 }, { x: 4, y: 4 }]);
});

Deno.test("hostile: widths and points that are no numbers draw nothing and never hang", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  for (const width of NUMERIC_EDGES.filter((value) => !(value > 0) || !Number.isFinite(value))) {
    assertEquals(lineRuns(line, width, "dashed"), [], String(width));
  }
  // A width so small its dots underflow draws the line whole.
  assertEquals(lineRuns(line, 1e-320, "dotted").length, 1);
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(lineRuns([{ x: 0, y: 0 }, { x: value, y: 0 }], 2, "dashed"), [], String(value));
  }
});

Deno.test("line dashes: a connector's path carries its runs, inside its caps", () => {
  const path = pathBetween({ x: 0, y: 0 }, { x: 200, y: 0 }, 2, {
    startCap: "none",
    endCap: "stealth",
    stroke: "dashed",
  });
  assert(path !== null);
  assert(path.runs !== null && path.runs.length > 4, "dashed");
  assert(
    runPairs(path.runs).every(([, to]) => to.x <= path.lineEnd.x + 1e-9),
    "the dashes stop at the cap",
  );
  const solid = pathBetween({ x: 0, y: 0 }, { x: 200, y: 0 }, 2);
  assert(solid !== null);
  assertEquals(solid.runs, null, "a solid line is drawn whole");
});
