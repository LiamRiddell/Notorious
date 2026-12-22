/// <reference lib="dom" />
/**
 * @module
 * Scrolling Home at a thousand boards (#3528): the grid and the list scrolled from the top to the
 * end and back in steps of one frame, every page frame timed. The play publishes the times on
 * `globalThis.notoriousHomeScrollProbe`, read by `deno task storybook:home-scroll`.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * How far each frame scrolls, in pixels: a brisk wheel, so rows and cards enter and leave the
 * window on most frames.
 */
export const SCROLL_STEP_PX = 120;

/**
 * The longest one pass over the page runs, in milliseconds. A pass takes about three seconds on a quick
 * machine; where every frame of a thousand boards takes a few hundred milliseconds (a hosted runner that
 * draws in software) the same pass would outlast the story's own timeout, so a pass that has run this long
 * ends where it is. The frames it timed are still the frames of the scrolling, and the play asks only that
 * enough were timed.
 */
export const SCROLL_PASS_CAP_MS = 50_000;

/**
 * The element of `root` that scrolls: the tallest one that overflows vertically.
 */
function scrollerOf(root: HTMLElement): HTMLElement {
  const scrollers = [...root.querySelectorAll<HTMLElement>("*")].filter((element) => {
    const overflow = getComputedStyle(element).overflowY;
    return (overflow === "auto" || overflow === "scroll") &&
      element.scrollHeight > element.clientHeight + 1;
  });
  const tallest = scrollers.reduce<HTMLElement | undefined>(
    (most, each) => (most === undefined || each.scrollHeight > most.scrollHeight ? each : most),
    undefined,
  );
  return expectDefined(tallest, "the scrolling part of Home");
}

/**
 * Presses List and waits for the rows to replace the cards.
 */
async function chooseList(root: HTMLElement): Promise<void> {
  const list = [...root.querySelectorAll<HTMLElement>("button, [role='radio']")].find((element) =>
    element.textContent?.trim() === "List" || element.getAttribute("aria-label") === "List"
  );
  expectDefined(list, "the List choice").click();
  await waitUntil(
    () =>
      root.querySelector("[data-row-key]") !== null &&
      root.querySelector(".nui-board-card[data-entry]") === null,
    "the rows in place of the cards",
  );
}

/**
 * Scrolls `scroller` by one step each page frame to the end and back, answering every frame's time; a
 * pass that has run SCROLL_PASS_CAP_MS ends at the frame it is on.
 */
function scrollTimed(scroller: HTMLElement): Promise<number[]> {
  return new Promise((resolve) => {
    const times: number[] = [];
    const end = scroller.scrollHeight - scroller.clientHeight;
    let direction = 1;
    const began = performance.now();
    let last = began;
    const step = (now: number) => {
      times.push(now - last);
      last = now;
      if (now - began > SCROLL_PASS_CAP_MS) return resolve(times);
      const next = scroller.scrollTop + direction * SCROLL_STEP_PX;
      scroller.scrollTop = Math.max(0, Math.min(end, next));
      if (direction === 1 && scroller.scrollTop >= end) direction = -1;
      if (direction === -1 && scroller.scrollTop <= 0) resolve(times);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
}

/**
 * Scrolls Home's `view` to the end and back twice after a warm-up pass and publishes the frame
 * times: how many, the 95th percentile, the longest and how many ran over 16.7 ms.
 */
export async function scrollHoldsFrames(root: HTMLElement, view: "grid" | "list"): Promise<void> {
  await waitUntil(() => root.querySelector(".nui-board-card[data-entry]") !== null, "the cards");
  if (view === "list") await chooseList(root);
  const scroller = scrollerOf(root);
  await scrollTimed(scroller);
  const timed = [...await scrollTimed(scroller), ...await scrollTimed(scroller)];
  expectTrue(timed.length >= 100, "the page was timed over enough frames");
  const sorted = [...timed].sort((one, other) => one - other);
  const round = (value: number) => Math.round(value * 10) / 10;
  Reflect.set(globalThis, "notoriousHomeScrollProbe", {
    view,
    boards: 1_000,
    frames: timed.length,
    p95: round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] ?? 0),
    max: round(sorted.at(-1) ?? 0),
    over16: timed.filter((time) => time > 16.7).length,
  });
}
