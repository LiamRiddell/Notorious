/**
 * Keeping where a board is viewed (cameraKeeper.ts): at most one save every half second while
 * the view moves, the latest view saved, at once on close, and a kept view that is not a
 * camera read as none so the board opens fitted.
 */
import { assertAlmostEquals, assertEquals } from "@std/assert";
import type { Camera } from "@notorious/canvas";
import {
  cameraFor,
  CameraKeeper,
  type KeeperClock,
  keptCamera,
  keptView,
  SAVE_INTERVAL,
} from "../src/cameraKeeper.ts";

/**
 * A clock a test moves by hand.
 */
class HandClock implements KeeperClock {
  now = 0;
  #timers: { at: number; run: () => void; live: boolean }[] = [];

  later(callback: () => void, delay: number): () => void {
    const timer = { at: this.now + delay, run: callback, live: true };
    this.#timers.push(timer);
    return () => {
      timer.live = false;
    };
  }

  advance(by: number): void {
    this.now += by;
    for (const timer of [...this.#timers]) {
      if (timer.live && timer.at <= this.now) {
        timer.live = false;
        timer.run();
      }
    }
  }

  get pending(): number {
    return this.#timers.filter((timer) => timer.live).length;
  }
}

function keeper(): { keeper: CameraKeeper; saved: Camera[]; clock: HandClock } {
  const saved: Camera[] = [];
  const clock = new HandClock();
  return { keeper: new CameraKeeper((camera) => saved.push(camera), clock), saved, clock };
}

Deno.test("camera keeper: a moving view is saved once per interval, the latest each time", () => {
  const { keeper: kept, saved, clock } = keeper();
  for (let step = 0; step < 10; step++) {
    kept.changed({ x: step, y: 0, zoom: 1 });
    clock.advance(SAVE_INTERVAL / 4);
  }
  // Ten moves over 1250 ms: two saves so far, each the latest view at the time.
  assertEquals(saved, [{ x: 3, y: 0, zoom: 1 }, { x: 7, y: 0, zoom: 1 }]);
  clock.advance(SAVE_INTERVAL);
  assertEquals(saved.at(-1), { x: 9, y: 0, zoom: 1 });
  assertEquals(saved.length, 3);
  // Still: no timer runs and nothing more is saved.
  clock.advance(SAVE_INTERVAL * 4);
  assertEquals(saved.length, 3);
  assertEquals(clock.pending, 0);
});

Deno.test("camera keeper: closing saves what waits at once, and nothing after", () => {
  const { keeper: kept, saved, clock } = keeper();
  kept.changed({ x: 5, y: 6, zoom: 2 });
  kept.close();
  assertEquals(saved, [{ x: 5, y: 6, zoom: 2 }]);
  assertEquals(clock.pending, 0);
  kept.changed({ x: 7, y: 8, zoom: 1 });
  clock.advance(SAVE_INTERVAL * 2);
  kept.flush();
  assertEquals(saved.length, 1);
});

Deno.test("camera keeper: flushing with nothing waiting saves nothing, twice is once", () => {
  const { keeper: kept, saved } = keeper();
  kept.flush();
  assertEquals(saved, []);
  kept.changed({ x: 1, y: 1, zoom: 1 });
  kept.flush();
  kept.flush();
  assertEquals(saved.length, 1);
});

Deno.test("camera keeper: a view that is not finite is never saved", () => {
  const { keeper: kept, saved, clock } = keeper();
  kept.changed({ x: Number.NaN, y: 0, zoom: 1 });
  kept.changed({ x: 0, y: Number.POSITIVE_INFINITY, zoom: 1 });
  kept.changed({ x: 0, y: 0, zoom: 0 });
  clock.advance(SAVE_INTERVAL);
  kept.flush();
  assertEquals(saved, []);
});

Deno.test("kept camera: only three finite numbers in range read as a camera", () => {
  assertEquals(keptCamera({ x: 1, y: -2, zoom: 0.5 }), { x: 1, y: -2, zoom: 0.5 });
  const refused: unknown[] = [
    null,
    undefined,
    "camera",
    [1, 2, 1],
    {},
    { x: 1, y: 2 },
    { x: "1", y: 2, zoom: 1 },
    { x: Number.NaN, y: 2, zoom: 1 },
    { x: 1e308, y: 2, zoom: 1 },
    { x: 1, y: 2, zoom: 0 },
    { x: 1, y: 2, zoom: -1 },
    { x: 1, y: 2, zoom: Number.POSITIVE_INFINITY },
    Object.create({ x: 1, y: 2, zoom: 1 }),
  ];
  for (const value of refused) assertEquals(keptCamera(value), null);
});

Deno.test("kept view: the center and zoom survive a smaller window", () => {
  const camera = { x: 100, y: 50, zoom: 2 };
  const view = keptView(camera, { width: 1600, height: 900 });
  assertEquals(view, { x: 500, y: 275, zoom: 2 });
  // The same window: the same camera.
  assertEquals(cameraFor(view, { width: 1600, height: 900 }), camera);
  // A smaller window shows the same middle at the same zoom.
  const small = cameraFor(view, { width: 800, height: 600 });
  assertEquals(small.zoom, 2);
  assertAlmostEquals(small.x + 800 / 2 / 2, 500, 0.5);
  assertAlmostEquals(small.y + 600 / 2 / 2, 275, 0.5);
});

Deno.test("kept view: a zoom past the canvas's limits is clamped as it is shown", () => {
  assertEquals(cameraFor({ x: 0, y: 0, zoom: 100 }, { width: 800, height: 800 }).zoom, 4);
  // The furthest out is 1% (#159).
  assertEquals(cameraFor({ x: 0, y: 0, zoom: 0.001 }, { width: 800, height: 800 }).zoom, 0.01);
  // An empty viewport (a hidden window) still gives a finite camera.
  const hidden = cameraFor({ x: 10, y: 20, zoom: 1 }, { width: 0, height: 0 });
  assertEquals(hidden, { x: 10, y: 20, zoom: 1 });
});

Deno.test("camera keeper: quitting in the middle of a glide keeps the view on screen, not the last move's", () => {
  const saved: Camera[] = [];
  let onScreen: unknown = { x: 0, y: 0, zoom: 1 };
  const kept = new CameraKeeper((camera) => saved.push(camera), new HandClock(), () => onScreen);
  kept.changed({ x: 10, y: 466, zoom: 1.25 });
  // The glide goes on a frame after the last move was reported; the person quits there.
  onScreen = { x: 10, y: 515.8, zoom: 1.25 };
  kept.flush();
  assertEquals(saved, [{ x: 10, y: 515.8, zoom: 1.25 }]);
  // Nothing moved since: another flush saves nothing, whatever is on screen.
  onScreen = { x: 99, y: 99, zoom: 1 };
  kept.flush();
  assertEquals(saved.length, 1);
});

Deno.test("camera keeper: fault: a live view that is not a camera, or is gone, keeps the last move's", () => {
  const hostile: unknown[] = [
    null,
    undefined,
    "camera",
    [],
    { x: Number.NaN, y: 0, zoom: 1 },
    { x: 0, y: 0, zoom: 0 },
    { x: 1e12, y: 0, zoom: 1 },
    JSON.parse('{"__proto__": {"x": 1}, "x": "1", "y": 2, "zoom": 1}'),
  ];
  for (const live of hostile) {
    const saved: Camera[] = [];
    const kept = new CameraKeeper((camera) => saved.push(camera), new HandClock(), () => live);
    kept.changed({ x: 3, y: 4, zoom: 1 });
    kept.close();
    assertEquals(saved, [{ x: 3, y: 4, zoom: 1 }]);
  }
  // A live view that throws is the caller's fault to catch; the keeper has none to fall back on.
});
