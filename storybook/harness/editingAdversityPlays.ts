/// <reference lib="dom" />
/**
 * @module
 * The editing stories' play steps for the paths that go wrong (`Blocks/Editing`, adversity):
 * someone else typing into the same text or removing the block mid-edit, a paste past what a
 * block holds, script-shaped and look-alike text, Escape during an IME composition, the wheel
 * and a zoom out mid-edit, middle and right drags mid-edit, a press on the edit outside its
 * text, double clicks that panned or dragged, and leaving the page mid-edit. Each ends with the
 * text right or an honest refusal: never a crash, a lost edit or a board that disagrees with
 * the editor.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import {
  editorOf,
  editorOpen,
  letTypingSend,
  pasteText,
  pressOn,
  typeText,
  waitUntil,
} from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  pressKey,
  waitForSteadyCamera,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The block's text on the fake board.
 */
function textOf(state: HarnessState, id: string): string {
  return expectDefined(state.block(id), `the block ${id}`).text;
}

/**
 * The block's kind on the fake board.
 */
function kindOf(state: HarnessState, id: string): string {
  return expectDefined(state.block(id), `the block ${id}`).kind;
}

/**
 * Opens the block's text editor with a double click, the caret at the end.
 */
async function openAtEnd(state: HarnessState, id: string) {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  return view;
}

/**
 * Someone else inserts at the start of the text while the person types at its end: both land,
 * in the editor and on the board, which end up the same.
 */
export async function remoteEditMidEdit(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  typeText(view, " mine");
  await letTypingSend();
  state.remote([{
    command: "board.text.insert",
    input: { id, at: 0, text: "Theirs: " },
  }]);
  typeText(view, " too");
  await letTypingSend();
  const expected = "Theirs: " + before + " mine too";
  expectSameList(
    [view.state.doc.toString()],
    [expected],
    "the editor after both typed",
  );
  expectSameList([textOf(state, id)], [expected], "the board after both typed");
  await pressOn(view, "Escape");
}

/**
 * Someone else removes the block mid-edit: the edit ends with the text kept, and Restore puts a
 * block back holding it.
 */
export async function remoteRemoveMidEdit(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  typeText(view, " kept");
  const typed = view.state.doc.toString();
  const noun = blockDefinition(kindOf(state, id))?.noun.bare ?? "block";
  // Another person removes the block while the edit is open.
  state.remote([{ command: "board.block.remove", input: { id } }], "Sam");
  await animationFrames(2);
  expectSameList(
    [state.edit().phase, editorOpen(id)],
    ["idle", false],
    "the edit after removal",
  );
  // The message names who removed it.
  const said = [...state.log()].reverse().find((event) => event.kind === "say");
  expectSameList(
    [said?.kind === "say" ? said.message : null],
    [`Sam removed this ${noun}`],
    "the message naming who removed it",
  );
  // Restore puts back a block that holds the text that was typed.
  const restore = expectDefined(
    state.lastAction() ?? undefined,
    "Restore offered",
  );
  expectSameList([restore.label], ["Restore"], "the action offered");
  restore.run();
  await waitUntil(
    () => state.blocks().some((block) => block.text === typed),
    "the restored block to hold the typed text",
  );
}

/**
 * A paste past the 1,000,000 characters a block holds is refused with a note and the text kept;
 * a paste of 200,000 lands whole, in pieces the board takes.
 */
export async function hugePastes(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  pasteText(view, "x".repeat(1_048_576));
  await letTypingSend();
  expectSameList(
    [view.state.doc.length],
    [before.length],
    "the editor after a 1 MB paste",
  );
  expectTrue(
    state.log().some((event) => event.kind === "say"),
    "a note saying why",
  );
  pasteText(view, "y".repeat(200_000));
  await letTypingSend();
  await waitUntil(
    () => textOf(state, id).length === before.length + 200_000,
    "the paste saved",
  );
  await pressOn(view, "Escape");
}

/**
 * Script-shaped and look-alike text is kept as typed and shown as text, never as markup, and
 * half of a character is refused with a message while the edit stays open.
 */
