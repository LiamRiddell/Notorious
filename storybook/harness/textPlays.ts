/// <reference lib="dom" />
/**
 * @module
 * Play steps for the text block (#171, ADR-0079), through real keys and gestures: T and a click
 * add one and open it to type; a drag with the tool adds one at the width drawn; a side handle
 * sets the width and fixes it, the type unchanged; a corner doubles the type with the box; and
 * an auto-width text grows as it is typed, never wrapping.
 */
import { handlePoints, type Point } from "@notorious/canvas";
import { TEXT } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitForList, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pressKey,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { keyOnFocus } from "./railPlays.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";

/**
 * The text blocks on the board now, by id.
 */
function textIds(state: HarnessState): Set<string> {
  return new Set(
    state.blocks().filter((block) => block.kind === TEXT.kind).map((block) => block.id),
  );
}

/**
 * The text block added since `before`, once the board holds it.
 */
async function addedText(
  state: HarnessState,
  before: ReadonlySet<string>,
): Promise<string> {
  await waitUntil(
    () => [...textIds(state)].some((id) => !before.has(id)),
    "a new text block",
  );
  return expectDefined(
    [...textIds(state)].find((id) => !before.has(id)),
    "the new text block",
  );
}

/**
 * Where a block's handle is on the canvas, the block selected alone.
 */
function handleOf(state: HarnessState, id: string, handle: "e" | "se"): Point {
  const bounds = expectDefined(
    state.blockBounds(id),
    `${id}'s bounds on screen`,
  );
  const point = handlePoints(bounds).find((entry) => entry.handle === handle);
  return expectDefined(point, `the ${handle} handle of ${id}`);
}

/**
 * Selects a block alone with a click on its middle.
 */
async function selectAlone(state: HarnessState, id: string): Promise<void> {
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id} on screen`),
  );
  await waitForList(
    () => state.selection(),
    [id],
    `the selection after clicking ${id}`,
  );
}

/**
 * Selecting a text block mounts its kind with its rows in the menu: no Collapse or expand, since
 * a text block never folds; clearing the selection unmounts it.
 */
export async function selectingMountsText(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAlone(state, id);
  await animationFrames(2);
  expectSameList(
    state.kinds(),
    ["textBlock"],
    `the kinds mounted with ${id} selected`,
  );
  // The one order every kind shares (ADR-0417 N1): the clipboard's rows, Duplicate and Delete,
  // Add comment, the style rows, Arrange, Link to, Lock and Create frame, then the exports and Info.
  expectSameList(
    state.menu(),
    [
      "Copy",
      "Cut",
      "Paste",
      "Copy link",
      "Copy as image",
      "Duplicate",
      "Delete",
      "Add comment",
      "Copy style",
      "Clear content",
      "Save style as preset",
      "Arrange",
      "Link to",
      "Lock",
      "Create frame",
      "Save as template",
      "Export",
      "Info",
    ],
    "the menu of a selected text block",
  );
  // A click on the empty board clears the selection, and the text block's instance goes.
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "the empty board"),
  );
  await animationFrames(2);
  expectSameList(state.kinds(), [], "the kinds mounted with nothing selected");
}

/**
 * A double click opens the text where it sits; typing and Escape keep the text through a text
 * insert, and the size its card was drawn at follows as a resize, the block still selected.
 */
export async function textEditsWhereItSits(id: string): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block(id), `the block ${id}`).text;
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id}`),
  );
  // Put the caret at the end of the text and type a phrase there.
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, " Hello world");
  await pressOn(view, "Escape");
  await state.settled();
  await waitUntil(
    () => ranCommand(state, "board.block.resize"),
    "the size to follow the text",
  );
  // The text kept the typing through a text insert, and the block ends selected, not editing.
  const after = expectDefined(state.block(id), `the block ${id}`).text;
  expectSameList([after], [`${before} Hello world`], `the text of ${id}`);
  expectTrue(
    ranCommand(state, "board.text.insert"),
    "the edit to run a text insert",
  );
  expectSameList(
    [state.edit().phase, ...state.selection()],
    ["idle", id],
    "after Escape",
  );
}

/**
 * Whether the board ran `command` in any change.
 */
function ranCommand(state: HarnessState, command: string): boolean {
  return state.log().some((event) => event.kind === "run" && event.commands.includes(command));
}

/**
 * T picks the text tool; a click on the empty board adds a text block there with its editor
 * open, typing "Hi" and Escape keep it, and the tool goes back to Select.
 */
export async function textToolAddsAndTypes(): Promise<void> {
  const state = await settledHarness();
  const before = textIds(state);
  await pressKey("t");
  expectSameList([state.tool()], ["textBlock"], "the tool after T");
  const empty = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, empty);
  const id = await addedText(state, before);
  const view = await editorOf(id);
  typeText(view, "Hi");
  await pressOn(view, "Escape");
  await state.settled();
  const block = expectDefined(state.block(id), "the added text block");
  expectSameList([block.text, state.edit().phase, state.tool()], [
    "Hi",
    "idle",
    "select",
  ], id);
  expectSameList(state.selection(), [id], "the added text block selected");
}

