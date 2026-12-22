/// <reference lib="dom" />
/**
 * @module
 * The context toolbar and the menu against what people and other writers do to them (round three
 * of the canvas work, tried adversarially): someone else taking the selected block dims the bar's
 * controls at once and letting go wakes them, without the selection changing; the bar is one Tab
 * stop whose arrows, Home and End move along it and whose Escape gives the keyboard back to the
 * board; More says when its menu is open; a press with the pointer on the bar keeps an edit's
 * caret in its field and leaves the arrows nudging the selection; the selection's menu closes
 * when someone else removes every selected block; and a toggle that is on is drawn in the
 * selection blue, as the rail draws its tool in use.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen } from "./menuPlays.ts";
import {
  kindControls,
  selectAndSeeToolbar,
  toolbarAtRest,
  toolbarControl,
  toolbarElement,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * Presses a control as a mouse does: the pointer and mouse events in order, and, as the browser
 * does when nothing stops the mouse press, the keyboard moved onto the button.
 */
async function pressLikeAMouse(element: HTMLElement): Promise<void> {
  const box = element.getBoundingClientRect();
  const at = {
    clientX: box.left + box.width / 2,
    clientY: box.top + box.height / 2,
  };
  const fields = {
    ...at,
    bubbles: true,
    cancelable: true,
    composed: true,
    button: 0,
  };
  element.dispatchEvent(
    new PointerEvent("pointerdown", { ...fields, buttons: 1 }),
  );
  const kept = element.dispatchEvent(
    new MouseEvent("mousedown", { ...fields, buttons: 1 }),
  );
  // The browser's own default for a mouse press: focus the button pressed.
  if (kept) element.focus();
  element.dispatchEvent(new PointerEvent("pointerup", fields));
  element.dispatchEvent(new MouseEvent("mouseup", fields));
  element.dispatchEvent(new MouseEvent("click", { ...fields, detail: 1 }));
  await animationFrames(2);
}

/**
 * Presses a key where the keyboard is now, as a keyboard does: the board's dispatcher reads the
 * focused element to decide whose key it is.
 */
async function pressWhereFocused(key: string): Promise<void> {
  const target = document.activeElement ?? document.body;
  const fields = { key, bubbles: true, cancelable: true, composed: true };
  target.dispatchEvent(new KeyboardEvent("keydown", fields));
  target.dispatchEvent(new KeyboardEvent("keyup", fields));
  await animationFrames(2);
}

/**
 * The `data-control` of the element with the keyboard, or what it is when it is no control.
 */
function focusedControl(): string {
  const focused = document.activeElement;
  return focused?.getAttribute("data-control") ??
    focused?.tagName.toLowerCase() ?? "none";
}

/**
 * Someone else takes the selected note while its toolbar is shown: Collapse or expand dims at
 * once, its tooltip naming who, and the open menu says "Held by"; they let go and it wakes,
 * all without the selection changing.
 */
export async function lockDimsTheBarAtOnce(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const toggle = () => toolbarControl("collapse.collapse");
  expectTrue(
    !toggle().disabled,
    "the toggle can be pressed before anyone takes the note",
  );
  state.lockBy(id, "Sam");
  await waitUntil(
    () => toggle().disabled,
    "the toggle dimmed once Sam holds the note",
  );
  expectTrue(
    toggle().getAttribute("data-tip-note")?.includes("Held by Sam") === true,
    "its tooltip names who holds it",
  );
  expectSameList(state.selection(), [id], "the selection unchanged");
  state.lockBy(null);
  await waitUntil(
    () => !toggle().disabled,
    "the toggle back once Sam lets go",
  );
}

/**
 * The bar from the keyboard: one Tab stop; Left, Right, Home and End move along it, wrapping;
 * Up and Down do nothing (and never nudge the note); Escape gives the keyboard to the board with
 * the note still selected, and the next Escape clears it.
 */
export async function barMovesByArrows(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const bar = toolbarElement();
  const stops = () => [...bar.querySelectorAll("button")].filter((button) => button.tabIndex === 0);
  expectSameList([stops().length], [1], "one Tab stop on the bar");
  // Tab lands on the stop, as the browser moves focus there.
  expectDefined(stops()[0], "the bar's Tab stop").focus();
  const controls = kindControls("note");
  const first = controls[0];
  expectSameList([focusedControl()], [first], "Tab lands on the first control");
  await pressWhereFocused("ArrowRight");
  expectSameList([focusedControl()], [controls[1]], "Right moves to the next");
  await pressWhereFocused("End");
  expectSameList([focusedControl()], ["more"], "End");
  await pressWhereFocused("ArrowRight");
  expectSameList([focusedControl()], [first], "Right past the end wraps");
  await pressWhereFocused("ArrowLeft");
  expectSameList([focusedControl()], ["more"], "Left before the start wraps");
  await pressWhereFocused("Home");
  expectSameList([focusedControl()], [first], "Home");
  await pressWhereFocused("End");
  expectSameList([focusedControl()], ["more"], "End again");
  expectSameList(
    [stops().length, stops()[0]?.dataset["control"]],
    [1, "more"],
    "the stop moved",
  );
  const before = expectDefined(state.block(id), id);
  await pressWhereFocused("ArrowDown");
  expectSameList([focusedControl()], ["more"], "Down stays");
  const after = expectDefined(state.block(id), id);
  expectSameList(
    [after.x, after.y],
    [before.x, before.y],
    "the note not nudged",
  );
  await pressWhereFocused("Escape");
  expectTrue(!bar.contains(document.activeElement), "Escape leaves the bar");
  expectTrue(
    document.activeElement === state.canvas.parentElement,
    "for the board",
  );
  expectSameList(state.selection(), [id], "with the note still selected");
  await pressWhereFocused("Escape");
  await waitUntil(
    () => state.selection().length === 0,
    "the next Escape clears the selection",
  );
}

