/**
 * The board timer's model (#993, ADR-0240): starting, pausing, resuming, adding a minute while
 * paused and running, the 6-hour cap and stopping; the time left at any moment, including on two
 * pages whose clocks disagree; the presence round trip; which timer a board shows; the card's
 * text; and hostile values (negative, NaN, Infinity, over 6 hours, left over length, prototype
 * names) clamped without a throw.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import { TIMER } from "@notorious/protocol";
import {
  addMinute,
  type BoardTimer,
  changeTimer,
  clampDuration,
  fromPresence,
  HeardTimers,
  MINUTE_MS,
  pauseTimer,
  resumeTimer,
  sameShown,
  shownTimer,
  startTimer,
  stopTimer,
  timeLeft,
  TIMER_DRIFT_MS,
  TIMER_MAX_MS,
  timerEnded,
  timerText,
  timerWords,
  toPresence,
} from "../src/boardTimer.ts";
import type { PresenceEntry } from "@notorious/app/plugin";

const SELF = { session: "s1", name: "Sam" };

/**
 * A person's presence entry, with a timer when one is given.
 */
function peer(session: string, name: string, timer?: PresenceEntry["timer"]): PresenceEntry {
  return {
    kind: "person",
    name,
    session,
    cursor: null,
    selection: [],
    ...(timer === undefined ? {} : { timer }),
  };
}

Deno.test("board timer: a started timer counts down on the page's clock and stops at 0", () => {
  const timer = startTimer(5, 1_000);
  assertEquals(timer, { left: 300_000, length: 300_000, paused: false, at: 1_000 });
  assertEquals(timeLeft(timer, 1_000), 300_000);
  assertEquals(timeLeft(timer, 61_000), 240_000);
  assertEquals(timeLeft(timer, 301_000), 0);
  assertEquals(timeLeft(timer, 10_000_000), 0, "never below 0");
  assert(timerEnded(timer, 301_000));
  assert(!timerEnded(timer, 300_999));
  assertEquals(timeLeft(timer, 0), 300_000, "a clock that went back counts no time gone");
});

Deno.test("board timer: pause holds the time left, resume runs on from it", () => {
  const paused = pauseTimer(startTimer(5, 0), 60_000);
  assertEquals(paused, { left: 240_000, length: 300_000, paused: true, at: 60_000 });
  assertEquals(timeLeft(paused, 900_000), 240_000, "paused, nothing goes");
  assertEquals(pauseTimer(paused, 99_000), paused, "pausing again changes nothing");
  const resumed = resumeTimer(paused, 500_000);
  assertEquals(resumed, { left: 240_000, length: 300_000, paused: false, at: 500_000 });
  assertEquals(timeLeft(resumed, 530_000), 210_000);
  assertEquals(resumeTimer(resumed, 600_000), resumed, "resuming a running timer changes nothing");
});

Deno.test("board timer: a minute is added to left and length, paused or running", () => {
  const running = addMinute(startTimer(5, 0), 30_000);
  assertEquals(running, { left: 330_000, length: 360_000, paused: false, at: 30_000 });
  const paused = addMinute(pauseTimer(startTimer(1, 0), 45_000), 90_000);
  assertEquals(paused, { left: 75_000, length: 120_000, paused: true, at: 90_000 });
  // A timer that has ended gains a minute to run again.
  const ended = addMinute(startTimer(1, 0), 120_000);
  assertEquals(timeLeft(ended, 120_000), MINUTE_MS);
});

Deno.test("board timer: boundary: 6 hours caps the length, the time left and each minute added", () => {
  const longest = startTimer(360, 0);
  assertEquals(longest.length, TIMER_MAX_MS);
  assertEquals(startTimer(361, 0).length, TIMER_MAX_MS);
  assertEquals(addMinute(longest, 0), {
    left: TIMER_MAX_MS,
    length: TIMER_MAX_MS,
    paused: false,
    at: 0,
  });
  const nearly = addMinute(startTimer(359.5, 0), 0);
  assertEquals(nearly.length, TIMER_MAX_MS);
  assert(nearly.left <= nearly.length);
  assertEquals(startTimer(0, 0).length, 0);
});

