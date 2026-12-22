/**
 * @module
 * The waiting helpers: a pause settles after its time and not before, hostile times wait no time
 * or the longest a timer takes, and the next timer turn comes after work already waiting.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, NUMERIC_EDGES } from "#test-kit";
import {
  delay,
  heldDelayMs,
  MAX_DELAY_MS,
  nextTimerTurn,
  TIMER_TURN_EVERY_MS,
  yieldToEventLoop,
} from "../module.ts";

Deno.test("delay: settles after its time, never before, with nothing", async () => {
  const start = performance.now();
  const settled = await delay(20);
  assertEquals(settled, undefined);
  // Timers may fire a millisecond early on Windows' clock, never much earlier.
  assert(performance.now() - start >= 18);
});

Deno.test("delay: zero, negative and NaN wait no time and settle in order", async () => {
  const order: string[] = [];
  await Promise.all([
    delay(Number.NaN).then(() => order.push("nan")),
    delay(-50).then(() => order.push("negative")),
    delay(0).then(() => order.push("zero")),
    delay(-0).then(() => order.push("negative zero")),
  ]);
  assertEquals(order, ["nan", "negative", "zero", "negative zero"]);
});

Deno.test("heldDelayMs: a time past the longest a timer takes is held to it, not fired at once", () => {
  assertEquals(heldDelayMs(250), 250);
  assertEquals(heldDelayMs(0.5), 0.5);
  for (const edge of NUMERIC_EDGES) {
    const held = heldDelayMs(edge);
    assert(held >= 0 && held <= MAX_DELAY_MS, String(edge));
    if (edge > MAX_DELAY_MS) assertEquals(held, MAX_DELAY_MS, String(edge));
    if (!(edge > 0)) assertEquals(held, 0, String(edge));
  }
});

Deno.test("nextTimerTurn: settles after the timers already waiting", async () => {
  const order: string[] = [];
  const waiting = delay(0).then(() => order.push("waiting"));
  const turn = nextTimerTurn().then(() => order.push("turn"));
  order.push("now");
  await Promise.all([waiting, turn]);
  assertEquals(order, ["now", "waiting", "turn"]);
});

Deno.test("yieldToEventLoop: a hundred yields in a row take far less than a hundred timer ticks", async () => {
  // A timer tick is 15.6 ms on Windows, so a hundred yields through timers take about 1.5 s.
  const started = performance.now();
  for (let turn = 0; turn < 100; turn++) await yieldToEventLoop();
  const took = performance.now() - started;
  assertFasterThan(took, 400, `a hundred yields took ${took.toFixed(1)} ms`);
});

Deno.test("yieldToEventLoop: the messages already waiting run before it settles, and yields settle in order", async () => {
  const order: string[] = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = () => order.push("message");
  channel.port2.postMessage(null);
  const first = yieldToEventLoop().then(() => order.push("first"));
  const second = yieldToEventLoop().then(() => order.push("second"));
  await Promise.all([first, second]);
  channel.port1.close();
  channel.port2.close();
  assertEquals(order, ["message", "first", "second"]);
});

Deno.test("yieldToEventLoop: a slicer that only yields still lets a timer run within a timer turn's time", async () => {
  let timerRanAt = -1;
  const started = performance.now();
  setTimeout(() => {
    timerRanAt = performance.now() - started;
  }, 0);
  // A job of many 8 ms slices, yielding between them, which would hold every timer if it only
  // yielded through messages.
  while (performance.now() - started < 400 && timerRanAt < 0) {
    const until = performance.now() + 8;
    while (performance.now() < until);
    await yieldToEventLoop();
  }
  assert(timerRanAt >= 0, "the timer never ran while the job went on");
  assertFasterThan(
    timerRanAt,
    TIMER_TURN_EVERY_MS * 4,
    `the timer waited ${timerRanAt.toFixed(1)} ms`,
  );
});

Deno.test("yieldToEventLoop: never rejects and leaves no port open", async () => {
  await Promise.all(Array.from({ length: 50 }, () => yieldToEventLoop()));
  assert(true);
});
