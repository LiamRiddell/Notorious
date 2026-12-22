import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { type Camera, MAX_ZOOM, MIN_ZOOM, type Point, screenToBoard } from "../src/camera.ts";
import {
  isZoomMotionSettled,
  startZoomMotion,
  stepZoomMotion,
  ZOOM_EASING_TIME_CONSTANT_MS,
  type ZoomMotion,
  zoomNotch,
} from "../src/cameraMotion.ts";

/**
 * Whether every field of a camera is a finite number and the zoom is within its limits.
 */
function isUsableCamera(camera: Camera): boolean {
  return Number.isFinite(camera.x) && Number.isFinite(camera.y) &&
    camera.zoom >= MIN_ZOOM && camera.zoom <= MAX_ZOOM;
}

/**
 * Steps a motion frame by frame until it settles, returning every camera along the way.
 */
function runToSettled(camera: Camera, motion: ZoomMotion, frameMs: number): Camera[] {
  const frames: Camera[] = [];
  let current = camera;
  for (let i = 0; i < 1000 && !isZoomMotionSettled(current, motion); i++) {
    current = stepZoomMotion(current, motion, frameMs);
    frames.push(current);
  }
  return frames;
}

Deno.test("camera motion: starting a zoom multiplies the camera's zoom", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const motion = startZoomMotion(camera, { x: 300, y: 200 }, 1.2);
  assertEquals(motion, { targetZoom: 1.2, anchor: { x: 300, y: 200 } });
  assert(!isZoomMotionSettled(camera, motion));
});

Deno.test("camera motion: the anchor is copied, so reusing the pointer cannot move it", () => {
  const pointer = { x: 10, y: 20 };
  const motion = startZoomMotion({ x: 0, y: 0, zoom: 1 }, pointer, 1.2);
  pointer.x = 999;
  assertEquals(motion.anchor, { x: 10, y: 20 });
});

Deno.test("camera motion: one notch eases out and settles in about 120 ms", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const motion = startZoomMotion(camera, { x: 400, y: 300 }, 1.2);
  const first = stepZoomMotion(camera, motion, 16);
  // The first frame covers about half the distance, on a logarithmic scale.
  const share = Math.log(first.zoom) / Math.log(1.2);
  assertAlmostEquals(share, 1 - Math.exp(-16 / ZOOM_EASING_TIME_CONSTANT_MS), 1e-9);
  assert(!isZoomMotionSettled(stepZoomMotion(camera, motion, 100), motion));
  const settled = stepZoomMotion(camera, motion, 125);
  assert(isZoomMotionSettled(settled, motion));
  // A settled step lands exactly on the target, so callers can stop animating.
  assertEquals(settled.zoom, 1.2);
});

Deno.test("camera motion: frame by frame, the zoom only moves towards the target", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const motion = startZoomMotion(camera, { x: 0, y: 0 }, 1 / 1.2);
  const frames = runToSettled(camera, motion, 1000 / 60);
  assert(frames.length >= 6 && frames.length <= 9, String(frames.length));
  let previous = camera.zoom;
  for (const frame of frames) {
    assert(frame.zoom <= previous);
    previous = frame.zoom;
  }
  assertEquals(previous, 1 / 1.2);
});

Deno.test("camera motion: the board point under the pointer stays under it throughout", () => {
  const camera = { x: -120, y: 45, zoom: 0.8 };
  const anchor = { x: 640, y: 360 };
  const before = screenToBoard(camera, anchor);
  const motion = startZoomMotion(camera, anchor, 1.2 ** 3);
  for (const frame of runToSettled(camera, motion, 7)) {
    const under = screenToBoard(frame, anchor);
    assertAlmostEquals(under.x, before.x, 1e-9);
    assertAlmostEquals(under.y, before.y, 1e-9);
  }
});

Deno.test("camera motion: notches mid-motion add to the target and follow the pointer", () => {
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let motion = startZoomMotion(camera, { x: 100, y: 100 }, 1.2);
  camera = stepZoomMotion(camera, motion, 16);
  const midway = camera.zoom;
  // A second notch arrives with the pointer elsewhere.
  const pointer: Point = { x: 500, y: 250 };
  motion = startZoomMotion(camera, pointer, 1.2, motion);
  assertAlmostEquals(motion.targetZoom, 1.44, 1e-12);
  assertEquals(motion.anchor, pointer);
  const before = screenToBoard(camera, pointer);
  camera = stepZoomMotion(camera, motion, 16);
  // No jump back: the zoom carries on from where it was, faster than before.
  assert(camera.zoom > midway);
  assert(camera.zoom / midway > midway / 1);
  const after = screenToBoard(camera, pointer);
  assertAlmostEquals(after.x, before.x, 1e-9);
  assertAlmostEquals(after.y, before.y, 1e-9);
  // A notch the other way turns back at once.
  motion = startZoomMotion(camera, pointer, 1 / 1.2, motion);
  const turned = stepZoomMotion(camera, motion, 16);
  assert(turned.zoom < camera.zoom);
  assertAlmostEquals(motion.targetZoom, 1.2, 1e-12);
});

