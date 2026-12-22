/**
 * @module
 * The board timer's card as it is drawn (#993, ADR-0240): the time left as mm:ss with who started
 * it, Pause or Resume, +1 min and Stop for the person's own timer, the same dimmed for someone
 * else's, and an accessible name that says the time left. The live region is empty until the
 * timer ends, and the card goes below anything at the top middle of the board. Hostile: a name
 * shaped like markup is text.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { LAST_SECONDS_MS, TimerCard, timerSitsBelow, timerState } from "../src/boardTimerCard.tsx";
import { type ShownTimer, startTimer } from "../src/boardTimer.ts";

/**
 * A timer of `minutes` started at 0, shown as the person's own or Ayo's.
 */
function shown(minutes: number, own: boolean, name = "Ayo"): ShownTimer {
  return { timer: startTimer(minutes, 0), owner: own ? "s1" : "s2", name, own };
}

/**
 * The card drawn at `now` on the page's clock, as static markup.
 */
function cardMarkup(timer: ShownTimer, now = 0): string {
  return renderToStaticMarkup(
    <TimerCard shown={timer} run={() => {}} now={() => now} chime={() => {}} />,
  );
}

Deno.test("timer card: the person's own timer, with its controls lit", () => {
  const markup = cardMarkup(shown(5, true), 30_000);
  assertStringIncludes(markup, ">04:30<");
  assertStringIncludes(markup, 'aria-label="Board timer, 4 minutes and 30 seconds left"');
  assertStringIncludes(markup, "Started by you");
  assertStringIncludes(markup, 'aria-label="Pause the timer"');
  assertStringIncludes(markup, "+1 min");
  assertStringIncludes(markup, 'aria-label="Stop the timer"');
  assertStringIncludes(markup, 'data-board-timer="own"');
  assert(!markup.includes("disabled"), "nothing dimmed");
  assertStringIncludes(markup, 'role="timer"');
});

Deno.test("timer card: someone else's timer, its controls dimmed and its owner named", () => {
  const markup = cardMarkup(shown(65, false), 0);
  assertStringIncludes(markup, ">1:05:00<");
  assertStringIncludes(markup, "Started by Ayo");
  assertStringIncludes(markup, 'title="Only Ayo can change it"');
  assertEquals(markup.match(/disabled=""/g)?.length, 3, "Pause, +1 min and Stop dimmed");
});

Deno.test("timer card: paused, it offers Resume; ended, it reads 00:00 and pulses", () => {
  const paused = {
    ...shown(1, true),
    timer: { left: 20_000, length: 60_000, paused: true, at: 0 },
  };
  const markup = cardMarkup(paused, 999_999);
  assertStringIncludes(markup, ">00:20<");
  assertStringIncludes(markup, 'aria-label="Resume the timer"');
  assertStringIncludes(markup, ", paused");
  const ended = cardMarkup(shown(1, true), 120_000);
  assertStringIncludes(ended, ">00:00<");
  assertStringIncludes(ended, 'data-ended=""');
  assertStringIncludes(ended, 'data-state="ended"');
  // One pulse through the motion policy, never a looping class (#1802).
  assert(!ended.includes("animate-"), "no looping animation class");
});

Deno.test("timer card: an island 48 high, muted while paused, warning for its last 10 seconds (#1802)", () => {
  const running = cardMarkup(shown(5, true), 30_000);
  assertStringIncludes(running, 'data-state="running"');
  assertStringIncludes(running, "h-[var(--island-size)]");
  assertStringIncludes(running, "rounded-[var(--radius-island)]");
  assertStringIncludes(running, "text-mono-medium tabular-nums");
  assertEquals(
    running.match(/rounded-\[var\(--radius-island-item\)\]/g)?.length,
    3,
    "three 40 buttons at 12",
  );
  const last = cardMarkup(shown(1, true), 51_000);
  assertStringIncludes(last, 'data-state="last"');
  assertStringIncludes(last, "text-warning");
  const paused = cardMarkup({
    ...shown(1, true),
    timer: { left: 5_000, length: 60_000, paused: true, at: 0 },
  });
  assertStringIncludes(paused, 'data-state="paused"');
  assertStringIncludes(paused, "tabular-nums text-muted-foreground");
});

Deno.test("timer card: the state at the edges of the last seconds and the end", () => {
  const timer = shown(1, true);
  assertEquals(timerState(timer, LAST_SECONDS_MS + 1), "running");
  assertEquals(timerState(timer, LAST_SECONDS_MS), "last");
  assertEquals(timerState(timer, 1), "last");
  assertEquals(timerState(timer, 0), "ended");
  assertEquals(timerState(timer, -5), "ended");
  assertEquals(timerState({ ...timer, timer: { ...timer.timer, paused: true } }, 5_000), "paused");
});

Deno.test("timer card: hostile: a name shaped like markup is text, a blank one is someone", () => {
  const markup = cardMarkup(shown(1, false, "<img src=x onerror=alert(1)>"), 0);
  assert(!markup.includes("<img"), "no element made from the name");
  assertStringIncludes(markup, "&lt;img");
  assertStringIncludes(cardMarkup(shown(1, false, "   "), 0), "Started by someone");
});

Deno.test("timer card: it goes below whatever sits at the top middle, the way back too (#1254)", () => {
  const none = { find: null, topMiddle: [] };
  assertEquals(timerSitsBelow(none), false, "nothing above it");
  assertEquals(timerSitsBelow({ ...none, topMiddle: ["presence"] }), true, "a plugin's pill");
  assertEquals(
    timerSitsBelow({ ...none, topMiddle: ["presence", "__proto__"] }),
    true,
    "any owner counts, whatever its name",
  );
});
