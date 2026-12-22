/**
 * @module
 * The math of following a collaborator's view (#153, ADR-0151): the camera that shows a leader's
 * view centered and as wide as the window, the area an agent works on, and when a new target is
 * worth a glide. Ordinary: views wider and taller than the window. Boundary: tiny and huge views
 * at the zoom limits, a sub-pixel move. Hostile: numbers that are not finite, empty windows,
 * blocks that are not there or not finite.
 */
import "#plugin-words";
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { MAX_ZOOM, MIN_ZOOM, type Rect } from "@notorious/app/plugin";
import type { PresenceEntry } from "@notorious/app/plugin";
import {
  AGENT_AREA_SHARE,
  boundsOf,
  cameraMoved,
  followCamera,
  followTarget,
} from "../src/viewFollowing.ts";

const WINDOW = { width: 1_000, height: 600 };
const CAMERA = { x: 0, y: 0, zoom: 1 };

/**
 * A presence entry for `fields` over an agent with no cursor, selection or view.
 */
function leader(fields: Partial<PresenceEntry>): PresenceEntry {
  return { session: "s2", name: "Ayo", kind: "person", cursor: null, selection: [], ...fields };
}

/**
 * The board point in the middle of the window for `camera`.
 */
function middleOf(camera: { x: number; y: number; zoom: number }): { x: number; y: number } {
  return {
    x: camera.x + WINDOW.width / 2 / camera.zoom,
    y: camera.y + WINDOW.height / 2 / camera.zoom,
  };
}

Deno.test("follow camera: a view as wide as the window, its middle in the middle", () => {
  const camera = followCamera({ x: 100, y: 200, w: 500, h: 300 }, WINDOW);
  assert(camera !== null);
  assertEquals(camera.zoom, 2);
  assertEquals(middleOf(camera), { x: 350, y: 350 });
});

Deno.test("follow camera: a wider view matches width, a taller one matches width too", () => {
  // Wider than the window: the whole view shows across, with board above and below.
  const wide = followCamera({ x: 0, y: 0, w: 2_000, h: 400 }, WINDOW);
  assert(wide !== null);
  assertEquals(wide.zoom, 0.5);
  assertEquals(middleOf(wide), { x: 1_000, y: 200 });
  // Taller than the window: the width still matches, so the top and bottom are cut.
  const tall = followCamera({ x: 0, y: 0, w: 500, h: 2_000 }, WINDOW);
  assert(tall !== null);
  assertEquals(tall.zoom, 2);
  assertEquals(middleOf(tall), { x: 250, y: 1_000 });
});

Deno.test("follow camera: boundary: tiny and huge views stop at the zoom limits", () => {
  const tiny = followCamera({ x: 10, y: 10, w: 0.01, h: 0.01 }, WINDOW);
  assert(tiny !== null);
  assertEquals(tiny.zoom, MAX_ZOOM);
  assertAlmostEquals(middleOf(tiny).x, 10.005, 1e-9);
  const huge = followCamera({ x: -5e6, y: -5e6, w: 1e7, h: 1e7 }, WINDOW);
  assert(huge !== null);
  assertEquals(huge.zoom, MIN_ZOOM);
  assertEquals(middleOf(huge), { x: 0, y: 0 });
});

Deno.test("follow camera: hostile: no camera for numbers that are not finite or no size", () => {
  for (const value of [...NUMERIC_EDGES, 0, -1]) {
    const view = { x: 0, y: 0, w: value, h: 100 };
    const finite = Number.isFinite(value) && value > 0;
    const camera = followCamera(view, WINDOW);
    assertEquals(camera !== null, finite, `w ${value}`);
    if (camera !== null) assert(Number.isFinite(camera.x) && Number.isFinite(camera.zoom));
    assertEquals(
      followCamera({ x: value, y: 0, w: 1, h: 1 }, WINDOW) !== null,
      Number.isFinite(value),
      `x ${value}`,
    );
  }
  assertEquals(followCamera({ x: 0, y: 0, w: 1, h: 1 }, { width: 0, height: 600 }), null);
  assertEquals(followCamera({ x: 0, y: 0, w: 1, h: 1 }, { width: 800, height: Number.NaN }), null);
});