export async function hostileTextStaysText(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  const hostile = ` <img src=x onerror="globalThis.hostile=1"> Ρack раск ‮gnp.exe`;
  typeText(view, hostile);
  // Half of a character is refused with a message, and the edit stays open with the text kept.
  typeText(view, "\uD83D");
  await animationFrames(1);
  const said = [...state.log()].reverse().find((event) => event.kind === "say");
  expectSameList(
    [
      said?.kind === "say" ? said.message : null,
      state.edit().phase,
      view.state.doc.toString(),
    ],
    [
      "That text holds a broken character, so it was not added",
      "editing",
      before + hostile,
    ],
    "a lone surrogate refused, the edit kept",
  );
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList(
    [textOf(state, id)],
    [before + hostile],
    "the text kept exactly",
  );
  expectTrue(
    document.querySelector("[data-block] img[src='x']") === null,
    "no image made",
  );
  expectTrue(!("hostile" in globalThis), "no script run");
}

/**
 * Escape during an IME composition ends the composition, not the edit; Escape after it leaves.
 */
export async function escapeDuringComposition(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  view.contentDOM.dispatchEvent(
    new CompositionEvent("compositionstart", { data: "" }),
  );
  await animationFrames(1);
  await pressOn(view, "Escape", { isComposing: true });
  expectSameList(
    [state.edit().phase],
    ["editing"],
    "the edit during a composition",
  );
  view.contentDOM.dispatchEvent(
    new CompositionEvent("compositionend", { data: "" }),
  );
  await animationFrames(2);
  await pressOn(view, "Escape");
  expectSameList(
    [state.edit().phase],
    ["idle"],
    "the edit after the composition ended",
  );
}

/**
 * The wheel over the editor pans the board, and a zoom far out keeps the same editor focused
 * with its text; typing after it still saves.
 */
export async function panAndZoomMidEdit(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  const before = state.camera();
  // A plain wheel over the editor pans the board.
  view.dom.dispatchEvent(
    new WheelEvent("wheel", {
      deltaY: 120,
      deltaX: 40,
      bubbles: true,
      cancelable: true,
    }),
  );
  await animationFrames(2);
  expectTrue(
    state.camera().y !== before.y || state.camera().x !== before.x,
    "the wheel to pan",
  );
  // Twelve ctrl wheel turns zoom the board far out while the editor stays focused.
  for (let turn = 0; turn < 12; turn++) {
    view.dom.dispatchEvent(
      new WheelEvent("wheel", {
        deltaY: 200,
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await animationFrames(1);
  }
  await waitForSteadyCamera(() => state.camera());
  expectTrue(
    state.camera().zoom < 0.35,
    "the board zoomed out past the kit cards' zoom",
  );
  expectTrue(
    view.dom.isConnected && view.hasFocus,
    "the same editor, still focused",
  );
  // Typing after the zoom still saves.
  typeText(view, " far");
  await pressOn(view, "Escape");
  await state.settled();
  expectTrue(
    textOf(state, id).endsWith(" far"),
    "the text typed far out saved",
  );
}

/**
 * An edit opened where the text is too small to read eases the camera until it can be read;
 * one opened close up leaves the camera alone.
 */
export async function editOpensReadable(
  id: string,
  zoomsIn: boolean,
): Promise<void> {
  const state = await settledHarness();
  const before = state.camera().zoom;
  const view = await openAtEnd(state, id);
  const after = (await waitForSteadyCamera(() => state.camera())).zoom;
  expectTrue(
    zoomsIn ? after > before : after === before,
    `the zoom to go from ${before}`,
  );
  expectTrue(view.hasFocus, "the editor focused");
  await pressOn(view, "Escape");
}

/**
 * A double click at the story's zoom opens the edit wherever the zoom is (below and above the
 * 35% where the kit's cards start): the editor is drawn on the block and takes the keyboard, the
 * camera settles at `settlesAt` (100% for text too small to read, the zoom it was otherwise),
 * and what is typed is kept after Escape with the block still selected.
 */
export async function entersAtZoom(
  id: string,
  settlesAt: number,
): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  const after = (await waitForSteadyCamera(() => state.camera())).zoom;
  expectNear(after, settlesAt, 0.001, "the zoom the edit settles at");
  expectTrue(view.hasFocus, "the editor to take the keyboard");
  expectTrue(editorOpen(id), "the editor drawn on the block");
  typeText(view, " x");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList(
    [textOf(state, id), ...state.selection()],
    [before + " x", id],
    "after Escape",
  );
}

/**
 * A drag inside the editor selects text and starts no gesture: the block stays where it is,
 * the edit stays open and the block keeps the selection's outline.
 */
export async function dragInsideEditorMovesNothing(id: string): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block(id), id);
  const view = await openAtEnd(state, id);
  const box = view.contentDOM.getBoundingClientRect();
  // A pointer event a share of the way across the editor, near its top.
  const at = (share: number) => ({
    clientX: box.left + box.width * share,
    clientY: box.top + 6,
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    button: 0,
  });
  // Press near the left, drag to the right and let go: a text selection, not a gesture.
  view.contentDOM.dispatchEvent(
    new PointerEvent("pointerdown", { ...at(0.1), buttons: 1 }),
  );
  view.contentDOM.dispatchEvent(
    new PointerEvent("pointermove", { ...at(0.9), buttons: 1 }),
  );
  view.contentDOM.dispatchEvent(
    new PointerEvent("pointerup", { ...at(0.9), buttons: 0 }),
  );
  await animationFrames(3);
  // The block has not moved and the edit is still open.
  const after = expectDefined(state.block(id), id);
  expectSameList(
    [after.x, after.y],
    [before.x, before.y],
    "the block where it was",
  );
  expectSameList(
    [state.edit().phase, ...state.selection()],
    ["editing", id],
    "the edit open",
  );
  await pressOn(view, "Escape");
}

