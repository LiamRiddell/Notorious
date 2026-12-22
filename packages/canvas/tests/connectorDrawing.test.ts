/**
 * @module
 * How the scene draws connectors (#41, ADR-0083): the zoom their width is worked out at, the
 * lines and caps traced the same way into either layer, and the canvas over the kit's cards
 * drawing each group of lines in board units moved by the camera, clearing when it has nothing to
 * draw.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import { CONNECTOR_WIDTH, connectorPath, drawnWidth } from "@notorious/model/blocks";
import {
  drawLayer,
  type LayerContext,
  lineZoom,
  rectsMeet,
  traceCaps,
  traceLines,
} from "../src/connectorDrawing.ts";

/**
 * A path from one block's right side to another's left side.
 */
function samplePath() {
  return present(
    connectorPath(
      { block: { kind: "note", x: 0, y: 0, w: 200, h: 100 }, anchor: "right" },
      { block: { kind: "note", x: 400, y: 0, w: 200, h: 100 }, anchor: "left" },
      CONNECTOR_WIDTH,
    ),
    "the path",
  );
}

/**
 * A 2D context that records what it is asked to do.
 */
function recordingContext(): LayerContext & { readonly calls: string[] } {
  const calls: string[] = [];
  const record = (name: string) => (...values: unknown[]) => {
    calls.push(`${name}(${values.map(String).join(",")})`);
  };
  return {
    calls,
    setTransform: record("setTransform"),
    clearRect: record("clearRect"),
    beginPath: record("beginPath"),
    stroke: record("stroke"),
    fill: record("fill"),
    moveTo: record("moveTo"),
    lineTo: record("lineTo"),
    closePath: record("closePath"),
    lineWidth: 0,
    globalAlpha: 1,
    lineCap: "round",
    lineJoin: "round",
    strokeStyle: "",
    fillStyle: "",
  };
}

Deno.test("connector drawing: the width follows the zoom far out, in steps, and never close", () => {
  assertEquals(lineZoom(1), 1);
  assertEquals(lineZoom(0.5), 1, "a 2 unit line is a pixel at 50%");
  assertEquals(lineZoom(4), 1);
  const far = lineZoom(0.1);
  assert(far <= 0.1 && far > 0.1 / 2 ** (1 / 8), String(far));
  // Zooming within one step draws the lines at the same width.
  assertEquals(lineZoom(0.1), lineZoom(0.0995));
  assert(drawnWidth(CONNECTOR_WIDTH, far) >= 10, "at least a pixel on screen");
  for (const zoom of NUMERIC_EDGES.filter((value) => !(value > 0) || !Number.isFinite(value))) {
    assertEquals(lineZoom(zoom), 1, String(zoom));
  }
});

Deno.test("connector drawing: lines and closed arrowheads are traced from the path", () => {
  const path = samplePath();
  const context = recordingContext();
  traceLines(context, [path]);
  traceCaps(context, [path], "solid");
  assertEquals(context.calls[0], `moveTo(${path.lineStart.x},${path.lineStart.y})`);
  assertEquals(context.calls[1], `lineTo(${path.lineEnd.x},${path.lineEnd.y})`);
  assertEquals(context.calls[2], `moveTo(${path.end.x},${path.end.y})`);
  assertEquals(context.calls.at(-1), "closePath()");
  assertEquals(context.calls.length, 7, "the line, then the notched head closed");
});

Deno.test("connector drawing: the layer draws in board units moved by the camera", () => {
  const context = recordingContext();
  const camera = { x: 100, y: -50, zoom: 0.5 };
  const group = { paths: [samplePath()], width: 2, color: "rgba(1, 2, 3, 1)", opacity: 1 };
  const frame = { camera, groups: [group], board: "#ffffff" };
  drawLayer(context, frame, { width: 800, height: 600, resolution: 2 });
  assertEquals(context.calls.slice(0, 3), [
    "setTransform(1,0,0,1,0,0)",
    "clearRect(0,0,1600,1200)",
    "setTransform(1,0,0,1,-100,50)",
  ]);
  assertEquals([context.lineWidth, context.strokeStyle, context.fillStyle], [
    2,
    "rgba(1, 2, 3, 1)",
    "rgba(1, 2, 3, 1)",
  ]);
  assertEquals(context.lineCap, "butt");
  assert(context.calls.includes("stroke()") && context.calls.includes("fill()"));
  // Nothing to draw clears the canvas and draws nothing.
  const empty = recordingContext();
  drawLayer(empty, { ...frame, groups: [{ ...group, paths: [] }] }, {
    width: 800,
    height: 600,
    resolution: 1,
  });
  assertEquals(empty.calls, ["setTransform(1,0,0,1,0,0)", "clearRect(0,0,800,600)"]);
});

Deno.test("connector drawing: a path is drawn when its bounds meet the screen", () => {
  const view = { x: 0, y: 0, w: 100, h: 100 };
  assert(rectsMeet({ x: 50, y: 50, w: 200, h: 0 }, view), "a level line crossing it");
  assert(rectsMeet({ x: 100, y: 100, w: 10, h: 10 }, view), "touching its corner");
  assert(!rectsMeet({ x: 101, y: 0, w: 10, h: 10 }, view));
  assert(!rectsMeet({ x: -20, y: 0, w: 10, h: 10 }, view));
});
