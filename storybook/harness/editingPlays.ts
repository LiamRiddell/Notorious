/// <reference lib="dom" />
/**
 * @module
 * The editing stories' play steps (`Blocks/Editing`): each opens an edit the way a person does
 * (a double click, a click on the selected block, Enter, typing), types through the field's
 * own editor, leaves the way a person does (Escape, Enter, a click away, leaving the page) and
 * checks the outcome on the fake board: the text, the commands sent, the selection, and one
 * undo taking back the whole edit.
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectSameList, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import {
  editorOf,
  editorOpen,
  letTypingSend,
  pressOn,
  typeText,
  waitForList,
  waitUntil,
} from "./editSteps.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The middle of a block on the canvas.
 */
function middleOf(state: HarnessState, id: string) {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * The block's text on the fake board.
 */
function textOf(state: HarnessState, id: string): string {
  return expectDefined(state.block(id), `the block ${id}`).text;
}

/**
 * Checks the last change the fake board ran named a command.
 */
function lastRunHad(state: HarnessState, command: string): void {
  const run = [...state.log()].reverse().find((event) => event.kind === "run");
  if (run?.kind !== "run" || !run.commands.includes(command)) {
    throw new StoryCheckError(`expected the edit to run ${command}`);
  }
}

/**
 * A double click opens the block's editor inside its card; typing "Hello world" and Escape
 * keep the text through a text insert with the block still selected; a second Escape clears
 * the selection. `whileOpen` checks the open editor before anything is typed.
 */
export async function doubleClickTypeEscape(
  id: string,
  whileOpen: (view: EditorView) => void = () => {},
): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  const view = await editorOf(id);
  whileOpen(view);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, " Hello world");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList(
    [textOf(state, id)],
    [before + " Hello world"],
    `the text of ${id}`,
  );
  lastRunHad(state, "board.text.insert");
  expectSameList(
    [state.edit().phase, ...state.selection()],
    ["idle", id],
    "after Escape",
  );
  // The board has the keyboard back once the edit has ended; the second Escape goes to it.
  await waitUntil(() => !editorOpen(id), "the editor closed");
  await pressKey("Escape");
  await waitForList(
    () => state.selection(),
    [],
    "the selection after a second Escape",
  );
}

/**
 * The tone of the kit Sticky an element is drawn in, or undefined outside one.
 */
function toneAround(element: Element | null): string | undefined {
  const sticky = element?.closest("[data-slot='sticky']");
  return sticky instanceof HTMLElement ? sticky.dataset["tone"] : undefined;
}

/**
 * A sticky drawn in `tone` keeps it from card to editor: its card is the kit Sticky in that
 * tone, the editor that opens on a double click is too, and typing "Hello world" and Escape
 * keep the text with the sticky selected, as in every tone.
 */
export async function stickyEditsInTone(
  id: string,
  tone: string,
): Promise<void> {
  await settledHarness();
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  expectSameList(
    [toneAround(card?.querySelector("[data-slot='sticky']") ?? null)],
    [tone],
    "card",
  );
  await doubleClickTypeEscape(id, (view) => {
    expectSameList(
      [toneAround(view.dom)],
      [tone],
      `the tone the editor of ${id} is drawn in`,
    );
  });
}

/**
 * A click on the block selected alone opens its editor with the caret where it was clicked:
 * the start of the text at its top left corner.
 */
export async function clickOnSelectedPlacesCaret(id: string): Promise<void> {
  const state = await settledHarness();
  const bounds = expectDefined(state.blockBounds(id), `${id} on screen`);
  await clickOnCanvas(state.canvas, middleOf(state, id));
  await waitForList(
    () => state.selection(),
    [id],
    "the selection after one click",
  );
  await clickOnCanvas(state.canvas, { x: bounds.x + 14, y: bounds.y + 16 });
  const view = await editorOf(id);
  await waitUntil(() => view.hasFocus, "the editor to take the keyboard");
  await waitForList(
    () => [view.state.selection.main.head],
    [0],
    "the caret at the start of the text",
  );
  await pressOn(view, "Escape");
}

/**
 * Where on the canvas the left quarter of character `index` of a block's card text is drawn, so
 * a press there is nearest the place before that character.
 */
function characterPoint(state: HarnessState, id: string, index: number) {
  const card = expectDefined(
    document.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `the card of ${id}`,
  );
  const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node !== null && (node.textContent ?? "").length <= index) {
    node = walker.nextNode();
  }
  const text = expectDefined(
    node ?? undefined,
    `character ${index} of ${id}'s card`,
  );
  const range = document.createRange();
  range.setStart(text, index);
  range.setEnd(text, index + 1);
  const character = range.getBoundingClientRect();
  const canvas = state.canvas.getBoundingClientRect();
  return {
    x: character.left + character.width / 4 - canvas.left,
    y: character.top + character.height / 2 - canvas.top,
  };
}

