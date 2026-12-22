/// <reference lib="dom" />
/**
 * @module
 * Play steps for where keys go while an edit is open (#138): Ctrl with = zooms the board, not
 * the page, and leaves the edit open with its text as it was; Tab in a note's text indents its
 * line by two spaces and keeps the keyboard in the field; Tab in a shape keeps the keyboard in
 * the shape (Tab in a sticky makes the next sticky, #205, nextStickyPlays.ts).
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, typeText } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, waitForSteadyCamera } from "./gestures.ts";

/**
 * Presses a key on the open field as the person would, answering whether the page's default
 * (its own zoom, moving focus) was kept from happening.
 */
async function pressInField(
  field: HTMLElement,
  key: string,
  modifiers: { readonly ctrlKey?: boolean; readonly shiftKey?: boolean } = {},
): Promise<boolean> {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    composed: true,
    ...modifiers,
  });
  field.dispatchEvent(event);
  await animationFrames(2);
  return event.defaultPrevented;
}

/**
 * Ctrl with = while a block is edited zooms the board in, keeps the page's own zoom from
 * running, and leaves the edit open with its text unchanged.
 */
export async function ctrlEqualsZoomsTheBoardWhileEditing(
  id: string,
): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id}`),
  );
  const view = await editorOf(id);
  const before = state.camera().zoom;
  const text = view.state.doc.toString();
  const prevented = await pressInField(view.contentDOM, "=", { ctrlKey: true });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(
    state.camera().zoom > before,
    `the board to zoom in from ${before}`,
  );
  expectTrue(prevented, "the page's own zoom to be kept from running");
  expectSameList([state.edit().phase, view.state.doc.toString()], [
    "editing",
    text,
  ], "the edit");
  expectTrue(
    document.activeElement === view.contentDOM,
    "the keyboard to stay in the field",
  );
}

/**
 * Tab in a note's text indents the caret's line by two spaces and keeps the keyboard in the
 * field; Shift+Tab takes them back.
 */
export async function tabIndentsANote(id: string): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id}`),
  );
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, "\nitem");
  const line = () => view.state.doc.lineAt(view.state.selection.main.head).text;
  expectTrue(
    await pressInField(view.contentDOM, "Tab"),
    "Tab to stay in the field",
  );
  expectSameList([line()], ["  item"], "the line after Tab");
  expectTrue(
    document.activeElement === view.contentDOM,
    "the keyboard to stay in the field",
  );
  await pressInField(view.contentDOM, "Tab", { shiftKey: true });
  expectSameList([line()], ["item"], "the line after Shift+Tab");
}

/**
 * Tab in a field that neither indents nor makes the next block (a text block's) types nothing
 * and keeps the keyboard in the block.
 */
export async function tabStaysInTheField(id: string): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id}`),
  );
  const view = await editorOf(id);
  const text = view.state.doc.toString();
  expectTrue(
    await pressInField(view.contentDOM, "Tab"),
    "Tab to stay in the field",
  );
  expectSameList([view.state.doc.toString(), state.edit().phase], [
    text,
    "editing",
  ], "the edit");
  expectTrue(
    document.activeElement === view.contentDOM,
    "the keyboard to stay in the field",
  );
}
