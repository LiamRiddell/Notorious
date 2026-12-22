import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { connectorPath } from "@notorious/model/blocks";
import {
  boundsOfPaths,
  ConnectorStrokes,
  CULL_MARGIN,
  cullArea,
  type StrokeLook,
  TILE,
} from "../src/connectorStrokes.ts";

/**
 * A straight path from `x`, `y` running `length` units to the right.
 */
function line(x: number, y: number, length = 300) {
  const path = connectorPath({ point: { x, y } }, { point: { x: x + length, y } }, 2);
  if (path === null) throw new Error("no path");
  return path;
}

const LOOK: StrokeLook = { width: 2, pixel: false, arrows: true, color: 0x333333 };

/**
 * A view of 1,000 by 800 board units at `x`, `y`.
 */
function view(x: number, y: number) {
  return { x, y, w: 1000, h: 800 };
}

Deno.test("cull area: the view grown by the margin in screen pixels", () => {
  assertEquals(cullArea(view(0, 0), 1), {
    x: -CULL_MARGIN,
    y: -CULL_MARGIN,
    w: 1000 + 2 * CULL_MARGIN,
    h: 800 + 2 * CULL_MARGIN,
  });
  // Far out a screen pixel covers many board units.
  assertEquals(cullArea(view(0, 0), 0.01).x, -CULL_MARGIN * 100);
  // A zoom that is not a number above zero grows nothing.
  for (const zoom of [0, -0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(cullArea(view(5, 5), zoom), view(5, 5), String(zoom));
  }
});

Deno.test("bounds of paths: the rectangle every path covers, passing over ones not a number", () => {
  assertEquals(boundsOfPaths([]), null);
  const one = line(0, 0);
  assertEquals(boundsOfPaths([one]), one.bounds);
  const both = boundsOfPaths([line(0, 0), line(-500, 900, 100)]);
  assert(both !== null && both.x <= -500 && both.x + both.w >= 300 && both.y + both.h >= 900);
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isFinite(edge))) {
    const broken = { ...one, bounds: { ...one.bounds, x: value } };
    assertEquals(boundsOfPaths([broken]), null, String(value));
    assertEquals(boundsOfPaths([broken, one]), one.bounds, String(value));
  }
});

Deno.test("connector culling: only the tiles meeting the view are shown", () => {
  const strokes = new ConnectorStrokes();
  for (let at = 0; at < 10; at++) strokes.set(`c${at}`, line(at * TILE, 0));
  strokes.cull(view(-100, -100));
  strokes.paint(LOOK);
  assertEquals(strokes.tiles, 10);
  assertEquals(strokes.shown, 1);
  // A pan to the fifth tile shows it alone; no view shows every tile.
  strokes.cull(view(TILE * 5, -100));
  assertEquals(strokes.shown, 1);
  strokes.cull(null);
  assertEquals(strokes.shown, 10);
});

Deno.test("connector culling: a line crossing the view with both ends off screen is shown", () => {
  const strokes = new ConnectorStrokes();
  // Starts two tiles to the left and ends two to the right of a view in between.
  strokes.set("across", line(-TILE * 2, 400, TILE * 5));
  strokes.cull(view(100, 0));
  strokes.paint(LOOK);
  assertEquals(strokes.shown, 1);
  strokes.cull(view(100, 2000));
  assertEquals(strokes.shown, 0);
});

Deno.test("connector culling: a hidden tile draws nothing until it is shown", () => {
  const strokes = new ConnectorStrokes();
  strokes.set("here", line(0, 0));
  strokes.set("there", line(TILE * 8, 0));
  strokes.cull(view(0, -100));
  strokes.paint(LOOK);
  assertEquals(strokes.redrawn, 1);
  // A new zoom restyles both; only the one on screen draws again now.
  strokes.paint({ ...LOOK, width: 3 });
  assertEquals(strokes.redrawn, 2);
  // Panned to, the other catches up on the zoom it missed, in the same frame.
  strokes.cull(view(TILE * 8, -100));
  strokes.paint({ ...LOOK, width: 3 });
  assertEquals(strokes.redrawn, 3);
  assertEquals(strokes.shown, 1);
  // Nothing changed: nothing draws again.
  strokes.paint({ ...LOOK, width: 3 });
  assertEquals(strokes.redrawn, 3);
});

Deno.test("connector culling: a connector a patch adds shows, and one it removes goes", () => {
  const strokes = new ConnectorStrokes();
  strokes.cull(view(0, -100));
  strokes.paint(LOOK);
  assertEquals(strokes.shown, 0);
  strokes.set("added", line(100, 100));
  strokes.paint(LOOK);
  assertEquals(strokes.shown, 1);
  strokes.set("added", null);
  strokes.paint(LOOK);
  assertEquals(strokes.tiles, 0);
  assertEquals(strokes.shown, 0);
  // A connector moved off screen by a patch hides its tile; moved back, it shows again.
  strokes.set("moved", line(100, 100));
  strokes.paint(LOOK);
  strokes.set("moved", line(100, TILE * 3));
  strokes.paint(LOOK);
  assertEquals(strokes.shown, 0);
  strokes.set("moved", line(100, 100));
  strokes.paint(LOOK);
  assertEquals(strokes.shown, 1);
});

Deno.test("connector culling: a path that is not a number never shows, nor throws", async () => {
  await expectPrototypeUntouched(() => {
    const strokes = new ConnectorStrokes();
    const one = line(0, 0);
    NUMERIC_EDGES.forEach((value, at) => {
      strokes.set(`n${at}`, { ...one, bounds: { ...one.bounds, x: value, w: value } });
    });
    for (const word of PROTOTYPE_WORDS) strokes.set(word, line(TILE * 3, TILE * 3));
    strokes.cull(view(TILE * 3, TILE * 3));
    strokes.paint(LOOK);
    assertEquals(strokes.shown, 1);
    strokes.cull({ x: Number.NaN, y: 0, w: 10, h: 10 });
    assertEquals(strokes.shown, 0);
    strokes.keepOnly(new Set());
    strokes.paint(LOOK);
    assertEquals(strokes.tiles, 0);
  });
});
