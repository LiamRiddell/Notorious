/// <reference lib="dom" />
/**
 * @module
 * The zoom card's buttons show their tooltips (#1883): resting on Zoom in shows "Zoom in" above
 * the card, the level names the menu it opens, and no tooltip shows while the zoom menu is open.
 */
import { expectTrue, StoryCheckError } from "./assertions.ts";
import { chromeReady, pressWithMouse } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { namedByItsText } from "../../packages/app/src/documentTooltips.tsx";

/**
 * The zoom card's button whose name starts with `words`.
 */
function zoomButton(words: string): HTMLElement {
  const buttons = [...document.querySelectorAll<HTMLElement>("[data-board-zoom] button")];
  const found = buttons.find((each) => (each.getAttribute("aria-label") ?? "").startsWith(words));
  if (found === undefined) throw new StoryCheckError(`no zoom button "${words}"`);
  return found;
}

/**
 * The island tooltip's words, or null while none shows.
 */
function tipText(): string | null {
  return document.querySelector("[data-island-tooltip]")?.textContent ?? null;
}

/**
 * Rests the pointer on `button`, as a person does.
 */
function rest(button: HTMLElement): void {
  button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
}

/**
 * Zoom in's tooltip names it above the card; the level's names the menu; an open menu shows none.
 */
export async function zoomCardTooltips(): Promise<void> {
  await chromeReady();
  rest(zoomButton("Zoom in"));
  await waitUntil(() => tipText() !== null, "Zoom in's tooltip");
  expectTrue((tipText() ?? "").includes("Zoom in"), `it names the button: ${tipText()}`);
  const bubble = document.querySelector("[data-island-tooltip]")?.getBoundingClientRect();
  const card = document.querySelector("[data-board-zoom] .nui-toolbar")?.getBoundingClientRect();
  expectTrue(
    bubble !== undefined && card !== undefined && bubble.bottom <= card.top,
    "above the card",
  );
  const level = document.querySelector<HTMLElement>("[data-board-zoom] [data-level]");
  if (level === null) throw new StoryCheckError("no zoom level");
  rest(level);
  await waitUntil(() => (tipText() ?? "").includes("Zoom and navigation"), "the level's tooltip");
  await pressWithMouse(level);
  await waitUntil(() => tipText() === null, "no tooltip over the open menu");
}

/**
 * Whether any of the page's tooltips shows: the island's, the rail's or the page's own.
 */
function anyTipShows(): boolean {
  return document.querySelector(
    "[data-island-tooltip], [data-rail-tooltip] [role='tooltip'], [data-document-tooltip]",
  ) !== null;
}

/**
 * The buttons of the board's chrome a person can rest the pointer on: every drawn, enabled button
 * that is not inside a menu or a popup and whose own visible text does not name it already
 * (`namedByItsText`: a text button needs no tooltip, an icon-only one does).
 */
function chromeButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("button")].filter((button) => {
    const box = button.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !button.disabled && !namedByItsText(button) &&
      button.closest("[role='menu'], [data-toolbar-popup], [aria-hidden='true']") === null;
  });
}

/**
 * Whether a tooltip shows within `milliseconds`, by the frame.
 */
async function tipShowsWithin(milliseconds: number, shows: boolean): Promise<boolean> {
  const started = performance.now();
  while (anyTipShows() !== shows) {
    if (performance.now() - started > milliseconds) return false;
    await animationFrames(1);
  }
  return true;
}

/**
 * Every button of the chrome (the rail, the title bar, the board island, the people island and
 * the zoom card) shows a tooltip through the one controller and sets no native title (#1883).
 */
export async function everyChromeButtonHasATooltip(): Promise<void> {
  await chromeReady();
  const missing: string[] = [];
  const titled: string[] = [];
  for (const button of chromeButtons()) {
    const name = button.getAttribute("aria-label") ?? button.textContent?.trim() ?? button.id;
    if (button.hasAttribute("title")) titled.push(name);
    rest(button);
    // The delay is 357 ms; a button that shows none within a second has none.
    if (!(await tipShowsWithin(1000, true))) missing.push(name);
    button.dispatchEvent(
      new PointerEvent("pointerout", { bubbles: true, relatedTarget: null, pointerType: "mouse" }),
    );
    await tipShowsWithin(300, false);
  }
  expectTrue(titled.length === 0, `buttons with a native title: ${titled.join(", ")}`);
  expectTrue(missing.length === 0, `buttons with no tooltip: ${missing.join(", ")}`);
}
