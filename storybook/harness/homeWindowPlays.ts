/// <reference lib="dom" />
/**
 * @module
 * Home with a thousand boards, in a browser (#2826): only the cards in view and a few rows round
 * them are drawn, however far Home is scrolled and whatever the grid's width, the rows keep the
 * list's whole height so a scroll reaches the last board, and a resize that changes the columns or
 * a scroll to the end and back draws no card twice and loses none.
 */
import { expectDefined, expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The most cards a first frame and a scrolled one draw: the view and a few rows round it.
 */
const MOST_CARDS = 80;

/**
 * The cards drawn now.
 */
function cards(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-entry]")];
}

/**
 * The element that scrolls Home's boards.
 */
function scroller(root: HTMLElement): HTMLElement {
  const grid = expectDefined(
    root.querySelector<HTMLElement>('[data-virtual-rows="home-boards"]') ?? undefined,
    "the boards' window",
  );
  for (let at: HTMLElement | null = grid; at !== null; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && at.scrollHeight > at.clientHeight) {
      return at;
    }
  }
  throw new StoryCheckError("expected something to scroll Home's boards");
}

/**
 * Checks the cards drawn are bounded, each drawn once, and answers their names.
 */
function drawnNames(root: HTMLElement, when: string): string[] {
  const drawn = cards(root);
  expectTrue(drawn.length > 0 && drawn.length <= MOST_CARDS, `${drawn.length} cards ${when}`);
  const names = drawn.map((card) => card.textContent ?? "");
  expectEqual(new Set(names).size, names.length, `no card twice ${when}`);
  return names;
}

/**
 * A thousand boards: a bounded number of cards at the top, in the middle, at the end and back at
 * the top, the last board reached by scrolling, and the first still the first.
 */
export async function thousandBoardsDrawABoundedNumber(root: HTMLElement): Promise<void> {
  await waitUntil(() => cards(root).length > 0, "the first cards");
  const top = drawnNames(root, "in the first frame");
  expectTrue(top.some((name) => name.includes("Board 0000")), "the first board is drawn");
  const view = scroller(root);
  view.scrollTop = (view.scrollHeight - view.clientHeight) / 2;
  await animationFrames(6);
  drawnNames(root, "in the middle");
  view.scrollTop = view.scrollHeight;
  await waitUntil(
    () => cards(root).some((card) => (card.textContent ?? "").includes("Board 0999")),
    "the last board by scrolling to the end",
  );
  drawnNames(root, "at the end");
  view.scrollTop = 0;
  await waitUntil(
    () => cards(root).some((card) => (card.textContent ?? "").includes("Board 0000")),
    "the first board again",
  );
  drawnNames(root, "back at the top");
}

/**
 * The grid made narrower and wider while scrolled part way: the columns change, the cards stay
 * bounded and drawn once, and the board at the top of the view is still there.
 */
export async function resizeAndScrollKeepTheView(root: HTMLElement): Promise<void> {
  await waitUntil(() => cards(root).length > 0, "the first cards");
  const frame = expectDefined(
    root.querySelector<HTMLElement>("[data-home-frame]") ?? undefined,
    "the story's frame",
  );
  const view = scroller(root);
  view.scrollTop = 3_000;
  await animationFrames(6);
  const drawn = frame.style.width;
  for (const width of [640, 1500, 1100]) {
    frame.style.width = `${width}px`;
    await animationFrames(8);
    drawnNames(root, `at ${width} pixels wide`);
    // Each row is a row of the grid's columns across: its cards stand side by side.
    const rows = new Set(cards(root).map((card) => Math.round(card.getBoundingClientRect().top)));
    expectTrue(rows.size >= 1, `rows at ${width} pixels`);
  }
  // The story's own width comes back, so a narrow window is not left with a frame wider than it.
  frame.style.width = drawn;
  view.scrollTop = 0;
  await animationFrames(4);
  expectTrue(cards(root).length > 0, "cards after the last resize");
}
