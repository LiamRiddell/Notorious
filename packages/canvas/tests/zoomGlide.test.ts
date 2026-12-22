/**
 * @module
 * Tests for the camera's glides (#1730, design specification 4.18.4 to 4.18.6 and 5.5.2): a zoom
 * step glides one level of the ladder in log zoom about its anchor, the anchor's board point held
 * under it every frame; a second press mid glide starts from the camera drawn, one level past
 * the first; a fit moves the middle of the screen in a straight line by the curve's share; a
 * glide of no time (reduced motion) lands at once. Hostile: anchors and clocks that are not
 * numbers, the ends of the ladder.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present } from "#test-kit";
import { type Camera, MAX_ZOOM, MIN_ZOOM, screenToBoard, ZOOM_LADDER } from "../src/camera.ts";
import { type Flight, flightCamera, ladderFlight } from "../src/cameraMotion.ts";
import { cubicBezier, EASING } from "@notorious/ui/motion";

const SIZE = { width: 1_000, height: 800 };
const LINEAR = (progress: number) => progress;
const SOFT = cubicBezier(EASING["ease-out-soft"]);
const HOME: Camera = { x: 0, y: 0, zoom: 1 };

/**
 * A zoom step's flight, failing the test by name when the ladder has no step.
 */
function step(
  camera: Camera,
  heading: number,
  direction: "in" | "out",
  anchor = { x: 500, y: 400 },
  now = 0,
): Flight {
  return present(
    ladderFlight(camera, heading, direction, anchor, { now, duration: 200 }),
    `a step ${direction} from ${heading}`,
  );
}

Deno.test("zoom glide: a step goes one level of the ladder, from the camera drawn now", () => {
  const flight = step(HOME, 1, "in");
  assertEquals([flight.from, flight.to.zoom, flight.duration], [HOME, 1.25, 200]);
  assertEquals(step(HOME, 1, "out").to.zoom, 0.75);
  assertEquals(step({ ...HOME, zoom: 0.33 }, 0.33, "in").to.zoom, 0.5);
  assertEquals(ladderFlight(HOME, MAX_ZOOM, "in", { x: 0, y: 0 }, { now: 0, duration: 200 }), null);
  assertEquals(
    ladderFlight(HOME, MIN_ZOOM, "out", { x: 0, y: 0 }, { now: 0, duration: 200 }),
    null,
  );
  // Every level of the ladder is one step from its neighbor.
  for (let index = 1; index < ZOOM_LADDER.length; index++) {
    const below = ZOOM_LADDER[index - 1] ?? 1;
    assertEquals(step({ ...HOME, zoom: below }, below, "in").to.zoom, ZOOM_LADDER[index]);
  }
});

Deno.test("zoom glide: the anchor's board point stays under the anchor every frame", () => {
  const camera: Camera = { x: 120, y: -40, zoom: 0.5 };
  const anchor = { x: 730, y: 210 };
  const flight = step(camera, 0.5, "in", anchor);
  const pinned = screenToBoard(camera, anchor);
  for (const now of [0, 10, 50, 100, 150, 199, 200]) {
    const { camera: drawn } = flightCamera(flight, now, SIZE, SOFT);
    const under = screenToBoard(drawn, anchor);
    assertAlmostEquals(under.x, pinned.x, 1e-6, `x at ${now} ms`);
    assertAlmostEquals(under.y, pinned.y, 1e-6, `y at ${now} ms`);
  }
});

Deno.test("zoom glide: the zoom moves in its logarithm on the curve, and lands exactly", () => {
  const flight = step(HOME, 1, "in");
  const half = flightCamera(flight, 100, SIZE, LINEAR);
  assertAlmostEquals(half.camera.zoom, Math.sqrt(1.25), 1e-9, "log space: the geometric middle");
  assertEquals(half.landed, false);
  const soft = flightCamera(flight, 100, SIZE, SOFT).camera.zoom;
  assert(soft > half.camera.zoom, "ease-out-soft is past halfway at half the time");
  const end = flightCamera(flight, 200, SIZE, SOFT);
  assertEquals([end.camera, end.landed], [flight.to, true]);
  // The zoom only ever grows towards its level: no frame steps back.
  let last = 1;
  for (let now = 0; now <= 200; now += 4) {
    const zoom = flightCamera(flight, now, SIZE, SOFT).camera.zoom;
    assert(zoom >= last - 1e-12, `zoom at ${now} ms`);
    last = zoom;
  }
});

Deno.test("zoom glide: a second press mid glide starts from where it is, one level on", () => {
  const first = step(HOME, 1, "in", { x: 500, y: 400 }, 0);
  const drawn = flightCamera(first, 80, SIZE, SOFT).camera;
  // The scene asks from where the first glide is heading (its level), from the camera drawn.
  const second = step(drawn, first.to.zoom, "in", { x: 500, y: 400 }, 80);
  assertEquals(second.from, drawn, "no jump: the second glide starts where the first is drawn");
  assertEquals(second.to.zoom, 1.5, "two quick presses are two levels");
  const next = flightCamera(second, 84, SIZE, SOFT).camera.zoom;
  assert(Math.abs(next / drawn.zoom - 1) < 0.05, `the first frame after the press is close by`);
});

Deno.test("zoom glide: a glide of no time lands at once, as reduced motion asks", () => {
  const flight: Flight = { ...step(HOME, 1, "in"), duration: 0 };
  assertEquals(flightCamera(flight, 0, SIZE, SOFT), { camera: flight.to, landed: true });
  const negative: Flight = { ...flight, duration: -5 };
  assertEquals(flightCamera(negative, 0, SIZE, SOFT).landed, true);
});

Deno.test("zoom glide: a fit moves the middle of the screen in a straight line", () => {
  const to: Camera = { x: 1_000, y: 500, zoom: 0.25 };
  const flight: Flight = { from: HOME, to, start: 0, duration: 300 };
  const middle = (camera: Camera) => ({
    x: camera.x + SIZE.width / camera.zoom / 2,
    y: camera.y + SIZE.height / camera.zoom / 2,
  });
  const from = middle(HOME);
  const end = middle(to);
  const drawn = middle(flightCamera(flight, 150, SIZE, LINEAR).camera);
  assertAlmostEquals(drawn.x, (from.x + end.x) / 2, 1e-6);
  assertAlmostEquals(drawn.y, (from.y + end.y) / 2, 1e-6);
});

Deno.test("zoom glide: clocks and anchors that are not numbers never draw a broken camera", () => {
  const flight = step(HOME, 1, "in");
  for (const now of NUMERIC_EDGES) {
    const { camera } = flightCamera(flight, now, SIZE, SOFT);
    assert([camera.x, camera.y, camera.zoom].every(Number.isFinite), `now ${now}`);
  }
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
    const broken: Flight = { ...flight, anchor: { x: value, y: 0 } };
    const { camera } = flightCamera(broken, 100, SIZE, SOFT);
    assert([camera.x, camera.y, camera.zoom].every(Number.isFinite), `anchor ${value}`);
  }
});
