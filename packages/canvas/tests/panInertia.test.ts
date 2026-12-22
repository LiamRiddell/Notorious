/**
 * @module
 * Tests for pan inertia (#1728, design specification 5.5.1): the decay formula and the whole
 * throw being `v0 x tau`, the start threshold, the cap, a release after the drag was held, an
 * interrupt mid throw, reduced motion, the same path at 60, 120 and 144 Hz, and the release speed
 * read by least squares so one jittery move does not throw. Hostile: places and clocks that are
 * not numbers, a zoom that changed, thousands of samples; a step allocates nothing.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  HELD_MS,
  inertiaOffset,
  MAX_SPEED,
  PanInertia,
  START_SPEED,
  STOP_DISTANCE,
} from "../src/panInertia.ts";

const TAU = 325;

/**
 * A drag along x at `speed` px/ms sampled every `everyMs` from 0 to `untilMs`.
 */
function dragged(speed: number, everyMs = 8, untilMs = 96): PanInertia {
  const inertia = new PanInertia();
  for (let time = 0; time <= untilMs; time += everyMs) inertia.sample(speed * time, 0, 1, time);
  return inertia;
}

/**
 * Steps a throw at `everyMs` until it lands, answering how far it carried and the frames taken.
 */
function carried(
  inertia: PanInertia,
  from: number,
  everyMs: number,
): { x: number; frames: number } {
  const step = new Float64Array(2);
  let x = 0, frames = 0;
  for (let now = from + everyMs; frames < 10_000; now += everyMs) {
    const moving = inertia.step(now, step);
    x += step[0] ?? 0;
    frames++;
    if (!moving) break;
  }
  return { x, frames };
}

Deno.test("pan inertia: the offset decays as v0 x tau x (1 - exp(-t / tau))", () => {
  assertEquals(inertiaOffset(2, TAU, 0), 0);
  assertAlmostEquals(inertiaOffset(2, TAU, TAU), 2 * TAU * (1 - Math.exp(-1)), 1e-9);
  assertAlmostEquals(inertiaOffset(2, TAU, 1e9), 2 * TAU, 1e-6, "the whole throw is v0 x tau");
  assertEquals(inertiaOffset(2, 0, 100), 0, "no time constant, no throw");
  assertEquals(inertiaOffset(2, TAU, -50), 0, "a clock that steps back carries nothing");
});

Deno.test("pan inertia: a fast release carries the board on and lands on v0 x tau", () => {
  const inertia = dragged(2);
  assert(inertia.release(100, TAU), "thrown");
  assertAlmostEquals(inertia.speedX, 2, 1e-9, "least squares reads the drag's speed");
  const { x, frames } = carried(inertia, 100, 8);
  assertAlmostEquals(x, 2 * TAU, 1e-6, "it lands exactly where the formula ends");
  assertEquals(inertia.moving, false);
  // It stops once under half a pixel is left: well before the curve's tail runs out.
  const tail = TAU * Math.log((2 * TAU) / STOP_DISTANCE);
  assert(frames * 8 <= tail + 8, `stopped in ${frames * 8} ms, about ${Math.round(tail)} ms`);
});

Deno.test("pan inertia: under 0.25 px/ms a release is a placement, not a throw", () => {
  assertEquals(dragged(START_SPEED * 0.9).release(100, TAU), false);
  assertEquals(dragged(START_SPEED * 1.1).release(100, TAU), true);
});

Deno.test("pan inertia: a throw is capped at 6 px/ms, keeping its direction", () => {
  const inertia = new PanInertia();
  for (let time = 0; time <= 96; time += 8) inertia.sample(30 * time, 40 * time, 1, time);
  assert(inertia.release(100, TAU));
  assertAlmostEquals(Math.hypot(inertia.speedX, inertia.speedY), MAX_SPEED, 1e-9);
  assertAlmostEquals(inertia.speedY / inertia.speedX, 40 / 30, 1e-9);
  assertAlmostEquals(carried(inertia, 100, 8).x, MAX_SPEED * (30 / 50) * TAU, 1e-6);
});

Deno.test("pan inertia: a drag held still before it is let go does not throw", () => {
  const inertia = dragged(3, 8, 96);
  assertEquals(inertia.release(96 + HELD_MS + 1, TAU), false, "held 51 ms: no throw");
  const quick = dragged(3, 8, 96);
  assertEquals(quick.release(96 + HELD_MS, TAU), true, "let go within 50 ms: thrown");
});

Deno.test("pan inertia: an interrupt mid throw stops it where it is", () => {
  const inertia = dragged(2);
  inertia.release(100, TAU);
  const step = new Float64Array(2);
  inertia.step(150, step);
  inertia.stop();
  assertEquals(inertia.moving, false);
  step[0] = 99;
  assertEquals(inertia.step(200, step), false, "a stopped throw steps no further");
  assertEquals(step[0], 99, "and writes nothing");
});

Deno.test("pan inertia: reduced motion (no time constant) never throws", () => {
  assertEquals(dragged(4).release(100, 0), false);
  assertEquals(dragged(4).release(100, Number.NaN), false);
});

