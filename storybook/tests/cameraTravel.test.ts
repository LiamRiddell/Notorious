import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  cameraTravel,
  isCameraSample,
  MOST_CAMERA_SAMPLES,
  NO_TRAVEL,
  PAN_VIEWPORT_SHARE,
  START_CAMERA_SAMPLES,
  TAKE_CAMERA_SAMPLES,
  travelCounts,
  ZOOM_FACTOR_LEAST,
} from "../scripts/cameraTravel.ts";

const VIEWPORT = { width: 1280, height: 720 };

Deno.test("camera travel: the thresholds are a quarter of the viewport and a factor of 2", () => {
  assertEquals(PAN_VIEWPORT_SHARE, 0.25);
  assertEquals(ZOOM_FACTOR_LEAST, 2);
});

Deno.test("camera travel: a pan is the furthest the view went from where it began, in screen pixels", () => {
  const travel = cameraTravel([
    { x: 100, y: 50, zoom: 0.5 },
    { x: 140, y: 50, zoom: 0.5 },
    { x: 100, y: 130, zoom: 0.5 },
    { x: 100, y: 50, zoom: 0.5 },
  ]);
  // The furthest point is 80 board units away, at half zoom: 40 screen pixels.
  assertEquals(travel.panPixels, 40);
  assertEquals(travel.zoomFactor, 1);
  assertEquals(travel.samples, 4);
});

Deno.test("camera travel: a gesture that comes back to where it began still traveled", () => {
  const circle = Array.from({ length: 60 }, (_, step) => ({
    x: Math.cos((step / 59) * Math.PI * 2) * 200,
    y: Math.sin((step / 59) * Math.PI * 2) * 200,
    zoom: 1,
  }));
  const travel = cameraTravel(circle);
  assert(travel.panPixels > 300, String(travel.panPixels));
  assert(travelCounts(travel, false, VIEWPORT));
});

Deno.test("camera travel: a zoom is the largest zoom over the smallest", () => {
  const travel = cameraTravel([
    { x: 0, y: 0, zoom: 1 },
    { x: 0, y: 0, zoom: 4 },
    { x: 0, y: 0, zoom: 0.5 },
  ]);
  assertEquals(travel.zoomFactor, 8);
  assert(travelCounts(travel, true, VIEWPORT));
});

Deno.test("camera travel: a one pixel pan and a zoom under the factor are refused", () => {
  const nudge = cameraTravel([{ x: 0, y: 0, zoom: 1 }, {
    x: 1,
    y: 0,
    zoom: 1,
  }]);
  assertEquals(nudge.panPixels, 1);
  assert(!travelCounts(nudge, false, VIEWPORT));
  const creep = cameraTravel([{ x: 0, y: 0, zoom: 1 }, {
    x: 0,
    y: 0,
    zoom: 1.9,
  }]);
  assert(!travelCounts(creep, true, VIEWPORT));
  // A pan just under a quarter of the shorter side (180 pixels) is refused, and at it passes.
  assert(
    !travelCounts(
      { panPixels: 179.9, zoomFactor: 1, samples: 9 },
      false,
      VIEWPORT,
    ),
  );
  assert(
    travelCounts(
      { panPixels: 180, zoomFactor: 1, samples: 9 },
      false,
      VIEWPORT,
    ),
  );
  assert(
    !travelCounts(
      { panPixels: 1, zoomFactor: 1.999, samples: 9 },
      true,
      VIEWPORT,
    ),
  );
  assert(
    travelCounts({ panPixels: 1, zoomFactor: 2, samples: 9 }, true, VIEWPORT),
  );
});

Deno.test("camera travel: no samples, one sample and a missing travel count for nothing", () => {
  assertEquals(cameraTravel([]), NO_TRAVEL);
  assertEquals(cameraTravel([{ x: 5, y: 5, zoom: 1 }]).panPixels, 0);
  assertEquals(cameraTravel([{ x: 5, y: 5, zoom: 1 }]).samples, 1);
  assert(!travelCounts(null, false, VIEWPORT));
  assert(!travelCounts(null, true, VIEWPORT));
  assert(!travelCounts(NO_TRAVEL, false, VIEWPORT));
  assert(!travelCounts(NO_TRAVEL, true, VIEWPORT));
});

Deno.test("camera travel: samples that are not cameras are dropped, never counted", () => {
  const hostile: unknown[] = [
    null,
    undefined,
    7,
    "camera",
    [],
    { x: Number.NaN, y: 0, zoom: 1 },
    { x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
    { x: 0, y: 0, zoom: -2 },
    { x: "1", y: 0, zoom: 1 },
    { x: 0, y: 0 },
    { x: 0, y: 0, zoom: Number.NaN },
  ];
  for (const word of PROTOTYPE_WORDS) {
    hostile.push({ x: word, y: word, zoom: word });
  }
  assertEquals(cameraTravel(hostile), NO_TRAVEL);
  // Real samples among them still read.
  const mixed = cameraTravel([...hostile, { x: 0, y: 0, zoom: 1 }, {
    x: 300,
    y: 0,
    zoom: 1,
  }]);
  assertEquals(mixed.panPixels, 300);
  assertEquals(mixed.samples, 2);
  for (const edge of NUMERIC_EDGES) {
    assertEquals(
      isCameraSample({ x: edge, y: 0, zoom: 1 }),
      Number.isFinite(edge),
    );
  }
});

Deno.test("camera travel: a travel that is not a number never counts, nor does a viewport that is no size", () => {
  // Every way a travel can fail to be a distance: not a number, not finite, below zero.
  const bad = [
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -5,
  ];
  for (const value of bad) {
    assert(
      !travelCounts(
        { panPixels: value, zoomFactor: 1, samples: 3 },
        false,
        VIEWPORT,
      ),
    );
    assert(
      !travelCounts(
        { panPixels: 0, zoomFactor: value, samples: 3 },
        true,
        VIEWPORT,
      ),
    );
  }
  const far = { panPixels: 10_000, zoomFactor: 1, samples: 3 };
  assert(travelCounts(far, false, VIEWPORT));
  for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert(!travelCounts(far, false, { width: size, height: 720 }));
    assert(!travelCounts(far, false, { width: 1280, height: size }));
  }
});

Deno.test("camera travel: no more than the most samples are read", () => {
  const long = Array.from(
    { length: MOST_CAMERA_SAMPLES + 500 },
    (_, index) => ({
      x: index,
      y: 0,
      zoom: 1,
    }),
  );
  const travel = cameraTravel(long);
  assertEquals(travel.samples, MOST_CAMERA_SAMPLES);
  assertEquals(travel.panPixels, MOST_CAMERA_SAMPLES - 1);
});

Deno.test("camera travel: the page scripts sample once a frame and answer the list once", () => {
  assert(START_CAMERA_SAMPLES.includes("requestAnimationFrame"));
  assert(START_CAMERA_SAMPLES.includes(String(MOST_CAMERA_SAMPLES)));
  assert(
    TAKE_CAMERA_SAMPLES.includes("globalThis.notoriousProbeCameras = null"),
  );
});
