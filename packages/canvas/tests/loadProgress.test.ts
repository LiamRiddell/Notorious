import { assertEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import {
  IDLE,
  type LoadClock,
  LoadProgress,
  type LoadView,
  MAX_FAILURE_LENGTH,
  PILL_DELAY_MS,
} from "../src/loadProgress.ts";

/**
 * A clock the test moves by hand.
 */
function handClock(): LoadClock & { tick(ms: number): void } {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  return {
    now: () => now,
    after: (run, ms) => {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => void timers.delete(id);
    },
    tick(ms) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
  };
}

function watched() {
  const clock = handClock();
  const seen: LoadView[] = [];
  return { clock, seen, progress: new LoadProgress(clock, (view) => seen.push(view)) };
}

Deno.test("load progress: a load that ends within 300 ms never shows the pill", () => {
  const { clock, seen, progress } = watched();
  progress.begin(1_000);
  clock.tick(PILL_DELAY_MS - 1);
  progress.advance(500);
  progress.advance(1_000);
  clock.tick(1_000);
  assertEquals(seen, []);
  assertEquals(progress.view, IDLE);
});

Deno.test("load progress: a slower load shows the pill with its count, then removes it", () => {
  const { clock, seen, progress } = watched();
  progress.begin(1_000);
  clock.tick(PILL_DELAY_MS);
  assertEquals(seen, [{ phase: "loading", loaded: 0, total: 1_000 }]);
  progress.advance(250);
  progress.advance(100);
  progress.advance(1_000);
  assertEquals(seen.at(-2), { phase: "loading", loaded: 250, total: 1_000 });
  assertEquals(seen.at(-1), IDLE);
});

Deno.test("load progress: counts never go back, past the total, or non-numeric", () => {
  const { clock, progress } = watched();
  progress.begin(100);
  clock.tick(PILL_DELAY_MS);
  progress.advance(60);
  progress.advance(10);
  assertEquals(progress.view, { phase: "loading", loaded: 60, total: 100 });
  for (const edge of NUMERIC_EDGES.filter((each) => !Number.isFinite(each) || each < 0)) {
    progress.advance(edge);
  }
  assertEquals(progress.view, { phase: "loading", loaded: 60, total: 100 });
  progress.advance(Number.MAX_SAFE_INTEGER);
  assertEquals(progress.view, IDLE);
});

Deno.test("load progress: nothing to load shows nothing, and advancing without a load does nothing", () => {
  const { clock, seen, progress } = watched();
  progress.begin(0);
  clock.tick(5_000);
  progress.advance(3);
  progress.begin(Number.NaN);
  clock.tick(5_000);
  assertEquals(seen, []);
});

Deno.test("load progress: a failure shows at once, shortened, and Retry begins again", () => {
  const { clock, seen, progress } = watched();
  progress.begin(10);
  progress.fail("x".repeat(MAX_FAILURE_LENGTH * 3));
  const failed = progress.view;
  assertEquals(failed.phase, "failed");
  assertEquals(failed.phase === "failed" ? failed.message.length : 0, MAX_FAILURE_LENGTH);
  // The pending reveal never replaces the failure.
  clock.tick(PILL_DELAY_MS * 2);
  assertEquals(progress.view, failed);
  progress.begin(10);
  assertEquals(progress.view, IDLE);
  clock.tick(PILL_DELAY_MS);
  assertEquals(seen.at(-1), { phase: "loading", loaded: 0, total: 10 });
});

Deno.test("load progress: a failure with no words says what happened", () => {
  const { progress } = watched();
  progress.fail("   ");
  assertEquals(progress.view, { phase: "failed", message: "The board could not be opened." });
});

Deno.test("load progress: a load begun over another starts afresh and the old timer is gone", () => {
  const { clock, seen, progress } = watched();
  progress.begin(10);
  clock.tick(PILL_DELAY_MS - 10);
  progress.begin(20);
  clock.tick(20);
  assertEquals(seen, []);
  clock.tick(PILL_DELAY_MS);
  assertEquals(progress.view, { phase: "loading", loaded: 0, total: 20 });
});

Deno.test("load progress: finishing while idle, or twice, says nothing", () => {
  const { seen, progress } = watched();
  progress.finish();
  progress.finish();
  assertEquals(seen, []);
});
