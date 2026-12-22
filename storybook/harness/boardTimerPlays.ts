/// <reference lib="dom" />
/**
 * @module
 * The board timer's plays (#993, ADR-0240), on the timer story (boardTimerStory.tsx) and on the
 * chrome story (chromeStory.tsx): the person's own timer counting down, paused and resumed, a
 * minute added and stopped; a paused one holding its time; someone else's with its controls
 * dimmed and named for its owner; one ending with exactly one chime and "Time is up" said; and
 * the View menu's Timer row starting one on the board.
 */
import { delay } from "@notorious/common";
import { SHOWN_TIMER } from "../../packages/plugin-timers/src/timerShown.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { TIMER_CALLS, TIMER_CHIMES } from "./boardTimerStory.tsx";
import { byId, chromeReady, menuNamed, menuRow, pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The timer card on the page, or null.
 */
function card(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-board-timer]");
}

/**
 * The time the card shows.
 */
function shownTime(): string {
  return card()?.querySelector("[data-timer-text]")?.textContent?.trim() ?? "";
}

/**
 * The card's button named `label`, by its accessible name or, for +1 min, its words.
 */
function control(label: string): HTMLButtonElement {
  const words = label === "Add a minute" ? "+1 min" : label;
  const buttons = [
    ...(card()?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ];
  const button = buttons.find((each) =>
    each.getAttribute("aria-label") === label ||
    (each.textContent ?? "").trim() === words
  );
  if (button === undefined) throw new StoryCheckError(`no ${label} button`);
  return button;
}

/**
 * Seconds in an `mm:ss` or `h:mm:ss` text.
 */
function seconds(text: string): number {
  return text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/**
 * The commands the card ran, by name.
 */
function ran(): string[] {
  return TIMER_CALLS.map((call) => call.command);
}

/**
 * The person's own running timer: it counts down once a second, Pause holds it, +1 min adds a
 * minute, Resume runs it on, and Stop takes the card away.
 */
export async function timerRunsAndPauses(): Promise<void> {
  await waitUntil(() => card() !== null, "the timer card");
  expectEqual(card()?.dataset["boardTimer"], "own", "the person's own timer");
  expectTrue(
    (card()?.textContent ?? "").includes("Started by you"),
    "started by the person",
  );
  const first = seconds(shownTime());
  expectTrue(
    first <= 300 && first >= 298,
    `about five minutes left, read ${shownTime()}`,
  );
  await waitUntil(() => seconds(shownTime()) < first, "the time counting down");
  // Pause must freeze the shown time for longer than a tick.
  await pressWithMouse(control("Pause the timer"));
  await waitUntil(() => card()?.dataset["paused"] === "", "the card paused");
  const held = shownTime();
  await delay(1_200);
  expectEqual(shownTime(), held, "paused, the time holds");
  await pressWithMouse(control("Add a minute"));
  await waitUntil(
    () => seconds(shownTime()) === seconds(held) + 60,
    "a minute more",
  );
  await pressWithMouse(control("Resume the timer"));
  await waitUntil(
    () => card()?.dataset["paused"] === undefined,
    "the card running",
  );
  await pressWithMouse(control("Stop the timer"));
  await waitUntil(() => card() === null, "the card gone");
  expectEqual(
    ran().join(", "),
    "app.timer.pause, app.timer.add_minute, app.timer.resume, app.timer.stop",
    "each press ran its command",
  );
}

/**
 * The person's own paused timer: it holds its time and offers Resume, which runs it on.
 */
export async function timerHoldsWhilePaused(): Promise<void> {
  await waitUntil(() => card() !== null, "the timer card");
  expectEqual(shownTime(), "00:20", "the time held");
  expectTrue(
    (card()?.getAttribute("aria-label") ?? "").endsWith(", paused"),
    "named paused",
  );
  await delay(1_200);
  expectEqual(shownTime(), "00:20", "still held a second later");
  await pressWithMouse(control("Resume the timer"));
  await waitUntil(() => seconds(shownTime()) < 20, "running again");
  expectEqual(ran().join(", "), "app.timer.resume", "Resume ran its command");
}

/**
 * Someone else's timer: named for its owner, each control dimmed, and a press runs nothing.
 */
export async function timerOfSomeoneElse(): Promise<void> {
  await waitUntil(() => card() !== null, "the timer card");
  expectEqual(card()?.dataset["boardTimer"], "other", "someone else's timer");
  expectTrue(
    (card()?.textContent ?? "").includes("Started by Ayo"),
    "Started by Ayo",
  );
  expectEqual(
    card()?.getAttribute("title"),
    "Only Ayo can change it",
    "why it is dimmed",
  );
  for (const label of ["Pause the timer", "Add a minute", "Stop the timer"]) {
    expectTrue(control(label).disabled, `${label} dimmed`);
    control(label).click();
  }
  expectEqual(TIMER_CALLS.length, 0, "a dimmed control runs nothing");
  await waitUntil(
    () => seconds(shownTime()) < 600,
    "Ayo's timer counting down here too",
  );
}

/**
 * A timer at its end: it reaches 00:00, plays one chime, says "Time is up", and plays no more;
 * a minute added runs it again.
 */
export async function timerEndsWithOneChime(): Promise<void> {
  await waitUntil(() => card() !== null, "the timer card");
  const announcer = () =>
    card()?.querySelector("[data-timer-announcer]")?.textContent?.trim() ?? "";
  expectEqual(announcer(), "", "nothing said while it runs");
  expectEqual(TIMER_CHIMES.length, 0, "no chime yet");
  await waitUntil(() => TIMER_CHIMES.length > 0, "the chime at the end");
  expectEqual(shownTime(), "00:00", "the time is up");
  await waitUntil(() => announcer() === "Time is up", "Time is up said");
  expectEqual(card()?.dataset["ended"], "", "drawn ended");
  await delay(1_500);
  expectEqual(TIMER_CHIMES.length, 1, "one chime for one end");
  await pressWithMouse(control("Add a minute"));
  await waitUntil(() => shownTime() === "01:00", "a minute more to run");
  await waitUntil(() => announcer() === "", "the announcement cleared");
  expectEqual(TIMER_CHIMES.length, 1, "no chime for the minute added");
}

/**
 * The View menu's Timer row on the board opens the setup (#1908): Start with its 5 minutes starts
 * the person's timer, drawn at the top middle; its Stop takes it away.
 */
export async function timerFromBoardMenu(): Promise<void> {
  await chromeReady();
  expectEqual(card(), null, "no timer at first");
  await pressWithMouse(byId("board-island-menu"));
  await waitUntil(() => menuNamed("Board menu") !== null, "the board menu");
  await pressWithMouse(menuRow("Timer"));
  await waitUntil(() => document.querySelector("[data-timer-setup]") !== null, "the setup");
  const start = [...document.querySelectorAll<HTMLButtonElement>("[data-timer-setup] button")]
    .find((button) => (button.textContent ?? "").trim() === "Start");
  if (start === undefined) throw new StoryCheckError("no Start button");
  await pressWithMouse(start);
  await waitUntil(() => card() !== null, "the timer card on the board");
  expectTrue(seconds(shownTime()) >= 298, `five minutes, read ${shownTime()}`);
  expectEqual(SHOWN_TIMER.shown?.own, true, "the person's own timer");
  // Centered over the board it floats on.
  const part = card()?.parentElement;
  const board = part?.offsetParent?.getBoundingClientRect();
  const box = card()?.getBoundingClientRect();
  expectTrue(
    board !== undefined && box !== undefined,
    "the card and its board measured",
  );
  const off = (box?.left ?? 0) + (box?.width ?? 0) / 2 -
    ((board?.left ?? 0) + (board?.width ?? 0) / 2);
  expectTrue(Math.abs(off) < 2, `at the top middle, ${off} px off`);
  await pressWithMouse(control("Stop the timer"));
  await waitUntil(() => card() === null, "the timer stopped");
}
