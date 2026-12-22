/**
 * @module
 * The rule that bounds Code Mode's child processes (ADR-0490, in the manner of ADR-0451): at most
 * `maxChildren` alive, a wait for one and then a refusal as busy, and too many failures in a
 * window pause the starting of children, until the pause is over. A child the loader ended
 * itself is no failure.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LimitExceededError } from "@notorious/validation/errors";
import { busyError, ChildSupervisor, MAX_CHILDREN } from "../module.ts";

/**
 * A clock a test moves by hand.
 */
function clock(): { now: () => number; move: (ms: number) => void } {
  let at = 1_000_000;
  return { now: () => at, move: (ms) => at += ms };
}

Deno.test("child supervisor: two children by default, counted from reserve to free", () => {
  const supervisor = new ChildSupervisor();
  assertEquals(supervisor.maxChildren, MAX_CHILDREN);
  assertEquals(MAX_CHILDREN, 2);
  assert(supervisor.mayStart);
  supervisor.reserve();
  supervisor.reserve();
  assertEquals(supervisor.alive, 2);
  assertEquals(supervisor.mayStart, false);
  supervisor.free();
  assertEquals(supervisor.mayStart, true);
  // Freeing more than were reserved never counts below none.
  supervisor.free();
  supervisor.free();
  assertEquals(supervisor.alive, 0);
});

Deno.test("child supervisor: hostile limits are made sane", () => {
  const supervisor = new ChildSupervisor({ maxChildren: 0, maxFailures: -4, waitMs: -1 });
  assertEquals(supervisor.maxChildren, 1);
  assertEquals(supervisor.waitMs, 0);
  supervisor.failed();
  assertEquals(supervisor.pausedForMs > 0, true, "one failure pauses with a limit of one");
  const fractional = new ChildSupervisor({ maxChildren: 2.9 });
  assertEquals(fractional.maxChildren, 2);
});

Deno.test("child supervisor: failures within the window pause the starting, and the pause ends", () => {
  const time = clock();
  const supervisor = new ChildSupervisor({
    maxFailures: 3,
    windowMs: 10_000,
    pauseMs: 5_000,
    now: time.now,
  });
  supervisor.failed();
  supervisor.failed();
  assertEquals(supervisor.mayStart, true);
  supervisor.assertNotPaused();
  supervisor.failed();
  assertEquals(supervisor.mayStart, false);
  assertEquals(supervisor.pausedForMs, 5_000);
  const refused = assertThrows(() => supervisor.assertNotPaused(), LimitExceededError);
  assertEquals(refused.code, "codemode.paused");
  assertEquals(refused.context["retryAfterMs"], 5_000);
  time.move(5_001);
  assertEquals(supervisor.mayStart, true);
  supervisor.assertNotPaused();
});

Deno.test("child supervisor: failures that are spread out never pause", () => {
  const time = clock();
  const supervisor = new ChildSupervisor({ maxFailures: 3, windowMs: 10_000, now: time.now });
  for (let failure = 0; failure < 20; failure += 1) {
    supervisor.failed();
    time.move(6_000);
  }
  assertEquals(supervisor.mayStart, true);
});

Deno.test("child supervisor: a refusal as busy says how long to wait and holds no text from a script", () => {
  const error = busyError(5_000);
  assertEquals(error.code, "codemode.busy");
  assertEquals(error.context["retryAfterMs"], 5_000);
  assertEquals(busyError(0).context["retryAfterMs"], 1_000);
});
