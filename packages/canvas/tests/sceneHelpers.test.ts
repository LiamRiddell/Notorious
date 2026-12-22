/**
 * @module
 * The small functions the scene uses (sceneHelpers.ts): whether rectangles share area, how far a
 * point is inside a block's edge, and the canvas boxes beside an area. Boundary: touching edges,
 * a point on or outside the edge, no ids, a limit of zero. Hostile: numbers that are not finite,
 * ids named like inherited properties.
 */
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { canvasBoxes, distanceInside, sharesArea } from "../src/sceneHelpers.ts";

const BOX = { x: 100, y: 50, w: 200, h: 100 };
const BLOCK = { kind: "sticky", ...BOX };

Deno.test("sharesArea: overlap shares area, touching along an edge does not", () => {
  assertEquals(sharesArea(BOX, { x: 250, y: 100, w: 100, h: 100 }), true);
  assertEquals(sharesArea(BOX, { x: 300, y: 50, w: 10, h: 100 }), false);
  assertEquals(sharesArea(BOX, { x: 100, y: 150, w: 200, h: 10 }), false);
  assertEquals(sharesArea(BOX, BOX), true);
});

Deno.test("distanceInside: from the box's nearest side, at the zoom, never below 0", () => {
  assertEquals(distanceInside(BLOCK, BOX, { x: 110, y: 100 }, 1, false), 10);
  assertEquals(distanceInside(BLOCK, BOX, { x: 200, y: 60 }, 2, false), 20);
  assertEquals(distanceInside(BLOCK, BOX, { x: 100, y: 100 }, 1, false), 0);
  assertEquals(distanceInside(BLOCK, BOX, { x: 50, y: 100 }, 1, false), 0, "outside is not inside");
});

Deno.test("distanceInside: an outlined kind measures from its outline", () => {
  const shape = { kind: "shape", ...BOX };
  const inside = distanceInside(shape, BOX, { x: 200, y: 100 }, 1, true);
  assertEquals(Number.isFinite(inside) && inside >= 0, true);
  const atZoom = distanceInside(shape, BOX, { x: 200, y: 100 }, 3, true);
  assertEquals(Math.abs(atZoom - inside * 3) < 1e-9, true, "scales with the zoom");
});

Deno.test("distanceInside: a point that is no number never throws", () => {
  for (const edge of NUMERIC_EDGES) {
    const answer = distanceInside(BLOCK, BOX, { x: edge, y: edge }, 1, false);
    assertEquals(typeof answer, "number");
  }
});

Deno.test("canvasBoxes: the answered boxes in canvas pixels, in order, at most the limit", () => {
  const boxes = new Map([["a", BOX], ["b", { x: 0, y: 0, w: 10, h: 10 }]]);
  const camera = { x: 100, y: 50, zoom: 2 };
  assertEquals(canvasBoxes(["a", "gone", "b"], (id) => boxes.get(id), camera, 32), [
    { x: 0, y: 0, w: 400, h: 200 },
    { x: -200, y: -100, w: 20, h: 20 },
  ]);
  assertEquals(canvasBoxes(["a", "b"], (id) => boxes.get(id), camera, 1).length, 1);
  assertEquals(canvasBoxes(["a", "b"], (id) => boxes.get(id), camera, 0), []);
  assertEquals(canvasBoxes([], (id) => boxes.get(id), camera, 32), []);
});

Deno.test("canvasBoxes: ids named like inherited properties are plain ids", () => {
  expectPrototypeUntouched(() => {
    const boxes = new Map(PROTOTYPE_WORDS.map((word) => [word, BOX]));
    const found = canvasBoxes(PROTOTYPE_WORDS, (id) => boxes.get(id), { x: 0, y: 0, zoom: 1 }, 99);
    assertEquals(found.length, PROTOTYPE_WORDS.length);
    assertEquals(
      canvasBoxes(["not-a-word"], (id) => boxes.get(id), { x: 0, y: 0, zoom: 1 }, 9),
      [],
    );
  });
});