Deno.test("bounds of: the rectangle round every finite one; none for none", () => {
  const rects: Rect[] = [{ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: -5, w: 5, h: 5 }];
  assertEquals(boundsOf(rects), { x: 0, y: -5, w: 25, h: 15 });
  assertEquals(boundsOf([]), null);
  assertEquals(
    boundsOf([{ x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 1, y: 1, w: Infinity, h: 1 }]),
    null,
  );
  assertEquals(
    boundsOf([{ x: Number.MAX_VALUE, y: 0, w: 1, h: 1 }, {
      x: -Number.MAX_VALUE,
      y: 0,
      w: 1,
      h: 1,
    }]),
    null,
    "a span past the largest double",
  );
});

Deno.test("follow target: a view the leader sends wins over its selection and pointer", () => {
  const target = followTarget(
    leader({ view: { x: 0, y: 0, w: 500, h: 300 }, selection: ["a"], cursor: { x: 9, y: 9 } }),
    CAMERA,
    WINDOW,
    () => ({ x: 1_000, y: 1_000, w: 10, h: 10 }),
  );
  assertEquals(target, followCamera({ x: 0, y: 0, w: 500, h: 300 }, WINDOW));
});

Deno.test("follow target: an agent's selection is centered, zoomed out only to fit it", () => {
  const blocks = new Map<string, Rect>([
    ["a", { x: 0, y: 0, w: 100, h: 100 }],
    ["b", { x: 300, y: 100, w: 100, h: 100 }],
  ]);
  const agent = leader({ kind: "agent", selection: ["a", "b", "gone"] });
  const near = followTarget(agent, CAMERA, WINDOW, (id) => blocks.get(id));
  assert(near !== null);
  assertEquals(near.zoom, 1, "the selection fits at the zoom the person has");
  assertEquals(middleOf(near), { x: 200, y: 100 });
  const close = followTarget(agent, { ...CAMERA, zoom: 4 }, WINDOW, (id) => blocks.get(id));
  assert(close !== null);
  assertEquals(
    close.zoom,
    Math.min(WINDOW.width * AGENT_AREA_SHARE / 400, WINDOW.height * AGENT_AREA_SHARE / 200),
  );
});

Deno.test("follow target: without a view or a selection, the pointer at the person's zoom", () => {
  const target = followTarget(
    leader({ kind: "agent", cursor: { x: 50, y: 60 } }),
    { x: 0, y: 0, zoom: 2 },
    WINDOW,
    () => undefined,
  );
  assert(target !== null);
  assertEquals(target.zoom, 2);
  assertEquals(middleOf(target), { x: 50, y: 60 });
  assertEquals(followTarget(leader({ kind: "agent" }), CAMERA, WINDOW, () => undefined), null);
  assertEquals(
    followTarget(leader({ cursor: { x: Number.NaN, y: 0 } }), CAMERA, WINDOW, () => undefined),
    null,
  );
  assertEquals(
    followTarget(
      leader({ cursor: { x: 1, y: 1 } }),
      CAMERA,
      { width: 0, height: 0 },
      () => undefined,
    ),
    null,
  );
});

Deno.test("camera moved: more than a screen pixel or a thousandth of the zoom", () => {
  const camera = { x: 10, y: 10, zoom: 2 };
  assert(cameraMoved(null, camera));
  assert(!cameraMoved(camera, camera));
  assert(!cameraMoved(camera, { ...camera, x: 10.4 }), "0.8 of a pixel");
  assert(cameraMoved(camera, { ...camera, x: 10.6 }), "1.2 pixels");
  assert(!cameraMoved(camera, { ...camera, zoom: 2.001 }));
  assert(cameraMoved(camera, { ...camera, zoom: 2.01 }));
});
