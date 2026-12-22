/**
 * @module
 * Tests for the scene's motion (#1724): `sceneMotion` reads the shared motion policy (ADR-0412)
 * and the ladder, with every duration 0 under reduced motion, and `easedValue` moves a value
 * from its start to its end over its time, held to its ends for any clock.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { DURATION, MotionPolicy } from "@notorious/ui/motion";
import { easedValue, sceneMotion } from "../src/canvasMotion.ts";

/**
 * A policy over a system that asks for reduced motion or not.
 */
function policy(reduced: boolean): MotionPolicy {
  const query = { matches: reduced, addEventListener: () => {}, removeEventListener: () => {} };
  return new MotionPolicy({ query, root: null });
}

Deno.test("scene motion: the ladder's durations, and none when motion is reduced", () => {
  const full = sceneMotion(policy(false));
  assertEquals([full.reduced, full.fastMs, full.baseMs, full.slowMs, full.inertiaMs], [
    false,
    DURATION["duration-fast"],
    DURATION["duration-base"],
    DURATION["duration-slow"],
    DURATION["duration-inertia"],
  ]);
  const still = sceneMotion(policy(true));
  assertEquals([still.reduced, still.fastMs, still.baseMs, still.slowMs, still.inertiaMs], [
    true,
    0,
    0,
    0,
    0,
  ]);
  assert(full.outSoft(0.5) > 0.5, "ease-out-soft is past halfway at half the time");
});

Deno.test("scene motion: the Reduce motion setting wins over the system", () => {
  const chosen = policy(false);
  chosen.choose("on");
  assertEquals(sceneMotion(chosen).reduced, true);
  const kept = policy(true);
  kept.choose("off");
  assertEquals(sceneMotion(kept).fastMs, DURATION["duration-fast"]);
});

Deno.test("scene motion: an eased value moves from its start to its end over its time", () => {
  const ease = sceneMotion(policy(false)).standard;
  assertEquals(easedValue(0, 1, 0, 120, ease), 0);
  assertEquals(easedValue(0, 1, 120, 120, ease), 1);
  const middle = easedValue(1, 0, 60, 120, ease);
  assert(middle > 0 && middle < 1);
  assertEquals(easedValue(0, 1, -50, 120, ease), 0, "a clock that steps back draws the start");
  for (const value of NUMERIC_EDGES) {
    const eased = easedValue(0, 1, value, 120, ease);
    assert(eased >= 0 && eased <= 1, `elapsed ${value}: ${eased}`);
    assertEquals(easedValue(0, 1, 10, value > 0 ? 0 : value, ease), 1, `duration ${value}`);
  }
});