Deno.test("camera motion: the target is clamped at MAX_ZOOM and MIN_ZOOM", () => {
  const camera = { x: 0, y: 0, zoom: 3.9 };
  let motion: ZoomMotion | null = null;
  for (let i = 0; i < 20; i++) motion = startZoomMotion(camera, { x: 0, y: 0 }, 1.2, motion);
  assert(motion !== null);
  assertEquals(motion.targetZoom, MAX_ZOOM);
  // Notches past the limit do not pile up: one notch out turns back from the limit.
  motion = startZoomMotion(camera, { x: 0, y: 0 }, 1 / 1.2, motion);
  assertAlmostEquals(motion.targetZoom, MAX_ZOOM / 1.2, 1e-12);
  const near = { x: 0, y: 0, zoom: MIN_ZOOM * 1.1 };
  const outward = startZoomMotion(near, { x: 50, y: 50 }, 1e-6);
  assertEquals(outward.targetZoom, MIN_ZOOM);
  const landed = stepZoomMotion(near, outward, 10_000);
  assertEquals(landed.zoom, MIN_ZOOM);
});

Deno.test("camera motion: a zero or negative elapsed time changes nothing", () => {
  const camera = { x: 5, y: 6, zoom: 1 };
  const motion = startZoomMotion(camera, { x: 10, y: 10 }, 2);
  assertEquals(stepZoomMotion(camera, motion, 0), camera);
  assertEquals(stepZoomMotion(camera, motion, -50), camera);
  assertEquals(stepZoomMotion(camera, motion, -Number.MAX_VALUE), camera);
});

Deno.test("camera motion: an elapsed time that is not finite settles at the target", () => {
  const camera = { x: 5, y: 6, zoom: 1 };
  const anchor = { x: 200, y: 100 };
  const motion = startZoomMotion(camera, anchor, 2);
  for (const elapsed of [Number.NaN, Infinity, -Infinity]) {
    const next = stepZoomMotion(camera, motion, elapsed);
    assertEquals(next.zoom, 2, String(elapsed));
    const under = screenToBoard(next, anchor);
    assertAlmostEquals(under.x, screenToBoard(camera, anchor).x, 1e-9);
  }
});

Deno.test("camera motion: an anchor that is not finite settles about the top left", () => {
  const camera = { x: 5, y: 6, zoom: 1 };
  for (const anchor of [{ x: Number.NaN, y: 0 }, { x: 0, y: Infinity }]) {
    const motion = startZoomMotion(camera, anchor, 2);
    assertEquals(stepZoomMotion(camera, motion, 16), { x: 5, y: 6, zoom: 2 });
  }
  // A missing anchor goes around the types, as a stale event's could.
  const missing = Reflect.apply(startZoomMotion, undefined, [camera, null, 2]);
  assertEquals(stepZoomMotion(camera, missing, 16), { x: 5, y: 6, zoom: 2 });
});

Deno.test("camera motion: a factor that is not a positive finite number keeps the target", () => {
  const camera = { x: 0, y: 0, zoom: 1.5 };
  for (const factor of [0, -1, Number.NaN, Infinity, -Infinity, -0]) {
    assertEquals(startZoomMotion(camera, { x: 0, y: 0 }, factor).targetZoom, 1.5);
  }
});

Deno.test("camera motion: settling is judged within 0.1% of the target", () => {
  const motion = { targetZoom: 2, anchor: { x: 0, y: 0 } };
  assert(isZoomMotionSettled({ x: 0, y: 0, zoom: 2 }, motion));
  assert(isZoomMotionSettled({ x: 0, y: 0, zoom: 2.0019 }, motion));
  assert(isZoomMotionSettled({ x: 0, y: 0, zoom: 1.9981 }, motion));
  assert(!isZoomMotionSettled({ x: 0, y: 0, zoom: 2.003 }, motion));
  // A missing motion, or one with no readable target, has nothing to ease towards.
  assert(Reflect.apply(isZoomMotionSettled, undefined, [{ x: 0, y: 0, zoom: 1 }, null]));
  for (const targetZoom of [Number.NaN, Infinity, 0, -2]) {
    assert(isZoomMotionSettled({ x: 0, y: 0, zoom: 1 }, { targetZoom, anchor: { x: 0, y: 0 } }));
  }
});