/**
 * A double click in the middle of a word puts the caret at the character under the pointer:
 * pressed on the left of character `index`, the caret lands before it, at whatever zoom and
 * device pixel ratio the story runs at.
 */
export async function doubleClickMidWordPlacesCaret(
  id: string,
  index: number,
): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(state.canvas, characterPoint(state, id, index));
  const view = await editorOf(id);
  await waitUntil(() => view.hasFocus, "the editor to take the keyboard");
  // The caret moves to the press once the card's text is measured, a frame or more after the
  // editor opens when the machine is busy (#626).
  await waitForList(
    () => [view.state.selection.main.anchor, view.state.selection.main.head],
    [index, index],
    `the caret at ${index} at a pixel ratio of ${devicePixelRatio}`,
  );
  await pressOn(view, "Escape");
}

/**
 * Enter with the block selected opens its editor: the caret at the end of a text, or a name
 * selected whole.
 */
export async function enterOpensEditor(
  id: string,
  field: "title" | "text",
): Promise<void> {
  const state = await settledHarness();
  // A press inside a frame is a press on the board (its inside is board), so a frame is
  // selected the way a person selects it by keyboard or its name band; any other block by a click.
  if (field === "title") state.select([id]);
  else await clickOnCanvas(state.canvas, middleOf(state, id));
  await animationFrames(2);
  await pressKey("Enter");
  const view = await editorOf(id, field);
  const { from, to } = view.state.selection.main;
  const length = view.state.doc.length;
  const expected = field === "title" ? [0, length] : [length, length];
  expectSameList([from, to], expected, `the selection Enter opens ${id} with`);
  await pressOn(view, "Escape");
}

/**
 * A key typed with a sticky (or a text block) selected replaces its text, as in the reference
 * whiteboard: "H" opens the edit with "H" in place of the text, "i" follows, and Escape keeps "Hi"
 * (#124).
 */
export async function typingReplacesSticky(id: string): Promise<void> {
  const state = await settledHarness();
  await clickOnCanvas(state.canvas, middleOf(state, id));
  await pressKey("H");
  const view = await editorOf(id);
  typeText(view, "i");
  expectSameList([view.state.doc.toString(), state.edit().phase], [
    "Hi",
    "editing",
  ], "the edit");
  await pressOn(view, "Escape");
  await state.settled();
  expectSameList(
    [textOf(state, id)],
    ["Hi"],
    `the text of ${id} after typing over it`,
  );
}

/**
 * A double click on a frame's header title opens its name with the caret where the press fell; the
 * name selected, typing replaces it and Enter keeps it through one rename, the frame still
 * selected. A single click on the title never edits.
 */
export async function renameFrameInBand(
  id: string,
  name: string,
): Promise<void> {
  const state = await settledHarness();
  // The title's middle: the pill hugs the name at the frame's start, 8 above its top edge.
  const title = expectDefined(
    document.querySelector(`[data-name-of="${CSS.escape(id)}"] [data-header-title]`) ?? undefined,
    "the frame's title",
  ).getBoundingClientRect();
  const canvasBox = state.canvas.getBoundingClientRect();
  const band = {
    x: title.left - canvasBox.left + title.width / 2,
    y: title.top - canvasBox.top + title.height / 2,
  };
  await clickOnCanvas(state.canvas, band);
  await clickOnCanvas(state.canvas, band);
  expectTrue(
    !editorOpen(id),
    "a click on the name band to select and not edit",
  );
  await doubleClickOnCanvas(state.canvas, band);
  const view = await editorOf(id, "title");
  view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  typeText(view, name);
  await pressOn(view, "Enter");
  await state.settled();
  expectSameList([state.block(id)?.title], [name], `the name of ${id}`);
  lastRunHad(state, "board.block.rename");
  expectSameList(state.selection(), [id], "the selection after renaming");
}

/**
 * Ctrl+Z inside the edit takes back the last typing; after leaving, one board undo takes back
 * the whole edit and one redo makes it again.
 */
export async function undoInEditThenOnBoard(id: string): Promise<void> {
  const state = await settledHarness();
  const before = textOf(state, id);
  await doubleClickOnCanvas(state.canvas, middleOf(state, id));
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, " one");
  // A pause longer than CodeMirror's grouping starts a second step.
  await new Promise((resolve) => setTimeout(resolve, 600));
  typeText(view, " two");
  await pressOn(view, "z", { ctrlKey: true });
  expectSameList(
    [view.state.doc.toString()],
    [before + " one"],
    "the text after undo in the edit",
  );
  await letTypingSend();
  expectSameList(
    [textOf(state, id)],
    [before + " one"],
    "the board after undo in the edit",
  );
  await pressOn(view, "Escape");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => textOf(state, id) === before,
    "one board undo to take back the edit",
  );
  await pressKey("z", { ctrlKey: true, shiftKey: true });
  await waitUntil(
    () => textOf(state, id) === before + " one",
    "redo to make the edit again",
  );
}
