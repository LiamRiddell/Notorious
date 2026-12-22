/// <reference lib="dom" />
/**
 * @module
 * The shape text story's play steps (#1824, shape.md section 9): a row of six default shapes holding
 * one word each draws every card's text at one type size, and the nine basic outlines holding "A
 * longer label here" draw it at one size per box, with words kept whole at any size above the
 * smallest (the card breaks inside a word only there).
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { doubleClickMidWordPlacesCaret } from "./editingPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { NINE_OUTLINES, ONE_WORDS } from "./shapeTextFixture.ts";

/**
 * The text element of the shape card `id`, once it is drawn.
 */
async function textOf(id: string): Promise<HTMLElement> {
  const selector = `[data-block="${CSS.escape(id)}"] [data-shape-text]`;
  await waitUntil(() => document.querySelector(selector) !== null, `the card of ${id}`);
  return expectDefined(
    document.querySelector<HTMLElement>(selector) ?? undefined,
    `the text of ${id}`,
  );
}

/**
 * Six default shapes with one word each draw at one type size, whatever the word.
 */
export async function oneWordsShareOneSize(): Promise<void> {
  await settledHarness();
  const sizes: number[] = [];
  for (const [index, word] of ONE_WORDS.entries()) {
    const text = await textOf(`shape-word-${index}`);
    expectEqual((text.textContent ?? "").trim(), word, `the word of shape ${index}`);
    sizes.push(Number.parseFloat(getComputedStyle(text).fontSize));
  }
  expectEqual(new Set(sizes).size, 1, `one type size for six words, read ${sizes.join(", ")}`);
}

/**
 * The nine basic outlines holding "A longer label here" draw it whole at a size above the smallest:
 * the card wraps at spaces and does not break inside a word.
 */
export async function nineOutlinesKeepWordsWhole(): Promise<void> {
  await settledHarness();
  for (const type of NINE_OUTLINES) {
    const text = await textOf(`shape-text-${type}`);
    const size = Number.parseFloat(getComputedStyle(text).fontSize);
    // The star's text box is its small inner pentagon, so its label may need the smallest size, where
    // a word may break; every other outline keeps its words whole above it.
    if (type !== "star") {
      expectTrue(size > 10, `${type} draws above the smallest size, at ${size}`);
      expectEqual(getComputedStyle(text).overflowWrap, "normal", `${type} breaks no word`);
    }
    expectEqual(text.getAttribute("data-fit"), "fits", `${type} fits its label`);
  }
}

/**
 * A double click on a character of a shape's text puts the caret before it, and Escape leaves the
 * shape selected (#1824, E3).
 */
export async function shapeCaretAtThePress(): Promise<void> {
  const id = "shape-text-rectangle";
  await doubleClickMidWordPlacesCaret(id, 4);
  const state = await settledHarness();
  await waitUntil(() => state.selection().includes(id), "the shape still selected after Escape");
}
