/**
 * @module
 * When the chips may change (agent chat step 5, section 8.4): once per settled change, never while
 * a pointer is down, never after the settler is stopped. A fake clock stands in for the page's.
 */
import { assertEquals } from "@std/assert";
import { createSettler, type SettleTimers } from "../src/chatContextSettle.ts";

/**
 * A clock that runs what is due when told to.
 */
function clock(): { timers: SettleTimers; advance(ms: number): void; pending(): number } {
  let now = 0;
  let next = 1;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    timers: {
      set: (run, ms) => {
        const id = next++;
        due.set(id, { at: now + ms, run });
        return id;
      },
      clear: (handle) => void due.delete(Number(handle)),
    },
    advance(ms) {
      now += ms;
      for (const [id, entry] of [...due]) {
        if (entry.at <= now) {
          due.delete(id);
          entry.run();
        }
      }
    },
    pending: () => due.size,
  };
}

Deno.test("many notices in one beat run once, a beat after the last", () => {
  const time = clock();
  let runs = 0;
  const settler = createSettler(() => runs++, 200, time.timers);
  for (let at = 0; at < 50; at++) {
    settler.schedule();
    time.advance(50);
  }
  assertEquals(runs, 0, "a key repeat keeps pushing it back");
  time.advance(200);
  assertEquals(runs, 1);
  time.advance(1_000);
  assertEquals(runs, 1);
});

Deno.test("nothing runs while a pointer is down: a drag or a lasso settles on pointer up", () => {
  const time = clock();
  let runs = 0;
  const settler = createSettler(() => runs++, 200, time.timers);
  settler.pointer(true);
  for (let at = 0; at < 100; at++) {
    settler.schedule();
    time.advance(100);
  }
  assertEquals(runs, 0);
  assertEquals(time.pending(), 0, "no timer runs during the drag");
  settler.pointer(false);
  time.advance(199);
  assertEquals(runs, 0);
  time.advance(1);
  assertEquals(runs, 1);
});

Deno.test("a pointer that goes down mid-wait holds the run until it is up", () => {
  const time = clock();
  let runs = 0;
  const settler = createSettler(() => runs++, 200, time.timers);
  settler.schedule();
  time.advance(100);
  settler.pointer(true);
  time.advance(1_000);
  assertEquals(runs, 0);
  settler.pointer(false);
  time.advance(200);
  assertEquals(runs, 1);
});

Deno.test("a pointer up with nothing waiting runs nothing", () => {
  const time = clock();
  let runs = 0;
  const settler = createSettler(() => runs++, 200, time.timers);
  settler.pointer(true);
  settler.pointer(false);
  time.advance(1_000);
  assertEquals(runs, 0);
});

Deno.test("a stopped settler never runs, whatever was waiting, and ignores later notices", () => {
  const time = clock();
  let runs = 0;
  const settler = createSettler(() => runs++, 200, time.timers);
  settler.schedule();
  settler.stop();
  time.advance(1_000);
  settler.schedule();
  settler.pointer(false);
  time.advance(1_000);
  assertEquals(runs, 0);
  assertEquals(time.pending(), 0);
});
