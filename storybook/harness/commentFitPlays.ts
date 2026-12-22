/// <reference lib="dom" />
/**
 * @module
 * The Comments panel and a thread's card must hold their words (#1113): no filter label is cut
 * short, no row's text runs past the row, and no pin draws over the open card. The plays measure
 * the page (scroll widths and heights, bounding rectangles and what is on top at a point) rather
 * than look at a picture, so they hold in English, in the longer pseudo-language and with long
 * names and messages.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectTypeStyle } from "./typeStyleChecks.ts";

/**
 * The elements matching `selector`, as a list.
 */
function all(selector: string): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>(selector)];
}

/**
 * Whether two rectangles share any area.
 */
function overlaps(one: DOMRect, other: DOMRect): boolean {
  return one.left < other.right && other.left < one.right && one.top < other.bottom &&
    other.top < one.bottom;
}

/**
 * Throws, naming the element, when its content is wider than it or taller than it.
 */
function expectHolds(element: HTMLElement, what: string): void {
  const text = (element.textContent ?? "").trim().slice(0, 40);
  expectTrue(
    element.scrollWidth <= element.clientWidth,
    `${what} "${text}" is cut short: ${element.scrollWidth} wide in ${element.clientWidth}`,
  );
  expectTrue(
    element.scrollHeight <= element.clientHeight + 1,
    `${what} "${text}" is cut short: ${element.scrollHeight} tall in ${element.clientHeight}`,
  );
}

/**
 * Every filter and sort label of the panel is drawn whole: the items and what is inside them.
 */
function expectFiltersFit(): void {
  const items = all("[data-comments-panel] .nui-segmented-control__item");
  expectEqual(items.length, 6, "the four filters and the two sorts");
  for (const item of items) {
    expectHolds(item, "the filter");
    for (const inner of item.querySelectorAll<HTMLElement>("*")) expectHolds(inner, "the label");
    const box = item.parentElement;
    if (box === null) throw new StoryCheckError("a filter without its control");
    expectTrue(
      item.getBoundingClientRect().right <= box.getBoundingClientRect().right + 1,
      "the filter ends inside its control",
    );
  }
}

/**
 * Every row of the panel holds its lines: the row's button and the place line inside it stay
 * within the row, and the excerpt is cut by whole lines (its box is as tall as the lines it shows).
 */
function expectRowsFit(): void {
  const rows = all("[data-comment-row]");
  expectTrue(rows.length > 0, "the panel draws rows");
  for (const row of rows) {
    const frame = row.getBoundingClientRect();
    const button = row.querySelector<HTMLElement>("button");
    const place = row.querySelector<HTMLElement>("[data-comment-place]");
    if (button === null || place === null) throw new StoryCheckError("a row without its parts");
    expectTrue(
      button.scrollHeight <= button.clientHeight + 1,
      `the row "${
        row.dataset["commentRow"]
      }" holds its lines: ${button.scrollHeight} in ${button.clientHeight}`,
    );
    expectTrue(
      place.getBoundingClientRect().bottom <= frame.bottom + 0.5,
      `the place line of "${row.dataset["commentRow"]}" is inside its row`,
    );
    expectHolds(place, "the place line");
    expectExcerptWhole(button, frame);
  }
}

/**
 * A row's excerpt shows as many whole lines of its text as fit two lines: its box is as tall as
 * the lines the text needs, up to two, and ends inside the row.
 */
function expectExcerptWhole(button: HTMLElement, frame: DOMRect): void {
  const excerpt = button.querySelector<HTMLElement>(".line-clamp-2");
  if (excerpt === null) throw new StoryCheckError("a row without its excerpt");
  const line = Number.parseFloat(getComputedStyle(excerpt).lineHeight);
  const range = document.createRange();
  range.selectNodeContents(excerpt);
  const needed = Math.min(2, Math.round(range.getBoundingClientRect().height / line));
  const box = excerpt.getBoundingClientRect();
  expectTrue(
    box.height >= needed * line - 1,
    `the excerpt shows ${needed} whole lines, not ${box.height}px of them`,
  );
  expectTrue(box.height <= 2 * line + 1, "the excerpt is cut after two lines");
  expectTrue(box.bottom <= frame.bottom + 0.5, "the excerpt ends inside its row");
}

/**
 * No pin is drawn over the open card: where a pin's rectangle meets the card's, what is on top at
 * the middle of the meeting is the card, and the card's own pin does not meet it at all.
 */
function expectNoPinOverCard(): void {
  const card = document.querySelector<HTMLElement>("[data-comment-pin] > div");
  if (card === null) throw new StoryCheckError("no thread card is open");
  const frame = card.getBoundingClientRect();
  for (const button of all("[data-comment-pin] > button")) {
    const rect = button.getBoundingClientRect();
    if (!overlaps(rect, frame)) continue;
    expectTrue(
      button.parentElement !== card.parentElement,
      "the open card's own pin sits beside it, not under it",
    );
    const x = (Math.max(rect.left, frame.left) + Math.min(rect.right, frame.right)) / 2;
    const y = (Math.max(rect.top, frame.top) + Math.min(rect.bottom, frame.bottom)) / 2;
    const top = document.elementFromPoint(x, y);
    expectTrue(
      top !== null && card.contains(top),
      `the pin "${button.getAttribute("aria-label")}" is drawn over the card`,
    );
  }
}

/**
 * Waits for the panel's rows and the open card to be drawn and settled.
 */
async function settled(): Promise<void> {
  await waitUntil(
    () =>
      all("[data-comment-row]").length > 0 &&
      document.querySelector("[data-comment-pin] > div") !== null,
    "the rows and the open card",
  );
  await animationFrames(3);
}

/**
 * The filters, the rows and the open card hold their words, whichever the language and however
 * long the names and messages.
 */
export async function commentsPanelFits(): Promise<void> {
  await settled();
  expectFiltersFit();
  expectRowsFit();
  expectNoPinOverCard();
  // The panel's title, a row's excerpt and its place line sit on their steps of the ramp (#1183).
  expectTypeStyle(document.querySelector("[data-comments-panel] h2"), "heading");
  const row = document.querySelector("[data-comment-row]");
  expectTypeStyle(row?.querySelector(".line-clamp-2"), "body");
  expectTypeStyle(row?.querySelector("[data-comment-place]"), "caption");
}
