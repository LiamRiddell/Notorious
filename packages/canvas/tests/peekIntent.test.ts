/**
 * @module
 * The peek intent (#771): nothing opens until the pointer has rested on a collapsed card for the
 * delay, a card left or replaced before then never opens, and closing is idempotent. Boundary: the
 * delay to the millisecond, a zero delay. Hostile: ids named like inherited properties, a pointer
 * sweeping thousands of cards, closing while waiting and from inside an event.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { PAGE_PEEK_TIMERS, PEEK_DELAY_MS, PeekIntent, type PeekTimers } from "../src/peekIntent.ts";

interface Harness {
  readonly intent: PeekIntent;
  readonly log: string[];
  readonly timers: { pending: number; started: number };
  advance(milliseconds: number): void;
}

/**
 * An intent on a clock the test steps.
 */
function harness(delay?: number): Harness {
  const log: string[] = [];
  // Timers wait in a map until the test moves the clock past them; each can be called off.
  const tasks = new Map<number, { at: number; run: () => void }>();
  const counts = { pending: 0, started: 0 };
  let now = 0;
  let next = 0;
  const timers: PeekTimers = {
    after: (task, milliseconds) => {
      const key = next++;
      tasks.set(key, { at: now + milliseconds, run: task });
      counts.started++;
      counts.pending = tasks.size;
      return () => {
        tasks.delete(key);
        counts.pending = tasks.size;
      };
    },
  };
  const intent = new PeekIntent(timers, {
    open: (id) => void log.push(`open ${id}`),
    close: () => void log.push("close"),
  }, delay);
  return {
    intent,
    log,
    timers: counts,
    advance: (milliseconds) => {
      now += milliseconds;
      for (const [key, task] of [...tasks]) {
        if (task.at > now) continue;
        tasks.delete(key);
        counts.pending = tasks.size;
        task.run();
      }
    },
  };
}

Deno.test("peek intent: opens after the delay, not a millisecond before", () => {
  const { intent, log, advance } = harness();
  intent.hover("a");
  advance(PEEK_DELAY_MS - 1);
  assertEquals([log, intent.open], [[], null]);
  advance(1);
  assertEquals([log, intent.open], [["open a"], "a"]);
});

Deno.test("peek intent: moving to another card or off before the delay opens nothing", () => {
  const { intent, log, advance, timers } = harness();
  intent.hover("a");
  advance(300);
  intent.hover("b");
  advance(300);
  assertEquals(log, [], "the wait began again for b");
  intent.hover(null);
  advance(1000);
  assertEquals([log, timers.pending], [[], 0]);
});

Deno.test("peek intent: staying on the card keeps one wait and one peek", () => {
  const { intent, log, advance, timers } = harness();
  for (let move = 0; move < 50; move++) intent.hover("a");
  advance(PEEK_DELAY_MS);
  for (let move = 0; move < 50; move++) intent.hover("a");
  assertEquals([log, timers.started], [["open a"], 1]);
});

Deno.test("peek intent: another card closes the peek and waits to open its own", () => {
  const { intent, log, advance } = harness();
  intent.hover("a");
  advance(PEEK_DELAY_MS);
  intent.hover("b");
  assertEquals(log, ["open a", "close"]);
  advance(PEEK_DELAY_MS);
  assertEquals(log, ["open a", "close", "open b"]);
});

Deno.test("peek intent: close answers whether a peek showed, and is safe to repeat", () => {
  const { intent, log, advance } = harness();
  assertEquals(intent.close(), false);
  intent.hover("a");
  assertEquals(intent.close(), false, "a wait is dropped, but no peek was showing");
  advance(1000);
  assertEquals(log, []);
  intent.hover("a");
  advance(PEEK_DELAY_MS);
  assertEquals([intent.close(), intent.close()], [true, false]);
  assertEquals(log, ["open a", "close"]);
});

Deno.test("peek intent: after a close the same card can peek again", () => {
  const { intent, log, advance } = harness();
  intent.hover("a");
  advance(PEEK_DELAY_MS);
  intent.close();
  intent.hover("a");
  advance(PEEK_DELAY_MS);
  assertEquals(log, ["open a", "close", "open a"]);
});

Deno.test("peek intent: a zero delay opens on the first step of the clock", () => {
  const { intent, log, advance } = harness(0);
  intent.hover("a");
  advance(0);
  assertEquals(log, ["open a"]);
});

Deno.test("peek intent: ids named like inherited properties are cards like any other", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const { intent, log, advance } = harness();
      intent.hover(word);
      advance(PEEK_DELAY_MS);
      assertEquals([log, intent.open], [[`open ${word}`], word]);
      assert(intent.close());
    }
  });
});

Deno.test("peek intent: a pointer sweeping thousands of cards leaves no timer behind", () => {
  const { intent, log, advance, timers } = harness();
  for (let card = 0; card < 5000; card++) {
    intent.hover(`card${card}`);
    advance(10);
  }
  assertEquals([log, timers.pending], [[], 1]);
  intent.hover(null);
  assertEquals(timers.pending, 0);
});

Deno.test("peek intent: idle costs no timer, and closing from inside close is safe", () => {
  const { intent, timers } = harness();
  intent.hover(null);
  intent.close();
  assertEquals([timers.started, timers.pending], [0, 0]);
  let reentered = 0;
  const reentrant: PeekIntent = new PeekIntent(
    { after: (task) => (task(), () => {}) },
    {
      open: () => void (reentered += reentrant.close() ? 1 : 0),
      close: () => {},
    },
  );
  reentrant.hover("a");
  assertEquals(reentered, 1);
  assertEquals(reentrant.open, null);
});

Deno.test("peek intent: the page timers wait and can be called off", async () => {
  let ran = 0;
  const off = PAGE_PEEK_TIMERS.after(() => void ran++, 1);
  off();
  await new Promise((done) => setTimeout(done, 10));
  assertEquals(ran, 0);
  PAGE_PEEK_TIMERS.after(() => void ran++, 1);
  await new Promise((done) => setTimeout(done, 20));
  assertEquals(ran, 1);
});