/**
 * A text block left empty goes as its edit ends (#172): one added with T and left with Escape
 * leaves no block and no undo step; `id` cleared and left goes, and one Ctrl+Z on the board
 * brings it back with its old text.
 */
export async function emptyTextGoes(id: string): Promise<void> {
  const state = await settledHarness();
  const depth = () => useBoardStore.getState().history.undo;
  const steps = depth();
  // T, a click and Escape with nothing typed.
  const before = textIds(state);
  await pressKey("t");
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "the empty board"),
  );
  const added = await addedText(state, before);
  await pressOn(await editorOf(added), "Escape");
  await state.settled();
  await waitUntil(
    () => state.block(added) === undefined,
    "the empty text block gone",
  );
  expectSameList([depth()], [steps], "no undo step left by it");
  // The existing block cleared, left, and brought back by one undo.
  const old = expectDefined(state.block(id), `the block ${id}`).text;
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), `${id}`),
  );
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length },
    userEvent: "delete",
  });
  await pressOn(view, "Escape");
  await state.settled();
  await waitUntil(
    () => state.block(id) === undefined,
    `${id} gone once cleared`,
  );
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await keyOnFocus("z", { ctrlKey: true });
  await waitUntil(
    () => state.block(id)?.text === old,
    `${id} back with its old text`,
  );
}

/**
 * A drag with the text tool adds a text block at the width drawn, its width fixed. A word is
 * typed, since a text block left empty goes (#172).
 */
export async function dragDrawsAFixedWidth(): Promise<void> {
  const state = await settledHarness();
  const before = textIds(state);
  await pressKey("t");
  const from = expectDefined(state.emptyPoint(), "a point on the empty board");
  await dragOnCanvas(state.canvas, from, { x: from.x + 200, y: from.y + 40 });
  const id = await addedText(state, before);
  const view = await editorOf(id);
  typeText(view, "Wide");
  await pressOn(view, "Escape");
  await state.settled();
  const block = expectDefined(state.block(id), "the drawn text block");
  expectNear(block.w, 200 / state.camera().zoom, 2, "the width drawn");
  expectSameList(
    [block.style.widthMode],
    ["fixed"],
    "the drawn block's width mode",
  );
}

/**
 * The right side handle dragged 100 pixels wider sets the width and fixes it; the type stays.
 */
export async function sideSetsTheWidth(id: string): Promise<void> {
  const state = await settledHarness();
  await selectAlone(state, id);
  const before = expectDefined(state.block(id), `${id} before`);
  const from = handleOf(state, id, "e");
  await dragOnCanvas(state.canvas, from, { x: from.x + 100, y: from.y }, {
    ctrlKey: true,
  });
  await state.settled();
  const after = expectDefined(state.block(id), `${id} after`);
  const zoom = state.camera().zoom;
  const drawn = expectDefined(state.blockBounds(id), `${id} on screen`);
  expectTrue(after.w > before.w, `${id} wider than ${before.w}`);
  expectNear(drawn.w, after.w * zoom, 2, `${id} drawn at its new width`);
  expectSameList([after.style.widthMode], ["fixed"], `${id}'s width mode`);
  expectSameList(
    [after.style.fontSize],
    [before.style.fontSize],
    `${id}'s type size`,
  );
}

/**
 * The bottom right corner dragged until the width doubles doubles the type size too.
 */
export async function cornerScalesTheType(
  id: string,
  from: number,
): Promise<void> {
  const state = await settledHarness();
  await selectAlone(state, id);
  const bounds = expectDefined(
    state.blockBounds(id),
    `${id}'s bounds on screen`,
  );
  const corner = handleOf(state, id, "se");
  await dragOnCanvas(state.canvas, corner, {
    x: corner.x + bounds.w,
    y: corner.y + bounds.h,
  });
  await state.settled();
  const after = expectDefined(state.block(id), `${id} after`);
  expectNear(
    Number(after.style.fontSize),
    from * 2,
    1,
    `${id}'s type size doubled`,
  );
}

/**
 * Typing thirty characters into an auto-width text block widens it on one line.
 */
export async function autoWidthGrowsAsTyped(id: string): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.blockBounds(id), `${id} on screen`);
  await selectAlone(state, id);
  await pressKey("Enter");
  const view = await editorOf(id);
  typeText(view, " and thirty more characters!!");
  await waitUntil(
    () => (state.blockBounds(id)?.w ?? 0) > before.w + 50,
    `${id} to grow wider than ${before.w}`,
  );
  const height = expectDefined(state.blockBounds(id), `${id} on screen`).h;
  expectNear(height, before.h, 2, `${id} still one line high`);
  await pressOn(view, "Escape");
}