Deno.test("camera motion: a broken camera is not settled, and stepping repairs it", () => {
  const motion = { targetZoom: 2, anchor: { x: 100, y: 100 } };
  const broken: unknown[] = [
    { x: 0, y: 0, zoom: Number.NaN },
    { x: 0, y: 0, zoom: 0 },
    { x: Number.NaN, y: 0, zoom: 2 },
    { x: 0, y: Infinity, zoom: 2 },
    { x: 0, y: 0, zoom: 9 },
    null,
    "camera",
  ];
  for (const camera of broken) {
    assert(
      !Reflect.apply(isZoomMotionSettled, undefined, [camera, motion]),
      JSON.stringify(camera),
    );
    const frames: Camera[] = Reflect.apply(runToSettled, undefined, [camera, motion, 16]);
    assert(frames.length > 0 && frames.length < 20, JSON.stringify(camera));
    const last = frames[frames.length - 1];
    assert(last !== undefined && isUsableCamera(last));
    assertEquals(last.zoom, 2);
  }
});

Deno.test("camera motion: a missing camera starts and steps from the origin at zoom 1", () => {
  const motion: ZoomMotion = Reflect.apply(startZoomMotion, undefined, [null, { x: 0, y: 0 }, 1.2]);
  assertEquals(motion.targetZoom, 1.2);
  const stepped = Reflect.apply(stepZoomMotion, undefined, [null, motion, Number.NaN]);
  assertEquals(stepped, { x: 0, y: 0, zoom: 1.2 });
});

Deno.test("camera motion: a motion with no readable target leaves the camera alone", () => {
  const camera = { x: 3, y: 4, zoom: 3 };
  for (const targetZoom of [Number.NaN, Infinity, -Infinity, 0, -1, "2"]) {
    const motion = { targetZoom, anchor: { x: 10, y: 10 } };
    const step = (elapsed: number) =>
      Reflect.apply(stepZoomMotion, undefined, [camera, motion, elapsed]);
    assertEquals(step(16), camera, String(targetZoom));
    assertEquals(step(Number.NaN), camera, String(targetZoom));
    // A notch on top of it starts from the camera, so zooming in never zooms out.
    const next: ZoomMotion = Reflect.apply(startZoomMotion, undefined, [
      camera,
      { x: 0, y: 0 },
      1.2,
      motion,
    ]);
    assertAlmostEquals(next.targetZoom, 3.6, 1e-12);
  }
  const fromEmpty: ZoomMotion = Reflect.apply(startZoomMotion, undefined, [
    camera,
    { x: 0, y: 0 },
    1.2,
    {},
  ]);
  assertAlmostEquals(fromEmpty.targetZoom, 3.6, 1e-12);
});

Deno.test("camera motion: a settled motion kept by the caller does not pull the zoom back", () => {
  const camera = { x: 0, y: 0, zoom: 2 };
  const settled = { targetZoom: 2, anchor: { x: 0, y: 0 } };
  const next = startZoomMotion(camera, { x: 0, y: 0 }, 1.2, settled);
  assertAlmostEquals(next.targetZoom, 2.4, 1e-12);
});

Deno.test("camera motion: a camera already at the target comes back without drift", () => {
  const camera = { x: 0.1, y: 0.3, zoom: 1.2 };
  const motion = { targetZoom: 1.2, anchor: { x: 333.3, y: 77.7 } };
  for (const elapsed of [16, 0, Number.NaN, 1e9]) {
    assertEquals(stepZoomMotion(camera, motion, elapsed), camera, String(elapsed));
  }
});

Deno.test("camera motion: the easing does not depend on the frame rate", () => {
  const camera = { x: 10, y: 20, zoom: 0.5 };
  const motion = startZoomMotion(camera, { x: 300, y: 200 }, 1.2 ** 2);
  const once = stepZoomMotion(camera, motion, 24);
  let split: Camera = camera;
  for (let i = 0; i < 4; i++) split = stepZoomMotion(split, motion, 6);
  assertAlmostEquals(split.zoom, once.zoom, 1e-12);
  assertAlmostEquals(split.x, once.x, 1e-9);
  assertAlmostEquals(split.y, once.y, 1e-9);
});

Deno.test("camera motion: an elapsed time that is not a number settles at the target", () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  const motion = startZoomMotion(camera, { x: 0, y: 0 }, 2);
  for (const elapsed of ["16", undefined]) {
    const stepped: Camera = Reflect.apply(stepZoomMotion, undefined, [camera, motion, elapsed]);
    assertEquals(stepped.zoom, 2, String(elapsed));
  }
});