Deno.test("board timer: changes as the commands ask, and stop leaves none", () => {
  const started = changeTimer(null, { kind: "start", minutes: 3 }, 0);
  assertEquals(started?.length, 180_000);
  assertEquals(changeTimer(started, { kind: "pause" }, 10_000)?.paused, true);
  assertEquals(changeTimer(started, { kind: "add_minute" }, 0)?.length, 240_000);
  assertEquals(changeTimer(started, { kind: "stop" }, 0), null);
  assertEquals(changeTimer(null, { kind: "pause" }, 0), null, "nothing to pause");
  assertEquals(changeTimer(null, { kind: "resume" }, 0), null);
  assertEquals(changeTimer(null, { kind: "add_minute" }, 0), null);
  assertEquals(stopTimer(), null);
  // Starting again replaces the person's own timer.
  const again = changeTimer(started, { kind: "start", minutes: 1 }, 50_000);
  assertEquals(again, { left: 60_000, length: 60_000, paused: false, at: 50_000 });
});

Deno.test("board timer: the presence round trip keeps the time left", () => {
  const timer = startTimer(5, 1_000);
  const sent = toPresence(timer, 31_400);
  assertEquals(sent, { left: 269_600, length: 300_000, paused: false });
  assert(check(TIMER, sent).ok, "always a value the protocol reads");
  const heard = fromPresence({ timer: sent }, 7_000);
  assertEquals(heard, { left: 269_600, length: 300_000, paused: false, at: 7_000 });
  assertEquals(fromPresence({}, 7_000), null, "no timer, none heard");
  assertEquals(toPresence(pauseTimer(timer, 61_000), 900_000).left, 240_000);
});

Deno.test("board timer: clocks that disagree show the same time left", () => {
  // The owner's clock reads in the millions; the receiver's is hours behind and drifts nothing.
  const owner = startTimer(10, 5_000_000);
  const sent = toPresence(owner, 5_120_000);
  const receiver = present(fromPresence({ timer: sent }, 42), "the timer heard");
  for (const after of [0, 1_000, 60_000, 480_000, 600_000]) {
    assertEquals(timeLeft(receiver, 42 + after), timeLeft(owner, 5_120_000 + after), String(after));
  }
  // A receiver whose clock reads below zero or is NaN still counts from the arrival.
  const early = present(fromPresence({ timer: sent }, -9_000), "the timer heard early");
  assertEquals(timeLeft(early, -8_000), sent.left - 1_000);
  assertEquals(fromPresence({ timer: sent }, Number.NaN)?.at, 0);
});

Deno.test("board timer: the person's own timer shows first, else the latest started by others", () => {
  const heard = new HeardTimers();
  heard.hear([
    peer("s2", "Ayo", { left: 100_000, length: 300_000, paused: false }),
    peer("s3", "Bea", { left: 290_000, length: 300_000, paused: false }),
    peer("s4", "Cy"),
  ], 1_000_000);
  const others = shownTimer(null, SELF, heard.timers);
  assertEquals(
    [others?.owner, others?.name, others?.own],
    ["s3", "Bea", false],
    "Bea started last",
  );
  const own = startTimer(1, 1_000_000);
  assertEquals(shownTimer(own, SELF, heard.timers), {
    timer: own,
    owner: "s1",
    name: "Sam",
    own: true,
  });
  assertEquals(shownTimer(null, SELF, []), null);
  // Two timers started at the same moment go to the lower session id.
  const tied = new HeardTimers();
  tied.hear([
    peer("s9", "Di", { left: 60_000, length: 60_000, paused: false }),
    peer("s5", "Ed", { left: 60_000, length: 60_000, paused: false }),
  ], 0);
  assertEquals(shownTimer(null, SELF, tied.timers)?.owner, "s5");
});

