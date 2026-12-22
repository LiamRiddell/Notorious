/**
 * @module
 * The view follows a block carried to the board's edge (#1739): nothing in the middle, a pan toward
 * an edge within 48 pixels, faster nearer it, both axes in a corner, a frame's distance from its
 * time, and the command that makes it. Hostile: points and times that are no numbers, a board that
 * is not a rectangle, a board narrower than two bands, a frame that came very late.
 */
import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  EDGE_BAND,
  EDGE_SPEED,
  edgePanCall,
  edgePanDistance,
  edgePanVelocity,
  LONGEST_FRAME_MS,
} from "../src/railEdgePan.ts";

const BOARD = { left: 0, right: 1000, top: 0, bottom: 800 };

Deno.test("edge pan: the middle of the board pans nothing", () => {
  assertEquals(edgePanVelocity({ x: 500, y: 400 }, BOARD), { x: 0, y: 0 });
  // Just inside the band's inner side is still nothing.
  assertEquals(edgePanVelocity({ x: EDGE_BAND, y: 400 }, BOARD), { x: -0, y: 0 });
});

Deno.test("edge pan: the edge pans at the full speed toward it, the band's middle at half", () => {
  assertEquals(edgePanVelocity({ x: 1000, y: 400 }, BOARD), { x: EDGE_SPEED, y: 0 });
  assertEquals(edgePanVelocity({ x: 0, y: 400 }, BOARD), { x: -EDGE_SPEED, y: 0 });
  assertEquals(edgePanVelocity({ x: 500, y: 0 }, BOARD), { x: 0, y: -EDGE_SPEED });
  assertEquals(edgePanVelocity({ x: 500, y: 800 }, BOARD), { x: 0, y: EDGE_SPEED });
  assertEquals(edgePanVelocity({ x: 1000 - EDGE_BAND / 2, y: 400 }, BOARD).x, EDGE_SPEED / 2);
});

Deno.test("edge pan: a corner pans along both axes", () => {
  assertEquals(edgePanVelocity({ x: 1000, y: 800 }, BOARD), { x: EDGE_SPEED, y: EDGE_SPEED });
  assertEquals(edgePanVelocity({ x: 0, y: 0 }, BOARD), { x: -EDGE_SPEED, y: -EDGE_SPEED });
});

Deno.test("edge pan: a pointer past the edge pans no faster than at the edge", () => {
  assertEquals(edgePanVelocity({ x: 5000, y: 400 }, BOARD).x, EDGE_SPEED);
  assertEquals(edgePanVelocity({ x: -5000, y: 400 }, BOARD).x, -EDGE_SPEED);
});

Deno.test("edge pan: a board narrower than two bands gives each edge half its width", () => {
  const narrow = { left: 0, right: 40, top: 0, bottom: 800 };
  assertEquals(edgePanVelocity({ x: 20, y: 400 }, narrow).x, 0);
  assertEquals(edgePanVelocity({ x: 40, y: 400 }, narrow).x, EDGE_SPEED);
  assertEquals(edgePanVelocity({ x: 0, y: 400 }, narrow).x, -EDGE_SPEED);
  assertEquals(edgePanVelocity({ x: 5, y: 5 }, { left: 5, right: 5, top: 0, bottom: 0 }), {
    x: 0,
    y: 0,
  });
});

Deno.test("edge pan: a point or a board that is no number pans nothing", () => {
  for (const edge of NUMERIC_EDGES) {
    if (Number.isFinite(edge)) continue;
    assertEquals(edgePanVelocity({ x: edge, y: 0 }, BOARD), { x: 0, y: 0 });
    assertEquals(edgePanVelocity({ x: 0, y: edge }, BOARD), { x: 0, y: 0 });
    assertEquals(edgePanVelocity({ x: 0, y: 0 }, { ...BOARD, right: edge }), { x: 0, y: 0 });
  }
  // A board turned inside out (its end before its start) has no band.
  assertEquals(edgePanVelocity({ x: 50, y: 50 }, { left: 100, right: 0, top: 100, bottom: 0 }), {
    x: 0,
    y: 0,
  });
});

Deno.test("edge pan: a frame's distance is its time at the velocity", () => {
  assertEquals(edgePanDistance({ x: 960, y: -480 }, 10), { x: 9.6, y: -4.8 });
  assertEquals(edgePanDistance({ x: 0, y: 0 }, 16), { x: 0, y: 0 });
});

Deno.test("edge pan: a late frame counts for no more than the longest, and no time is no pan", () => {
  const late = edgePanDistance({ x: 1000, y: 0 }, 5_000);
  assertEquals(late.x, 1000 * (LONGEST_FRAME_MS / 1000));
  for (const edge of NUMERIC_EDGES) {
    if (edge > 0 && Number.isFinite(edge)) continue;
    assertEquals(edgePanDistance({ x: 1000, y: 1000 }, edge), { x: 0, y: 0 });
  }
});

Deno.test("edge pan: the call is the view's own pan in pixels, and none for no distance", () => {
  assertEquals(edgePanCall({ x: 12, y: -3 }), {
    command: "app.view.pan",
    input: { x: 12, y: -3, unit: "pixels" },
  });
  assertEquals(edgePanCall({ x: 0, y: 0 }), null);
});