Deno.test("pan inertia: the throw takes the same path at 60, 120 and 144 Hz", () => {
  const distances = [1000 / 60, 1000 / 120, 1000 / 144].map((every) => {
    const inertia = dragged(2);
    inertia.release(100, TAU);
    return carried(inertia, 100, every).x;
  });
  for (const distance of distances) assertAlmostEquals(distance, 2 * TAU, 1e-6);
  // Part way, each rate has the board at the formula's place for its time.
  const inertia = dragged(2);
  inertia.release(100, TAU);
  const step = new Float64Array(2);
  inertia.step(100 + 200, step);
  assertAlmostEquals(step[0] ?? 0, inertiaOffset(2, TAU, 200), 1e-9);
});

Deno.test("pan inertia: one jittery move does not throw the board off its line", () => {
  const inertia = new PanInertia();
  for (let time = 0; time <= 96; time += 8) {
    // A steady 1 px/ms with one sample 40 pixels off its line.
    inertia.sample(time + (time === 88 ? 40 : 0), 0, 1, time);
  }
  assert(inertia.release(100, TAU));
  assert(inertia.speedX < 1.6, `least squares keeps the speed near 1 (${inertia.speedX})`);
});

Deno.test("pan inertia: only the last 100 ms count, and a zoom that changed never throws", () => {
  const inertia = new PanInertia();
  // A slow start long ago, then a fast last 100 ms: the speed is the fast one.
  inertia.sample(0, 0, 1, -1_000);
  for (let time = 0; time <= 96; time += 16) inertia.sample(3 * time, 0, 1, time);
  assert(inertia.release(100, TAU));
  assertAlmostEquals(inertia.speedX, 3, 1e-9);
  const pinch = new PanInertia();
  for (let time = 0; time <= 96; time += 8) pinch.sample(3 * time, 0, 1 + time / 1000, time);
  assertEquals(pinch.release(100, TAU), false, "a pinch that zoomed does not throw");
});

Deno.test("pan inertia: one move, or moves at one moment, read no speed", () => {
  const one = new PanInertia();
  one.sample(10, 10, 1, 0);
  assertEquals(one.release(5, TAU), false);
  const still = new PanInertia();
  for (let index = 0; index < 4; index++) still.sample(index * 50, 0, 1, 10);
  assertEquals(still.release(12, TAU), false);
});

Deno.test("pan inertia: places and clocks that are not numbers never move the board wrongly", () => {
  for (const value of NUMERIC_EDGES) {
    const inertia = dragged(2);
    inertia.sample(value, value, 1, value);
    inertia.release(value, TAU);
    const step = new Float64Array(2);
    for (let frame = 0; frame < 5; frame++) inertia.step(100 + frame * 8, step);
    assert(Number.isFinite(step[0]) && Number.isFinite(step[1]), `value ${value}`);
  }
  const broken = dragged(2);
  broken.release(100, TAU);
  const step = new Float64Array(2);
  assertEquals(broken.step(Number.NaN, step), false, "a broken clock lands the throw");
  assert(Number.isFinite(step[0]));
});

Deno.test("pan inertia: thousands of samples keep only the last eight", () => {
  const inertia = new PanInertia();
  for (let time = 0; time < 10_000; time++) inertia.sample(time * 0.5, 0, 1, time);
  assert(inertia.release(10_000, TAU));
  assertAlmostEquals(inertia.speedX, 0.5, 1e-9);
});

/**
 * What the heap grew by over `run`, in bytes, taking the smallest of `samples` runs. The engine
 * collects when it chooses, so one reading can hold garbage the test's own calls left (a number
 * the engine boxed, a scavenge that came late): that shows in some readings and not in others,
 * where a real allocation on every call shows in every one of them, so the smallest is what the
 * code under test itself leaves. When the runtime was started with `--expose-gc` each run starts
 * from a collected heap.
 */
function smallestHeapGrowth(run: () => void, samples = 5): number {
  const collect: unknown = Reflect.get(globalThis, "gc");
  let smallest = Number.POSITIVE_INFINITY;
  for (let sample = 0; sample < samples; sample++) {
    if (typeof collect === "function") Reflect.apply(collect, globalThis, []);
    const before = Deno.memoryUsage().heapUsed;
    run();
    smallest = Math.min(smallest, Math.max(0, Deno.memoryUsage().heapUsed - before));
  }
  return smallest;
}

/**
 * The most a thousand throws may grow the heap by, in bytes: a frame that allocated even one small
 * object would leave far more.
 */
const HEAP_LIMIT = 64 * 1024;

Deno.test("pan inertia: a step and a sample allocate nothing", () => {
  const inertia = new PanInertia();
  const step = new Float64Array(2);
  const run = (rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      for (let time = 0; time <= 96; time += 8) inertia.sample(2 * time, 0, 1, time);
      inertia.release(100, TAU);
      let now = 108;
      while (inertia.step(now, step)) now += 8;
    }
  };
  // Warm the code, then count what a thousand throws leave on the heap, the smallest of five.
  run(200);
  const grown = smallestHeapGrowth(() => run(1_000));
  assert(grown < HEAP_LIMIT, `a thousand throws grew the heap by ${grown} bytes`);
});

Deno.test("pan inertia: the heap check sees a run that keeps its allocations, and not one that does nothing", () => {
  const kept: object[] = [];
  // Twelve thousand small arrays held to the end of the run, as a per frame object would be.
  const holding = () => {
    for (let object = 0; object < 12_000; object++) kept.push(new Float64Array(50));
  };
  assert(smallestHeapGrowth(holding) > HEAP_LIMIT, "a run that leaves its allocations is seen");
  kept.length = 0;
  assert(smallestHeapGrowth(() => {}) < HEAP_LIMIT, "a run that does nothing leaves nothing");
});