Deno.test("board timer: a timer heard again unchanged or within the drift keeps its count", () => {
  const heard = new HeardTimers();
  const sent = { left: 120_000, length: 300_000, paused: false };
  assert(heard.hear([peer("s2", "Ayo", sent)], 0));
  // Everyone's presence comes again when anyone moves: the same timer is not counted afresh.
  assert(!heard.hear([peer("s2", "Ayo", sent)], 30_000));
  assertEquals(timeLeft(present(heard.timers[0], "Ayo's timer").timer, 30_000), 90_000);
  // The owner's next send, a little late on the wire, keeps the count under way.
  assert(heard.hear([peer("s2", "Ayo", { ...sent, left: 89_900 })], 30_000));
  assertEquals(heard.timers[0]?.timer.at, 0);
  // Beyond the drift, or paused, or a minute longer, it is taken afresh.
  heard.hear([peer("s2", "Ayo", { ...sent, left: 90_000 - TIMER_DRIFT_MS * 2 })], 30_000);
  assertEquals(heard.timers[0]?.timer.at, 30_000);
  heard.hear([peer("s2", "Ayo", { left: 80_000, length: 300_000, paused: true })], 40_000);
  assertEquals(heard.timers[0]?.timer.paused, true);
  // Presence without it, or the owner gone, takes it away.
  assert(heard.hear([peer("s2", "Ayo")], 50_000));
  assertEquals(heard.timers, []);
  heard.hear([peer("s2", "Ayo", sent)], 60_000);
  assert(heard.hear([], 61_000));
  assertEquals(heard.timers, []);
});

Deno.test("board timer: the card's text, mm:ss and h:mm:ss, and its words", () => {
  assertEquals(timerText(300_000), "05:00");
  assertEquals(timerText(299_001), "05:00", "whole seconds rounded up");
  assertEquals(timerText(59_000), "00:59");
  assertEquals(timerText(1), "00:01");
  assertEquals(timerText(0), "00:00");
  assertEquals(timerText(3_600_000), "1:00:00");
  assertEquals(timerText(TIMER_MAX_MS), "6:00:00");
  assertEquals(timerText(3_725_000), "1:02:05");
  assertEquals(timerWords(270_000), "4 minutes and 30 seconds left");
  assertEquals(timerWords(3_661_000), "1 hour, 1 minute, and 1 second left");
  assertEquals(timerWords(0), "Time is up");
});

Deno.test("board timer: hostile: negative, NaN, Infinity and over-long values are clamped", () => {
  for (const value of [-1, Number.NaN, Number.NEGATIVE_INFINITY, -1e300]) {
    assertEquals(clampDuration(value), 0, String(value));
  }
  assertEquals(clampDuration(Number.POSITIVE_INFINITY), TIMER_MAX_MS);
  assertEquals(clampDuration(1e300), TIMER_MAX_MS);
  assertEquals(clampDuration(1.6), 2);
  const wild: BoardTimer = { left: 9e9, length: -4, paused: false, at: Number.NaN };
  assertEquals(timeLeft(wild, Number.POSITIVE_INFINITY), 0);
  assertEquals(
    timeLeft({ left: 9e9, length: 60_000, paused: true, at: 0 }, 0),
    60_000,
    "left over length",
  );
  assertEquals(toPresence(wild, 0), { left: 0, length: 0, paused: false });
  assert(check(TIMER, toPresence({ left: Number.NaN, length: 1e12, paused: true, at: 0 }, 5)).ok);
  assertEquals(startTimer(Number.NaN, 0).length, 0);
  assertEquals(startTimer(-5, Number.POSITIVE_INFINITY), {
    left: 0,
    length: 0,
    paused: false,
    at: 0,
  });
  assertEquals(timerText(Number.NaN), "00:00");
  assertEquals(timerText(Number.POSITIVE_INFINITY), "6:00:00");
  // A presence timer the protocol would refuse, if one ever got through, is clamped too.
  const heard = fromPresence({ timer: { left: 9e9, length: 60_000, paused: false } }, 0);
  assertEquals(heard?.left, 60_000);
});

Deno.test("board timer: hostile: prototype names as sessions and names are kept as plain data", async () => {
  await expectPrototypeUntouched(() => {
    const heard = new HeardTimers();
    const sent = { left: 60_000, length: 60_000, paused: false };
    heard.hear(PROTOTYPE_WORDS.map((word) => peer(word, word, sent)), 0);
    assertEquals(heard.timers.length, PROTOTYPE_WORDS.length);
    const shown = shownTimer(null, SELF, heard.timers);
    assert(shown !== null && PROTOTYPE_WORDS.includes(shown.owner));
    assert(sameShown(shown, { ...shown }));
    assert(!sameShown(shown, null));
    heard.hear([], 1);
    assertEquals(heard.timers, []);
  });
});
