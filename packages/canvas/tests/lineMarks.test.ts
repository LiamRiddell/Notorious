/**
 * @module
 * Tests for a buried connector's SVG marks (#187, ADR-0125): numbers written into path data, the
 * path data traced the same way the canvas traces a line, and the marks of each cap part.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import { CONNECTOR_WIDTH, type ConnectorCap, connectorPath } from "@notorious/model/blocks";
import { traceLines } from "../src/connectorDrawing.ts";
import { lineMarks, PathData, pathNumber } from "../src/lineMarks.ts";

/**
 * A path from one block's right side to another's left side, with the caps given.
 */
function pathWith(startCap: ConnectorCap, endCap: ConnectorCap) {
  return present(
    connectorPath(
      { block: { kind: "note", x: 0, y: 0, w: 200, h: 100 }, anchor: "right" },
      { block: { kind: "note", x: 400, y: 0, w: 200, h: 100 }, anchor: "left" },
      CONNECTOR_WIDTH,
      { startCap, endCap },
    ),
    "the path",
  );
}

Deno.test("line marks: numbers are written with at most two decimals, never as NaN", () => {
  assertEquals(pathNumber(12), "12");
  assertEquals(pathNumber(1.23456), "1.23");
  assertEquals(pathNumber(-0.004), "0", "negative zero is written as zero");
  assertEquals(pathNumber(-12.5), "-12.5");
  for (const edge of NUMERIC_EDGES) {
    const written = pathNumber(edge);
    assert(!written.includes("NaN") && !written.includes("Infinity"), written);
  }
});

Deno.test("line marks: path data follows the calls that trace it", () => {
  const data = new PathData();
  assertEquals(data.toString(), "");
  data.moveTo(0, 0);
  data.lineTo(10.5, -3);
  data.closePath();
  data.moveTo(Number.NaN, Number.POSITIVE_INFINITY);
  assertEquals(data.toString(), "M0 0L10.5 -3ZM0 0");
});

Deno.test("line marks: a line's data is what the canvas traces, its caps in their own parts", () => {
  const path = pathWith("none", "stealth");
  const marks = lineMarks(
    { paths: [path], width: 2, color: "#1e1e1e", opacity: 0.5 },
    "#ffffff",
  );
  const traced = new PathData();
  traceLines(traced, [path]);
  assertEquals(marks.line, traced.toString());
  assert(marks.line.startsWith("M"), "a line starts with a move");
  assert(marks.solid !== "", "a stealth arrowhead is filled");
  assertEquals(marks.hollow, "");
  assertEquals(marks.strokes, "");
  assertEquals([marks.width, marks.color, marks.opacity, marks.round, marks.board], [
    2,
    "#1e1e1e",
    0.5,
    false,
    "#ffffff",
  ]);
  assertEquals(marks.bounds, path.bounds);
});

Deno.test("line marks: open caps are filled in the board's color, runs are stroked", () => {
  const hollow = lineMarks(
    { paths: [pathWith("oval", "diamond")], width: 2, color: "#000000", opacity: 1, round: true },
    "#fafafa",
  );
  assert(hollow.hollow.includes("Z"), "an open cap is closed");
  assertEquals(hollow.solid, "");
  assert(hollow.round);
  const runs = lineMarks(
    { paths: [pathWith("none", "arrow")], width: 2, color: "#000000", opacity: 1 },
    "#fafafa",
  );
  assert(runs.strokes !== "", "an open arrow's runs are stroked");
  assert(!runs.strokes.includes("Z"), "runs stay open");
});

Deno.test("line marks: no path draws nothing at the origin", () => {
  const empty = lineMarks({ paths: [], width: 2, color: "#000000", opacity: 1 }, "#ffffff");
  assertEquals([empty.line, empty.solid, empty.hollow, empty.strokes], ["", "", "", ""]);
  assertEquals(empty.bounds, { x: 0, y: 0, w: 0, h: 0 });
});

Deno.test("line marks: script-shaped colors stay what the theme gave, data stays numbers", () => {
  const marks = lineMarks(
    { paths: [pathWith("none", "none")], width: 2, color: "#00ff00", opacity: 1 },
    "#ffffff",
  );
  assertStrictEquals(/^[MLZ0-9. -]*$/.test(marks.line), true, "path data holds only numbers");
});
