/**
 * The board's timer keeper (#993, ADR-0240): each change to the person's own timer sends presence
 * at once and tells the chrome; a running timer is sent again each second until it ends, and a
 * paused or stopped one is not; others' timers heard through presence show when the person runs
 * none; changing a timer the person does not have is refused; closing stops the sending.
 */
import { assert, assertEquals } from "@std/assert";
import { BoardTimerKeeper } from "../src/boardTimerKeeper.ts";
import { type ShownTimer, TIMER_RESEND_MS } from "../src/boardTimer.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * A keeper on a clock the test moves, recording each send, each timer shown and each resend
 * armed; `tick` runs the armed resend once.
 */
function keeper() {
  const clock = { now: 0 };
  const sent: unknown[] = [];
  const shown: (ShownTimer | null)[] = [];
  let resend: (() => void) | null = null;
  const timers = new BoardTimerKeeper({
    now: () => clock.now,
    send: () => sent.push(timers.presence()),
    show: (timer) => shown.push(timer),
    self: () => ({ session: "s1", name: "Sam" }),
    every: (ms, tick) => {
      assertEquals(ms, TIMER_RESEND_MS);
      resend = tick;
      return () => {
        resend = null;
      };
    },
  });
  const tick = () => resend?.();
  return { timers, clock, sent, shown, tick, armed: () => resend !== null };
}

/**
 * Another person's presence, with a timer when one is given.
 */
function other(timer?: PresenceEntry["timer"]): PresenceEntry {
  return {
    kind: "person",
    name: "Ayo",
    session: "s2",
    cursor: null,
    selection: [],
    ...(timer === undefined ? {} : { timer }),
  };
}

Deno.test("timer keeper: a start sends at once, then each second until the end", () => {
  const { timers, clock, sent, shown, tick, armed } = keeper();
  assert(timers.change({ kind: "start", minutes: 1 }));
  assertEquals(sent, [{ left: 60_000, length: 60_000, paused: false }]);
  assertEquals(shown.at(-1)?.own, true);
  assert(armed(), "a running timer is sent again");
  clock.now = 30_000;
  tick();
  assertEquals(sent.at(-1), { left: 30_000, length: 60_000, paused: false });
  clock.now = 61_000;
  tick();
  assertEquals(sent.at(-1), { left: 0, length: 60_000, paused: false }, "the end is sent once");
  assert(!armed(), "an ended timer is not sent again");
});

Deno.test("timer keeper: pause stops the resend, resume and a minute added send again", () => {
  const { timers, clock, sent, tick, armed } = keeper();
  timers.change({ kind: "start", minutes: 2 });
  clock.now = 10_000;
  timers.change({ kind: "pause" });
  assertEquals(sent.at(-1), { left: 110_000, length: 120_000, paused: true });
  assert(!armed());
  clock.now = 50_000;
  timers.change({ kind: "add_minute" });
  assertEquals(sent.at(-1), { left: 170_000, length: 180_000, paused: true });
  timers.change({ kind: "resume" });
  assert(armed());
  clock.now = 51_000;
  tick();
  assertEquals(sent.at(-1), { left: 169_000, length: 180_000, paused: false });
  timers.change({ kind: "stop" });
  assertEquals(sent.at(-1), undefined, "stopped, presence carries no timer");
  assert(!armed());
  assertEquals(timers.own, null);
});

Deno.test("timer keeper: refused: pausing, resuming or extending a timer the person lacks", () => {
  const { timers, sent, shown } = keeper();
  for (const kind of ["pause", "resume", "add_minute", "stop"] as const) {
    assertEquals(timers.change({ kind }), false, kind);
  }
  assertEquals(sent, [], "nothing sent");
  assertEquals(shown, [], "nothing shown");
});

Deno.test("timer keeper: another's timer shows while the person runs none, and goes with them", () => {
  const { timers, shown, clock } = keeper();
  timers.hear([other({ left: 90_000, length: 120_000, paused: false })]);
  assertEquals([shown.at(-1)?.owner, shown.at(-1)?.own], ["s2", false]);
  // The same presence again draws nothing new.
  clock.now = 5_000;
  timers.hear([other({ left: 90_000, length: 120_000, paused: false })]);
  assertEquals(shown.length, 1);
  // The person's own timer takes its place, and stopping it brings the other back.
  timers.change({ kind: "start", minutes: 3 });
  assertEquals(shown.at(-1)?.owner, "s1");
  timers.change({ kind: "stop" });
  assertEquals(shown.at(-1)?.owner, "s2");
  timers.hear([other()]);
  assertEquals(shown.at(-1), null, "their presence without it takes it away");
  assertEquals(timers.shown, null);
});

Deno.test("timer keeper: closing stops the resend and forgets others' timers", () => {
  const { timers, armed } = keeper();
  timers.hear([other({ left: 1_000, length: 1_000, paused: false })]);
  timers.change({ kind: "start", minutes: 5 });
  assert(armed());
  timers.close();
  assert(!armed());
});
