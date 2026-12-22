/// <reference lib="dom" />
/**
 * @module
 * Play steps for a sticky's size and fitted text, through real keys and gestures: equal stickies
 * holding more words draw smaller type at the same height, and typing into a sticky steps its
 * type down while its height stays, the size seen while editing being the size drawn after
 * (#106); each corner grows a sticky with its shape kept and its text larger (#112).
 */
import type { Point } from "@notorious/canvas";
import { expectDefined, expectNear, expectTrue } from "./assertions.ts";
import { STICKY_FIT_SIZES } from "../../packages/plugin-stickies/src/stickyDrawing.ts";
import { handleOnScreen } from "./handleOnScreen.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, pressKey } from "./gestures.ts";
import {
  FIT_WORD_COUNTS,
  fitStickyId,
  SHORT_WORDS,
  shortWordStickyId,
} from "./stickyFitFixtures.ts";

/**
 * The type size a sticky's card or editor draws its text at now, from its text box.
 */
function drawnSize(id: string): number {
  const box = document.querySelector(
    `[data-block="${CSS.escape(id)}"] [data-sticky-text]`,
  );
  const size = box instanceof HTMLElement
    ? Number(getComputedStyle(box).fontSize.replace("px", ""))
    : NaN;
  return size;
}

/**
 * The height a sticky's card is drawn at on the page, in pixels.
 */
function cardHeight(id: string): number {
  const card = document.querySelector(
    `[data-block="${CSS.escape(id)}"] [data-slot="sticky"]`,
  );
  return card instanceof HTMLElement ? card.getBoundingClientRect().height : NaN;
}

/**
 * The text box of sticky `id` on the page, or null when it has none.
 */
function textBox(id: string): Element | null {
  return document.querySelector(
    `[data-block="${CSS.escape(id)}"] [data-sticky-text]`,
  );
}

/**
 * How many lines the page draws the text of sticky `id` on, from the boxes of its text, and the
 * text it draws; 0 lines when it has none on screen.
 */
function drawnLines(
  id: string,
): { readonly lines: number; readonly text: string } {
  const box = textBox(id);
  if (box === null) return { lines: 0, text: "" };
  const range = document.createRange();
  range.selectNodeContents(box);
  // A line box per line: the tops of the text's boxes, each counted once.
  const tops = new Set(
    [...range.getClientRects()].map((rect) => Math.round(rect.top)),
  );
  return { lines: tops.size, text: box.textContent ?? "" };
}

/**
 * Waits until sticky `id`, holding the one word `word`, draws it whole on one line and inside its
 * text box (#694): no letter wrapped onto a line the sticky cannot show.
 */
export async function wordShowsWhole(id: string, word: string): Promise<void> {
  await waitUntil(() => drawnSize(id) > 0, `${id}'s text drawn`);
  await waitUntil(() => {
    const drawn = drawnLines(id);
    return drawn.text === word && drawn.lines === 1;
  }, `${id} draws "${word}" on one line`);
  const box = textBox(id);
  expectTrue(
    box !== null && box.scrollWidth <= box.clientWidth,
    `${id}'s "${word}" inside its box`,
  );
}

/**
 * Three 200 by 160 stickies holding "Ship", "WWW" and "Mm" each draw every letter of their word
 * on one line (#694).
 */
export async function shortWordsShowWhole(): Promise<void> {
  await settledHarness();
  for (const word of SHORT_WORDS) {
    await wordShowsWhole(shortWordStickyId(word), word);
  }
}

/**
 * Four equal stickies with 1, 10, 100 and 1,000 words: each draws its type no larger than the
 * one before and smaller than the first, every card the same height, and the 1,000 words clipped.
 */
export async function moreWordsSmallerType(): Promise<void> {
  await settledHarness();
  const ids = FIT_WORD_COUNTS.map(fitStickyId);
  await waitUntil(
    () => ids.every((id) => drawnSize(id) > 0),
    "every sticky's text drawn",
  );
  // Each sticky's type is no larger than the one before, and the last smaller than the first.
  const sizes = ids.map(drawnSize);
  for (let index = 1; index < sizes.length; index++) {
    expectTrue(
      (sizes[index] ?? 0) <= (sizes[index - 1] ?? 0),
      `${ids[index]} at ${sizes[index]} is no larger than ${ids[index - 1]} at ${sizes[index - 1]}`,
    );
  }
  expectTrue(
    (sizes.at(-1) ?? 0) < (sizes[0] ?? 0),
    `the type steps down: ${sizes.join(", ")}`,
  );
  // Every sticky keeps the same height, and the longest is clipped rather than grown.
  const first = cardHeight(ids[0] ?? "");
  for (const id of ids) {
    expectNear(cardHeight(id), first, 1, `${id} keeps the sticky's height`);
  }
  const clipped = document.querySelector(
    `[data-block="${CSS.escape(ids.at(-1) ?? "")}"] [data-fit]`,
  );
  expectTrue(
    clipped?.getAttribute("data-fit") === "clipped",
    "1,000 words are clipped",
  );
}