/**
 * Leaving the page mid-edit ends the edit and keeps what was typed.
 */
export async function leavingThePageKeepsText(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  typeText(view, " bye");
  globalThis.dispatchEvent(new Event("pagehide"));
  await state.settled();
  expectSameList(
    [state.edit().phase, textOf(state, id)],
    ["idle", before + " bye"],
    "after leaving",
  );
}

/**
 * A pointer event from the mouse at a point of the page, as the browser sends it.
 */
function mouseEvent(
  type: "pointerdown" | "pointermove" | "pointerup",
  clientX: number,
  clientY: number,
  button: number,
  buttons: number,
): PointerEvent {
  return new PointerEvent(type, {
    clientX,
    clientY,
    button,
    buttons,
    pointerId: 1,
    pointerType: "mouse",
    isPrimary: true,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
}

/**
 * A press on the sticky's empty space under its text keeps the keyboard in the edit, with the
 * caret at the end of the text, rather than handing it to the board while the edit stays open.
 */
export async function pressUnderTextKeepsKeyboard(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  // Put the caret at the start, then press on the card's empty space below the text.
  view.dispatch({ selection: { anchor: 0 } });
  const card = expectDefined(
    document.querySelector(
      `[data-block="${CSS.escape(id)}"][data-editing="true"]`,
    ) ?? undefined,
    "the edited card",
  );
  const box = card.getBoundingClientRect();
  const press = mouseEvent(
    "pointerdown",
    box.left + box.width / 2,
    box.bottom - 6,
    0,
    1,
  );
  card.dispatchEvent(press);
  card.dispatchEvent(
    mouseEvent("pointerup", box.left + box.width / 2, box.bottom - 6, 0, 0),
  );
  await animationFrames(2);
  // The press is kept from the board, and the caret goes to the end of the text.
  expectTrue(
    press.defaultPrevented,
    "the press kept from moving the keyboard to the board",
  );
  expectSameList(
    [state.edit().phase, view.hasFocus, view.state.selection.main.head],
    ["editing", true, view.state.doc.length],
    "the edit after a press under its text",
  );
  await pressOn(view, "Escape");
}

/**
 * A middle drag over the editor pans the board as over the canvas, and the edit stays open
 * with the keyboard in it.
 */
export async function middleDragOverEditorPans(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  const before = state.camera();
  const box = view.dom.getBoundingClientRect();
  const x = box.left + 8, y = box.top + 6;
  const press = mouseEvent("pointerdown", x, y, 1, 4);
  view.dom.dispatchEvent(press);
  // The canvas holds the pointer from the press, so the rest of the drag reaches it.
  for (let step = 1; step <= 4; step++) {
    state.canvas.dispatchEvent(
      mouseEvent("pointermove", x - 15 * step, y - 10 * step, -1, 4),
    );
    await animationFrames(1);
  }
  // The pointer rests before it lets go, so the pan is not thrown (pan inertia, #1728).
  await new Promise((resolve) => setTimeout(resolve, 120));
  state.canvas.dispatchEvent(mouseEvent("pointerup", x - 60, y - 40, 1, 0));
  await animationFrames(2);
  // The board moved by the drag's distance and the edit kept the keyboard.
  const after = state.camera();
  expectTrue(press.defaultPrevented, "the middle press kept from the browser");
  expectSameList(
    [
      Math.round((after.x - before.x) * after.zoom),
      Math.round((after.y - before.y) * after.zoom),
    ],
    [60, 40],
    "the board panned by the drag",
  );
  expectSameList(
    [state.edit().phase, view.hasFocus],
    ["editing", true],
    "the edit after it",
  );
  await pressOn(view, "Escape");
}

/**
 * A middle drag and a right drag on the board pan with the edit open; typing after them still
 * goes into the edit and is saved.
 */
export async function boardDragsKeepEdit(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  const view = await openAtEnd(state, id);
  const empty = expectDefined(state.emptyPoint(), "an empty point");
  // A middle drag, then a right drag, each pans the board and leaves the edit open.
  for (const button of [1, 2] as const) {
    const camera = state.camera();
    await dragOnCanvas(state.canvas, empty, {
      x: empty.x + 50,
      y: empty.y + 30,
    }, { button });
    expectTrue(state.camera().x !== camera.x, `button ${button} to pan`);
    expectSameList(
      [state.edit().phase],
      ["editing"],
      `the edit after a drag with ${button}`,
    );
  }
  // Typing after the pans still goes into the edit and is saved.
  typeText(view, " kept");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList(
    [textOf(state, id)],
    [before + " kept"],
    "the text typed after the pans",
  );
}

/**
 * Double clicks that are not two clicks with the select tool add nothing: one with the hand
 * tool pans, and one whose second press dragged the block moves it and opens nothing. A double
 * click with the sticky tool adds the one sticky.
 */
export async function doubleClicksThatAreNotClicks(id: string): Promise<void> {
  const state = await settledHarness();
  const count = state.blocks().length;
  const empty = expectDefined(state.emptyPoint(), "an empty point");
  await pressKey("h");
  await doubleClickOnCanvas(state.canvas, empty);
  await pressKey("v");
  expectSameList(
    [state.blocks().length, state.edit().phase],
    [count, "idle"],
    "after the hand",
  );
  // Press the block, then press it again and drag it away before the double click arrives.
  const middle = expectDefined(state.blockOnScreen(id), id);
  const was = expectDefined(state.block(id), id);
  await clickOnCanvas(state.canvas, middle);
  await dragOnCanvas(state.canvas, middle, {
    x: middle.x + 80,
    y: middle.y + 40,
  });
  state.canvas.dispatchEvent(
    new MouseEvent("dblclick", {
      clientX: 0,
      clientY: 0,
      detail: 2,
      bubbles: true,
    }),
  );
  await animationFrames(2);
  const moved = expectDefined(state.block(id), id);
  expectTrue(moved.x !== was.x, "the block moved by the second press");
  expectSameList(
    [state.blocks().length, state.edit().phase],
    [count, "idle"],
    "after the drag",
  );
  // With the block still selected "n" would type into it; Escape clears the selection first.
  await pressKey("Escape");
  await pressKey("n");
  await doubleClickOnCanvas(state.canvas, empty);
  await waitUntil(
    () => state.blocks().length === count + 1,
    "the one sticky added",
  );
  await animationFrames(3);
  expectSameList(
    state.blocks().slice(count).map((block) => block.kind),
    ["sticky"],
    "what a double click with the sticky tool added",
  );
  await pressKey("Escape");
}
