/// <reference lib="dom" />
/**
 * @module
 * Play steps for contrast (#130): every palette fill and a few custom ones, each with its text at
 * Auto, drawn by the kit's cards with text that reads at 4.5:1 or better on its fill, in the theme
 * shown; a white note's light gray text opening its Text color item with a warning naming both
 * ratios; and 100 styled blocks whose text still reads after the theme switches to dark and back.
 */
import { contrastRatio } from "@notorious/common";
import { cssColorToNumber } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { openWithPointer } from "./popoverPlays.ts";
import { selectAndSeeToolbar, toolbarAtRest } from "./toolbarPlays.ts";

/**
 * A note's Text color item.
 */
const TEXT_COLOR = "style.textColor.board.custom.textOpacity.style";

/**
 * A computed color as `#rrggbb`, or undefined for one that is not opaque or not read.
 */
export function opaqueHex(text: string): string | undefined {
  const alpha = /^rgba\([^)]*,\s*([\d.]+)\)$/.exec(text)?.[1];
  if (alpha !== undefined && Number(alpha) < 1) return undefined;
  const value = cssColorToNumber(text);
  return value === undefined ? undefined : `#${value.toString(16).padStart(6, "0")}`;
}

/**
 * The background an element's text is drawn on: the first opaque background up from it.
 */
export function backgroundUnder(element: Element): string | undefined {
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    const hex = opaqueHex(getComputedStyle(at).backgroundColor);
    if (hex !== undefined) return hex;
  }
  return undefined;
}

/**
 * The text the last card read drew lowest, its element, words and colors, for a failure to name.
 */
const WORST = { text: "" };

/**
 * The lowest contrast of any text a card draws with what it is drawn on, or undefined for a card
 * with no text read.
 */
function lowestInk(card: Element): number | undefined {
  let lowest: number | undefined;
  let worst = "";
  for (const element of [card, ...card.querySelectorAll("*")]) {
    const text = [...element.childNodes].some((node) =>
      node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== ""
    );
    if (!text) continue;
    const ink = opaqueHex(getComputedStyle(element).color);
    const under = backgroundUnder(element);
    if (ink === undefined || under === undefined) continue;
    const ratio = contrastRatio(ink, under);
    if (lowest === undefined || ratio < lowest) {
      worst = `${element.tagName}.${element.className} "${
        element.textContent?.slice(0, 20)
      }" ${ink} on ${under}`;
    }
    lowest = lowest === undefined ? ratio : Math.min(lowest, ratio);
  }
  WORST.text = worst;
  return lowest;
}

/**
 * Checks the cards of `ids` that are drawn: each one's text reads at 4.5:1 or better. Answers
 * how many were checked.
 */
function expectInkReads(ids: readonly string[], what: string): number {
  let checked = 0;
  for (const id of ids) {
    const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`)
      ?.firstElementChild;
    if (card === null || card === undefined) continue;
    const ratio = lowestInk(card);
    if (ratio === undefined) continue;
    checked++;
    expectTrue(
      ratio >= 4.5,
      `${what}: ${id}'s text at ${ratio.toFixed(2)}:1 ${WORST.text}`,
    );
  }
  return checked;
}

/**
 * Every fill on the contrast board, its text at Auto, reads at 4.5:1 or better on the kit's cards.
 */
export async function everyFillReads(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(4);
  expectTrue(state.kitCardsDrawn(), "the kit's cards drawn");
  const ids = state.blocks().map((block) => block.id).filter((id) => id.startsWith("fill-"));
  const checked = expectInkReads(ids, "a fill's own ink");
  expectTrue(checked >= 20, `the cards on screen checked, not ${checked}`);
}

/**
 * The white note's light gray text: its Text color popover opens with a warning naming both
 * ratios, and still offers every color.
 */
export async function lowTextWarns(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "low-text");
  const popup = await openWithPointer(TEXT_COLOR);
  const warning = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="contrast-warning"]') ??
      undefined,
    "the contrast warning",
  );
  const words = warning.textContent ?? "";
  expectTrue(
    /^Low contrast: \d+\.\d:1 in light, \d+\.\d:1 in dark\. Text reads at 4\.5:1\.$/
      .test(words),
    `the warning's words: ${words}`,
  );
  expectTrue(warning.getAttribute("role") === "status", "the warning read out");
  expectTrue(
    popup.querySelectorAll("[data-swatch]").length > 20,
    "every color still offered",
  );
  await toolbarAtRest();
}

/**
 * Sets the page's theme and waits for the scene and the cards to draw it.
 */
async function showTheme(theme: "light" | "dark"): Promise<void> {
  document.documentElement.setAttribute("data-theme", theme);
  await waitUntil(
    () => document.documentElement.getAttribute("data-theme") === theme,
    `the ${theme} theme`,
  );
  await animationFrames(6);
}

/**
 * 100 styled blocks: their text reads at 4.5:1 or better in the theme shown, then in dark, then
 * in light, the theme switched under them.
 */
export async function themeSwitchKeepsInkReadable(): Promise<void> {
  const state: HarnessState = await settledHarness();
  const start = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const ids = state.blocks().map((block) => block.id);
  expectTrue(ids.length === 100, `100 blocks, not ${ids.length}`);
  for (
    const theme of [start, start === "dark" ? "light" : "dark", start] as const
  ) {
    await showTheme(theme);
    const checked = expectInkReads(ids, `in ${theme}`);
    expectTrue(checked >= 20, `cards checked in ${theme}, not ${checked}`);
  }
}
