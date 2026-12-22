/// <reference lib="dom" />
/**
 * @module
 * Home's Starred only toggle at a thousand boards (#3068): the page's frames in the second after
 * turning it on, when about nine hundred boards are held, then leave, and the boards that stay
 * glide, and in the second after turning it off, when as many are marked as added. The play
 * publishes every frame's time, and where in the second the longest one falls, so a long frame at
 * the hold's end (`duration-swap`, 160 ms after the press) or the glide's start is told from one
 * at the press.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * How long the page is timed after each press, in milliseconds: the hold (`duration-swap`), the
 * glide that follows it and a margin.
 */
export const TOGGLE_WINDOW_MS = 1_000;

/**
 * One frame: how long it took, and when it ended, in milliseconds after the press.
 */
interface TimedFrame {
  readonly took: number;
  readonly at: number;
}

/**
 * Starred only's button.
 */
function starredButton(root: HTMLElement): HTMLButtonElement {
  const button = [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(
    (each) => /starred/i.test(each.textContent ?? ""),
  );
  return expectDefined(button, "the Starred only button");
}

/**
 * The page's frames over `window` milliseconds from now, each with when it ended.
 */
function framesOver(window: number): Promise<TimedFrame[]> {
  return new Promise((resolve) => {
    const frames: TimedFrame[] = [];
    const start = performance.now();
    let last = start;
    const step = (now: number) => {
      frames.push({ took: now - last, at: now - start });
      last = now;
      if (now - start < window) requestAnimationFrame(step);
      else resolve(frames);
    };
    requestAnimationFrame(step);
  });
}

/**
 * Presses Starred only, and times the frames of the second after.
 */
async function pressAndTime(root: HTMLElement, pressed: boolean): Promise<TimedFrame[]> {
  const button = starredButton(root);
  const timing = framesOver(TOGGLE_WINDOW_MS);
  button.click();
  const frames = await timing;
  await waitUntil(
    () => starredButton(root).getAttribute("aria-pressed") === String(pressed),
    pressed ? "Starred only on" : "Starred only off",
  );
  return frames;
}

/**
 * The longest of `frames`, with the press it came after.
 */
function longestOf(frames: readonly TimedFrame[], press: "on" | "off") {
  const longest = frames.reduce((most, each) => (each.took > most.took ? each : most), {
    took: 0,
    at: 0,
  });
  return { press, took: longest.took, at: longest.at };
}

/**
 * Turns Starred only on and off twice at a thousand boards and publishes the frame times of each
 * second on `globalThis.notoriousHomeToggleProbe`, with the longest frame and when it fell.
 */
export async function starredOnlyHoldsFrames(root: HTMLElement): Promise<void> {
  await waitUntil(() => root.querySelector("[data-entry]") !== null, "the first cards");
  // Warm up: one on and off before the timed ones, so first-use work is not read as the toggle.
  await pressAndTime(root, true);
  await pressAndTime(root, false);
  const on: TimedFrame[][] = [];
  const off: TimedFrame[][] = [];
  for (let round = 0; round < 2; round++) {
    on.push(await pressAndTime(root, true));
    off.push(await pressAndTime(root, false));
  }
  const all = [...on.flat(), ...off.flat()].map((frame) => frame.took);
  expectTrue(all.length >= 100, "the page was timed over enough frames");
  const sorted = [...all].sort((one, other) => one - other);
  const round = (value: number) => Math.round(value * 10) / 10;
  const longest = [
    ...on.map((frames) => longestOf(frames, "on")),
    ...off.map((frames) => longestOf(frames, "off")),
  ].reduce((most, each) => each.took > most.took ? each : most);
  Reflect.set(globalThis, "notoriousHomeToggleProbe", {
    boards: 1_000,
    frames: all.length,
    p95: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
    max: round(sorted.at(-1) ?? 0),
    over16: all.filter((time) => time > 16.7).length,
    longestPress: longest.press,
    longestAt: Math.round(longest.at),
    onTimes: on.flat().map((frame) => round(frame.took)),
    offTimes: off.flat().map((frame) => round(frame.took)),
  });
}