/**
 * More says it opened its menu, and says it again when the menu closes.
 */
export async function moreSaysItsMenuIsOpen(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  const more = () => toolbarControl("more");
  expectSameList(
    [more().getAttribute("aria-expanded")],
    ["false"],
    "More closed",
  );
  more().click();
  await waitUntil(menuOpen, "the menu from More");
  await waitUntil(
    () => more().getAttribute("aria-expanded") === "true",
    "More says it is open",
  );
  expectTrue(toolbarShown(), "the bar stays shown under the menu");
  await pressWhereFocused("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  await waitUntil(
    () => more().getAttribute("aria-expanded") === "false",
    "More says it closed",
  );
  await toolbarAtRest();
}

/**
 * A press with the pointer on the bar while the note is edited leaves the keyboard in the
 * edit's field, so what is typed next goes on into the note; and with the edit over, a press on
 * the bar leaves the arrows nudging the note.
 */
export async function pressOnBarKeepsTheKeyboard(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, id);
  await pressWhereFocused("Enter");
  const view = await editorOf(id, "text");
  await waitUntil(() => state.edit().phase === "editing", "the edit open");
  view.focus();
  typeText(view, "first ");
  // In the edit the bar is the note's Markdown row (#203): Bold writes a pair at the caret.
  await pressLikeAMouse(toolbarControl("edit.markdown.marks.bold"));
  await waitUntil(
    () => view.state.doc.toString().endsWith("first ****"),
    "bold's Markdown written by the press",
  );
  expectTrue(
    view.hasFocus,
    "the keyboard still in the note's field after the press",
  );
  expectSameList([state.edit().phase], ["editing"], "the edit still open");
  typeText(view, "second");
  await letTypingSend();
  await pressOn(view, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit over");
  await waitUntil(
    () => (state.block(id)?.text ?? "").includes("first **second**"),
    "every word kept",
  );
  // Out of the edit: a press on the bar, then Right nudges the note as on the board.
  await pressLikeAMouse(toolbarControl("collapse.collapse"));
  await waitUntil(
    () => state.block(id)?.collapsed === true,
    "the note folded by the press",
  );
  expectTrue(
    !toolbarElement().contains(document.activeElement),
    "the bar took no keyboard",
  );
  const before = expectDefined(state.block(id), id);
  await pressWhereFocused("ArrowRight");
  await waitUntil(
    () => (state.block(id)?.x ?? before.x) > before.x,
    "Right nudged the note",
  );
}

/**
 * The selection's menu open on the note, and someone else removes the note: the menu closes
 * rather than stay on screen with nothing in it.
 */
export async function menuClosesWhenItsBlocksGo(id: string): Promise<void> {
  const state = await settledHarness();
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the menu on the note");
  expectSameList(
    state.selection(),
    [id],
    "the note selected by the right-click",
  );
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id } }]),
    "removed",
  );
  await waitUntil(
    () => state.selection().length === 0,
    "the note gone from the selection",
  );
  await waitUntil(() => !menuOpen(), "the empty menu closed");
  expectTrue(!toolbarShown(), "and the bar gone with the note");
}

/**
 * A toggle that is on is drawn on the selection's soft blue, as the rail draws its tool in use,
 * not the kit's black.
 */
export async function onToggleIsSelectionBlue(): Promise<void> {
  const state = await settledHarness();
  state.select(["note-folded"]);
  await waitUntil(toolbarShown, "the toolbar over the folded note");
  const toggle = toolbarControl("collapse.collapse");
  await waitUntil(
    () => toggle.getAttribute("aria-pressed") === "true",
    "the toggle on",
  );
  // The selection's soft blue as this theme resolves it, read from an element painted with it.
  const probe = document.createElement("span");
  probe.style.background = "var(--selection-soft)";
  document.body.append(probe);
  const blue = getComputedStyle(probe).backgroundColor;
  probe.remove();
  expectTrue(
    blue !== "" && blue !== "rgba(0, 0, 0, 0)",
    "the page has a selection blue",
  );
  expectSameList(
    [getComputedStyle(toggle).backgroundColor],
    [blue],
    "the on toggle's ground",
  );
}