/**
 * Typing into the one-word sticky: its type steps down as words go in, its height stays, and the
 * size the editor showed last is the size its card draws once the edit ends.
 */
export async function typingStepsTheTypeDown(): Promise<void> {
  const state = await settledHarness();
  const id = fitStickyId(1);
  const height = cardHeight(id);
  const before = drawnSize(id);
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  // Open it and type a sentence: the type steps down, the height stays.
  await pressKey("Enter");
  const view = await editorOf(id);
  typeText(
    view,
    " and then a good many more words go into the sticky as it is typed",
  );
  await waitUntil(
    () => drawnSize(id) < before,
    `${id}'s type to step down from ${before}`,
  );
  const editing = drawnSize(id);
  expectNear(
    cardHeight(id),
    height,
    1,
    `${id} keeps its height while typed into`,
  );
  // Leave the edit: the card draws the size the editor last showed, at the same height.
  await pressOn(view, "Escape");
  await waitUntil(
    () =>
      document.querySelector(
        `[data-block="${CSS.escape(id)}"][data-editing]`,
      ) === null,
    `${id}'s edit to end`,
  );
  await waitUntil(
    () => drawnSize(id) === editing,
    `${id}'s card at the size typed, ${editing}`,
  );
  expectNear(
    cardHeight(id),
    height,
    1,
    `${id} keeps its height after the edit`,
  );
}

/**
 * Which way each corner moves to grow a block.
 */
const OUTWARD: Readonly<Record<"nw" | "ne" | "se" | "sw", Point>> = Object
  .freeze({
    nw: { x: -1, y: -1 },
    ne: { x: 1, y: -1 },
    se: { x: 1, y: 1 },
    sw: { x: -1, y: 1 },
  });

/**
 * Each corner of a sticky dragged outwards (#112, ADR-0086): the sticky grows with its shape
 * kept, and its text, fitted again, is drawn larger.
 */
export async function eachCornerScalesTheSticky(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  const first = expectDefined(state.block(id), `${id} before`);
  const ratio = first.w / first.h;
  for (const handle of ["se", "sw", "ne", "nw"] as const) {
    // Drag the corner outwards by two fifths of the sticky's width on screen.
    const before = expectDefined(state.block(id), `${id} before ${handle}`);
    const size = drawnSize(id);
    const bounds = expectDefined(
      state.blockBounds(id),
      `${id}'s bounds on screen`,
    );
    // The handle is where the scene drew it, outside the sticky (ADR-0418), once the last frame is in.
    await animationFrames(3);
    const corner = handleOnScreen(state, handle);
    const travel = bounds.w * 0.4;
    await dragOnCanvas(state.canvas, corner, {
      x: corner.x + OUTWARD[handle].x * travel,
      y: corner.y + OUTWARD[handle].y * travel,
    });
    // It grew, kept its shape, and its text was fitted again at a larger size.
    await state.settled();
    await waitUntil(
      () => (state.block(id)?.w ?? 0) > before.w,
      `${id} to grow from its ${handle} corner`,
    );
    const after = expectDefined(state.block(id), `${id} after ${handle}`);
    expectNear(
      after.w / after.h,
      ratio,
      0.02,
      `${id}'s shape after its ${handle} corner`,
    );
    // The text is larger, unless it already sat at the largest size a sticky fits (64): a sticky
    // grown by three corners has reached it, and the fit then holds there.
    await waitUntil(
      () => drawnSize(id) > size || size >= STICKY_FIT_SIZES.largest,
      `${id}'s text larger than ${size} after ${handle}`,
    );
  }
}

/**
 * Four short lines typed into a sticky show no scroll bar inside it (#1814, parity_03): the
 * editor's text box keeps its whole width, so the lines keep the wrap the fit chose, and its bar
 * is hidden while the text fits.
 */
export async function shortLinesShowNoScrollBar(): Promise<void> {
  const state = await settledHarness();
  const id = fitStickyId(1);
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  await pressKey("Enter");
  const view = await editorOf(id);
  typeText(view, "\ntwo\nthree\nfour\n");
  const textBox = () =>
    document.querySelector<HTMLElement>(
      `[data-block="${CSS.escape(id)}"][data-editing] [data-sticky-text]`,
    );
  await waitUntil(() => textBox() !== null, `${id}'s text box while edited`);
  const box = expectDefined(textBox() ?? undefined, `${id}'s text box`);
  // Once the four lines fit, the box hides its bar and keeps its whole width.
  await waitUntil(
    () => box.dataset["fit"] === "fits",
    `${id}'s four lines to fit`,
  );
  expectTrue(
    getComputedStyle(box).scrollbarWidth === "none",
    `${id}'s editor hides its bar while the text fits`,
  );
  expectTrue(
    box.offsetWidth - box.clientWidth === 0,
    `no scroll bar narrows ${id}'s text: ${box.offsetWidth} against ${box.clientWidth}`,
  );
  await pressOn(view, "Escape");
}
