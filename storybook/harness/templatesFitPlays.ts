/// <reference lib="dom" />
/**
 * @module
 * The Templates dialog must hold its words (#1184): every row's action labels, its name and its
 * block count are drawn whole, its actions sit under its text rather than beside it, and its
 * description shows at least one whole line, wrapping to a second. The plays measure the page
 * (scroll widths, bounding rectangles and line heights) rather than look at a picture, so they
 * hold in English and in the longer pseudo-language. They measure after the dialog's entrance has
 * finished, since a box read while it scales in is smaller than it will be.
 */
import { expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The elements matching `selector` inside `root`, as a list.
 */
function all(root: ParentNode, selector: string): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(selector)];
}

/**
 * Throws, naming the element, when its content is wider than it.
 */
function expectWhole(element: HTMLElement, what: string): void {
  const text = (element.textContent ?? "").trim().slice(0, 40);
  expectTrue(
    element.scrollWidth <= element.clientWidth,
    `${what} "${text}" is cut short: ${element.scrollWidth} wide in ${element.clientWidth}`,
  );
}

/**
 * A row's actions are under its text, each label whole, and the row holds them.
 */
function expectActionsWhole(row: HTMLElement): void {
  const actions = row.querySelector<HTMLElement>(".nui-list-row__actions");
  const text = row.querySelector<HTMLElement>(".nui-list-row__title");
  if (actions === null || text === null) throw new StoryCheckError("a row without its parts");
  expectTrue(
    actions.getBoundingClientRect().top >= text.getBoundingClientRect().bottom - 0.5,
    "a row's actions sit under its name, not beside it",
  );
  const buttons = all(actions, ".nui-button");
  expectTrue(buttons.length > 0, "a row draws its actions");
  for (const button of buttons) {
    expectWhole(button, "the action");
    for (const inner of all(button, "*")) expectWhole(inner, "the action's label");
    expectTrue(
      button.getBoundingClientRect().right <= row.getBoundingClientRect().right + 0.5,
      "an action ends inside its row",
    );
  }
}

/**
 * A row's description shows at least one whole line, and two at most.
 */
function expectDescriptionReadable(row: HTMLElement): void {
  const description = row.querySelector<HTMLElement>(".nui-list-row__description");
  if (description === null) return;
  const line = Number.parseFloat(getComputedStyle(description).lineHeight);
  const box = description.getBoundingClientRect();
  expectTrue(box.height >= line - 1, `the description shows a whole line, not ${box.height}px`);
  expectTrue(box.height <= 2 * line + 1, "the description is cut after two lines");
  expectWhole(description, "the description");
}

/**
 * Every row of the dialog holds its name, its block count, its description and its actions.
 */
function expectRowsFit(): void {
  const rows = all(document, "[role='dialog'] .nui-list-row");
  expectTrue(rows.length > 0, "the dialog draws rows");
  for (const row of rows) {
    const name = row.querySelector<HTMLElement>(".nui-list-row__name");
    if (name !== null) expectWhole(name, "the name");
    const meta = row.querySelector<HTMLElement>(".nui-list-row__meta");
    if (meta !== null) expectWhole(meta, "the block count");
    expectDescriptionReadable(row);
    expectActionsWhole(row);
  }
}

/**
 * The Templates dialog's rows hold their words, whichever the language.
 */
export async function templatesDialogFits(): Promise<void> {
  await waitUntil(
    () => all(document, "[role='dialog'] .nui-list-row__actions .nui-button").length > 0,
    "the dialog's rows and their actions",
  );
  await animationFrames(3);
  // The dialog scales in, and a box measured on the way is scaled with it (a 20 px line read as
  // 16.9 px), so the rows are measured once its entrance has finished. A finished animation stays
  // listed while it holds its last frame, so only the ones still playing are waited for.
  const dialog = document.querySelector<HTMLElement>("[role='dialog']");
  if (dialog === null) throw new StoryCheckError("no dialog");
  await waitUntil(
    () => dialog.getAnimations({ subtree: true }).every((one) => one.playState === "finished"),
    "the dialog's entrance finished",
  );
  expectRowsFit();
}
