/// <reference lib="dom" />
/**
 * @module
 * Play steps for the buttons the board's shared header gives a link card and a board link (Open
 * and Zoom to the card, before More): the keyboard reaches each in turn from the board's stop and
 * draws the focus ring on the one it is on and no other, and held down each takes the pressed
 * fill and scale every button takes (#1696). The header is the kit's; these steps hold that the
 * two kinds' buttons are in it and behave as the rest.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { expectPressed } from "./pressedChecks.ts";
import { toolbarShown } from "./toolbarPlays.ts";

/**
 * Presses and releases Tab on `target`, as the keyboard does with the element that has it.
 */
async function tab(target: Element): Promise<void> {
  const fields = { key: "Tab", bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(3);
}

/**
 * The id of the header button the keyboard is on, or null when it is on none.
 */
function focusedAction(): string | null {
  const active = document.activeElement;
  return active instanceof HTMLElement ? active.getAttribute("data-header-button") : null;
}

/**
 * Block `id`'s header button `action`.
 */
function headerButton(id: string, action: string): HTMLElement {
  return expectDefined(
    document.querySelector<HTMLElement>(
      `[data-header-actions="${CSS.escape(id)}"] [data-header-action="${CSS.escape(action)}"]`,
    ) ?? undefined,
    `the ${action} button of ${id}`,
  );
}

/**
 * Block `id` selected: Tab from the board's stop reaches each of `actions` in turn, the focus ring
 * drawn on the one the keyboard is on and on no other.
 */
export async function headerButtonsTakeFocus(
  id: string,
  actions: readonly string[],
): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const stop = expectDefined(
    document.querySelector<HTMLElement>('[data-board-focus][role="application"]') ?? undefined,
    "the board's stop",
  );
  stop.focus();
  const reached: string[] = [];
  let on: Element = stop;
  for (let step = 0; step < 8 && reached.length < actions.length; step++) {
    await tab(on);
    on = expectDefined(document.activeElement ?? undefined, "the focused element");
    const action = focusedAction();
    if (action !== null && actions.includes(action)) {
      reached.push(action);
      expectTrue(
        getComputedStyle(headerButton(id, action)).boxShadow !== "none",
        `the focus ring drawn on ${action}`,
      );
      // The ring leaves the button the keyboard left over a short fade.
      for (const other of actions.filter((each) => each !== action)) {
        await waitUntil(
          () => getComputedStyle(headerButton(id, other)).boxShadow === "none",
          `no ring on ${other}`,
        );
      }
    }
  }
  expectEqual(reached.length, actions.length, `Tab reached ${actions.join(", ")}`);
}

/**
 * The board's button `selector`, held down, takes the pressed fill and scale every button takes
 * (#1696). The buttons the card itself draws are DOM buttons; the header's own are drawn by the
 * canvas, whose pressed look the shared block header's stories hold.
 */
export async function cardButtonTakesThePressedFill(selector: string, what: string): Promise<void> {
  await settledHarness();
  await waitUntil(() => document.querySelector(selector) !== null, what);
  const button = expectDefined(document.querySelector<HTMLElement>(selector) ?? undefined, what);
  await expectPressed(button, "accent-pressed", true, what);
}

/**
 * Selecting a web page's link card shows its header's Open link and Zoom to the card, and a link
 * card selected alone draws no floating bar of its own, the header being its toolbar.
 */
export async function pageCardSelected(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await waitUntil(
    () => document.querySelector(`[data-header-actions="${CSS.escape(id)}"]`) !== null,
    "the header's buttons",
  );
  headerButton(id, "open");
  headerButton(id, "focus");
  await animationFrames(6);
  expectEqual(toolbarShown(), false, "no floating bar over a card whose header is its toolbar");
}

/**
 * A link card locked in place by someone: its padlock badge, no handles, and its header still
 * offers Open link and Zoom to the card.
 */
