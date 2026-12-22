/**
 * @module
 * The person's view as presence carries it (#152, ADR-0150): the part of the board on their
 * screen, kept inside what the protocol takes, and sent again only when it moved by more than a
 * pixel on their screen. Boundary: an empty or hidden window, the zoom limits, a sub-pixel move.
 * Hostile: cameras and windows that are not finite numbers.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { MAX_COORDINATE, MAX_VIEW_SIZE, MIN_VIEW_SIZE, WRITER_VIEW } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { presenceView, viewMoved } from "../src/presenceView.ts";

const SCREEN = { width: 1_280, height: 800 };

Deno.test("presence view: the part of the board on screen, in board units", () => {
  assertEquals(presenceView({ x: -100, y: 50, zoom: 2 }, SCREEN), {
    x: -100,
    y: 50,
    w: 640,
    h: 400,
  });
  assertEquals(presenceView({ x: 0, y: 0, zoom: 0.01 }, SCREEN), {
    x: 0,
    y: 0,
    w: 128_000,
    h: 80_000,
  });
});

Deno.test("presence view: boundary: an empty window has no view; sizes stay what presence takes", () => {
  assertEquals(presenceView({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 800 }), null);
  assertEquals(presenceView({ x: 0, y: 0, zoom: 1 }, { width: 800, height: -1 }), null);
  assertEquals(presenceView({ x: 0, y: 0, zoom: 0 }, SCREEN), null);
  const far = presenceView(
    { x: MAX_COORDINATE * 10, y: -MAX_COORDINATE * 10, zoom: 1e-12 },
    SCREEN,
  );
  assertEquals(far, { x: MAX_COORDINATE, y: -MAX_COORDINATE, w: MAX_VIEW_SIZE, h: MAX_VIEW_SIZE });
  const near = presenceView({ x: 0, y: 0, zoom: 1e12 }, { width: 1, height: 1 });
  assertEquals(near, { x: 0, y: 0, w: MIN_VIEW_SIZE, h: MIN_VIEW_SIZE });
});

Deno.test("presence view: hostile: what it answers always passes the protocol, or is null", () => {
  for (const value of NUMERIC_EDGES) {
    for (
      const [camera, screen] of [
        [{ x: value, y: 0, zoom: 1 }, SCREEN],
        [{ x: 0, y: value, zoom: 1 }, SCREEN],
        [{ x: 0, y: 0, zoom: value }, SCREEN],
        [{ x: 0, y: 0, zoom: 1 }, { width: value, height: 800 }],
      ] as const
    ) {
      const view = presenceView(camera, screen);
      assert(view === null || check(WRITER_VIEW, view).ok, `${value}: ${JSON.stringify(view)}`);
    }
  }
});

Deno.test("presence view: sent again only past a pixel on the person's screen", () => {
  const view = { x: 0, y: 0, w: 640, h: 400 };
  assert(viewMoved(null, view, 2), "the first view is sent");
  assert(viewMoved(view, null, 2), "a view lost is sent");
  assert(!viewMoved(null, null, 2));
  assert(!viewMoved(view, { ...view }, 2));
  // At 200% a pixel is half a board unit.
  assert(!viewMoved(view, { ...view, x: 0.4 }, 2), "under a pixel");
  assert(viewMoved(view, { ...view, x: 0.6 }, 2), "past a pixel");
  assert(viewMoved(view, { ...view, h: 401 }, 2), "a resize");
  // A zoom that cannot be measured counts a board unit as a pixel; a non-finite edge always moves.
  assert(!viewMoved(view, { ...view, y: 0.9 }, Number.NaN));
  assert(viewMoved(view, { ...view, y: Number.NaN }, 1));
});