Deno.test("camera motion: every edge number gives a usable camera, never NaN", () => {
  const cameras: Camera[] = [{ x: 0, y: 0, zoom: 1 }];
  for (const value of NUMERIC_EDGES) {
    cameras.push({ x: value, y: value, zoom: value });
    cameras.push({ x: 0, y: 0, zoom: value });
  }
  for (const camera of cameras) {
    for (const value of NUMERIC_EDGES) {
      const motion = startZoomMotion(camera, { x: value, y: 10 }, value);
      const hostile = { targetZoom: value, anchor: { x: 10, y: value } };
      for (const elapsed of [16, value]) {
        assert(isUsableCamera(stepZoomMotion(camera, motion, elapsed)), `${camera.zoom} ${value}`);
        assert(isUsableCamera(stepZoomMotion(camera, hostile, elapsed)), `${value} hostile`);
      }
      assertEquals(typeof isZoomMotionSettled(camera, hostile), "boolean");
    }
  }
});

Deno.test("camera motion: hostile motions neither crash nor pollute", async () => {
  const camera = { x: 0, y: 0, zoom: 1 };
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      const stepped = Reflect.apply(stepZoomMotion, undefined, [camera, value, 16]);
      assert(isUsableCamera(stepped), String(typeof value));
      assertEquals(
        typeof Reflect.apply(isZoomMotionSettled, undefined, [camera, value]),
        "boolean",
      );
      const started: ZoomMotion = Reflect.apply(startZoomMotion, undefined, [
        camera,
        { x: 1, y: 1 },
        1.2,
        value,
      ]);
      assert(started.targetZoom >= MIN_ZOOM && started.targetZoom <= MAX_ZOOM);
    }
    for (const word of PROTOTYPE_WORDS) {
      const shaped = JSON.parse(`{"${word}": {"targetZoom": 3}, "anchor": {"x": 1, "y": 1}}`);
      assert(isUsableCamera(Reflect.apply(stepZoomMotion, undefined, [camera, shaped, 16])), word);
    }
  });
});

Deno.test("camera motion: a long run of notches and frames stays on target", () => {
  let camera: Camera = { x: 0, y: 0, zoom: 1 };
  let motion: ZoomMotion | null = null;
  for (let i = 0; i < 100_000; i++) {
    const factor = i % 3 === 0 ? 1 / 1.2 : 1.2;
    motion = startZoomMotion(camera, { x: i % 800, y: i % 600 }, factor, motion);
    camera = stepZoomMotion(camera, motion, 4);
    if (!isUsableCamera(camera)) throw new Error(`frame ${i}`);
  }
  assert(motion !== null);
  camera = stepZoomMotion(camera, motion, 1000);
  assert(isZoomMotionSettled(camera, motion));
  assertEquals(camera.zoom, motion.targetZoom);
});

Deno.test("camera motion: a notch during a step's flight zooms on from the flight's target (#2591)", () => {
  const camera = { x: 0, y: 0, zoom: 1.05 };
  const anchor = { x: 400, y: 300 };
  // The flight heads for 125%; the camera drawn now is at 105%.
  const notch = zoomNotch(camera, anchor, 1.2, null, 1.25);
  assertAlmostEquals(notch.targetZoom, 1.5, 1e-9);
  assertEquals(notch.anchor, anchor);
  // A second notch in a row builds on the first, as notches always do.
  assertAlmostEquals(zoomNotch(camera, anchor, 1.2, notch).targetZoom, 1.8, 1e-9);
  // The flight's zoom wins over a motion that was under way; no flight leaves the motion as it was.
  const earlier = { targetZoom: 3, anchor };
  assertAlmostEquals(zoomNotch(camera, anchor, 1.2, earlier, 1.25).targetZoom, 1.5, 1e-9);
  assertAlmostEquals(zoomNotch(camera, anchor, 1.2, earlier).targetZoom, 3.6, 1e-9);
  assertAlmostEquals(zoomNotch(camera, anchor, 1.2).targetZoom, 1.26, 1e-9);
});

Deno.test("camera motion: a flight that has landed, or a flight zoom that is no zoom, leaves the notch on the camera", () => {
  const camera = { x: 0, y: 0, zoom: 1.25 };
  const anchor = { x: 10, y: 10 };
  // The camera is at the flight's target: the notch is 125% times the factor either way.
  assertAlmostEquals(zoomNotch(camera, anchor, 1.2, null, 1.25).targetZoom, 1.5, 1e-9);
  for (const flightZoom of [0, -1, Number.NaN, Infinity, -Infinity]) {
    assertAlmostEquals(
      zoomNotch(camera, anchor, 1.2, null, flightZoom).targetZoom,
      1.5,
      1e-9,
      String(flightZoom),
    );
  }
  // A flight bound past the limits is clamped like any target.
  assertEquals(zoomNotch(camera, anchor, 1.2, null, MAX_ZOOM * 10).targetZoom, MAX_ZOOM);
  assertEquals(zoomNotch(camera, anchor, 0.5, null, MIN_ZOOM / 10).targetZoom, MIN_ZOOM);
});