export async function pageCardLocked(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await waitUntil(() => (state.overlay()?.badges ?? []).length > 0, "the padlock badge");
  expectEqual(state.overlay()?.handles.length, 0, "no handles on a locked card");
  await waitUntil(
    () => document.querySelector(`[data-header-actions="${CSS.escape(id)}"]`) !== null,
    "the header's buttons",
  );
  headerButton(id, "open");
  headerButton(id, "focus");
}

/**
 * Block `id` selected: Tab from the board's stop to the header's `action` button and a press on
 * it, which Enter makes in a browser, so the keyboard alone reaches it.
 */
export async function pressFromTheKeyboard(id: string, action: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  const stop = expectDefined(
    document.querySelector<HTMLElement>('[data-board-focus][role="application"]') ?? undefined,
    "the board's stop",
  );
  stop.focus();
  let on: Element = stop;
  for (let step = 0; step < 8 && focusedAction() !== action; step++) {
    await tab(on);
    on = expectDefined(document.activeElement ?? undefined, "the focused element");
  }
  expectEqual(focusedAction(), action, `Tab reached ${action}`);
  // The browser turns Enter on a focused button into its click, which a synthetic key does not.
  if (on instanceof HTMLElement) on.click();
  await animationFrames(2);
}

/**
 * Presses block `id`'s header button `action` as a person does: a click on the canvas where the
 * button is drawn, since the header's buttons are the scene's own, over everything on the board.
 */
export async function pressHeaderAction(id: string, action: string): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => document.querySelector(`[data-header-actions="${CSS.escape(id)}"]`) !== null,
    "the header's buttons",
  );
  const box = headerButton(id, action).getBoundingClientRect();
  expectTrue(box.width > 0, `the ${action} button shown`);
  const canvas = state.canvas.getBoundingClientRect();
  await clickOnCanvas(state.canvas, {
    x: box.left - canvas.left + box.width / 2,
    y: box.top - canvas.top + box.height / 2,
  });
}

/**
 * Opens block `id`'s title with F2, as `app.selection.rename` does, and answers its field.
 */
async function openTitle(id: string): Promise<import("@codemirror/view").EditorView> {
  const state = await settledHarness();
  state.select([id]);
  await animationFrames(4);
  state.run("app.selection.rename", {});
  const view = await editorOf(id, "title");
  await waitUntil(() => view.hasFocus, "the title field focused");
  expectTrue(view.dom.closest("[data-header-field]") !== null, "the field in the header's place");
  return view;
}

/**
 * F2 on a link card opens its title in the header's place with the card still drawn under it; a
 * name typed and Enter keep it as the card's own title, plain text that names the card, and one
 * Ctrl+Z takes it back; script-shaped text stays text, and Escape keeps a name as Enter does
 * (link-card.md criterion 2).
 */
export async function renameInPlace(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openTitle(id);
  expectTrue(
    document.querySelector(`[data-block="${CSS.escape(id)}"] [data-link-card]`) !== null,
    "the card stays drawn under the field",
  );
  const hostile = "<img src=x onerror=alert(1)>";
  typeText(view, hostile);
  await pressOn(view, "Enter");
  await state.settled();
  expectEqual(state.block(id)?.title, hostile, "the title kept as typed");
  await waitUntil(
    () => document.querySelector(`[data-block="${CSS.escape(id)}"] [data-link-card]`) !== null,
    "the card drawn again",
  );
  const card = expectDefined(
    document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"] [data-link-card]`) ??
      undefined,
    "the card",
  );
  expectEqual(card.getAttribute("aria-label"), hostile, "the typed name names the card");
  expectEqual(card.querySelectorAll("img").length, 0, "script-shaped text is text, no element");
  // One rename is one undo step.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => (state.block(id)?.title ?? "") === "", "one Ctrl+Z takes the name back");
  // A second rename: Enter and Escape both keep what was typed, as every title field does.
  const again = await openTitle(id);
  typeText(again, "Ferry times");
  await pressOn(again, "Escape");
  await state.settled();
  expectEqual(state.block(id)?.title, "Ferry times", "Escape keeps the typed name");
}
