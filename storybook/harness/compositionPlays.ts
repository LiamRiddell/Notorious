/// <reference lib="dom" />
/**
 * @module
 * The editing stories' play steps for input methods and spell check (`Blocks/Editing`, #212).
 * A recorded composition (packages/app/tests/compositionRecordings.ts) is replayed on a real
 * field as the browser makes it: its key and composition events dispatched on the field's
 * editable element and its text written into the element's text node, press by press with
 * frames between them, so CodeMirror reads it exactly as it reads an input method. The plays
 * check the board holds nothing of a composition until it ends and then holds its text after
 * one change, that leaving mid-composition keeps the text it shows, and that the fields carry
 * the `spellcheck` attribute the "Check spelling" setting asks for, with a note's expressions
 * left out.
 */
import type { EditorView } from "@codemirror/view";
import {
  type CompositionRecording,
  type RecordedEvent,
  recordingOf,
} from "../../packages/app/tests/compositionRecordings.ts";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, doubleClickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { pressPointOf } from "./pressPoints.ts";

/**
 * The block's text on the fake board.
 */
function textOf(state: HarnessState, id: string): string {
  return expectDefined(state.block(id), `the block ${id}`).text;
}

/**
 * How many changes the fake board ran that typed text, since entry `from` of its log.
 */
function typedChanges(state: HarnessState, from: number): number {
  return state.log().slice(from).filter((event) =>
    event.kind === "run" &&
    event.commands.some((command) => command === "board.text.insert")
  ).length;
}

/**
 * Opens the block's text editor with a double click, the caret at the end.
 */
async function openAtEnd(state: HarnessState, id: string): Promise<EditorView> {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  const view = await editorOf(id);
  // The double click places the caret under the pointer a frame or more later, later still on a
  // busy machine: the caret goes to the end until it stays there for two frames.
  const atEnd = () => view.state.selection.main.head === view.state.doc.length;
  for (let tries = 0; tries < 30; tries++) {
    view.dispatch({ selection: { anchor: view.state.doc.length } });
    await animationFrames(2);
    if (atEnd()) break;
  }
  await waitUntil(atEnd, "the caret at the end of the text");
  return view;
}

/**
 * A recording by its path, or a failed play naming it.
 */
function recording(path: string): CompositionRecording {
  return expectDefined(recordingOf(path), `the recording of ${path}`);
}

/**
 * Writes `text` over the field's characters from `from` to `to` in its element's text node, as
 * an input method does, and puts the page's caret after it.
 */
function writeIntoField(
  view: EditorView,
  from: number,
  to: number,
  text: string,
): void {
  const found = view.domAtPos(from);
  let node: Text;
  let offset = found.offset;
  if (found.node instanceof Text) node = found.node;
  else {
    // An empty line holds no text node yet: the input method writes a new one.
    node = document.createTextNode("");
    found.node.insertBefore(node, found.node.childNodes[found.offset] ?? null);
    offset = 0;
  }
  node.replaceData(offset, to - from, text);
  document.getSelection()?.collapse(node, offset + text.length);
}

/**
 * Where a composition sits in the field while one is under way.
 */
interface CompositionPlace {
  from: number;
  length: number;
}

/**
 * Dispatches one recorded event on the field, writing the text it makes.
 */
function dispatchRecorded(
  view: EditorView,
  event: RecordedEvent,
  place: CompositionPlace,
): void {
  const element = view.contentDOM;
  const head = view.state.selection.main.head;
  // Each event type fires the browser event it records; the text events also write the field.
  if (event.type === "keydown") {
    const { key, keyCode, isComposing } = event;
    const options = {
      key,
      keyCode,
      isComposing,
      bubbles: true,
      cancelable: true,
    };
    element.dispatchEvent(new KeyboardEvent("keydown", options));
  } else if (event.type === "compositionstart") {
    place.from = head - event.replacing;
    place.length = event.replacing;
    element.dispatchEvent(
      new CompositionEvent("compositionstart", { data: "" }),
    );
  } else if (event.type === "compositionupdate") {
    element.dispatchEvent(
      new CompositionEvent("compositionupdate", { data: event.data }),
    );
    writeIntoField(view, place.from, place.from + place.length, event.data);
    place.length = event.data.length;
  } else if (event.type === "compositionend") {
    element.dispatchEvent(
      new CompositionEvent("compositionend", { data: event.data }),
    );
  } else {
    writeIntoField(view, head - event.replacing, head, event.data);
  }
}

/**
 * Replays presses on the field: each press's events one after another with the page's
 * microtasks between them, as the browser gives them, then two frames before the next press.
 */
async function replayPresses(
  view: EditorView,
  presses: readonly (readonly RecordedEvent[])[],
): Promise<void> {
  const place: CompositionPlace = { from: 0, length: 0 };
  for (const press of presses) {
    for (const event of press) {
      dispatchRecorded(view, event, place);
      await Promise.resolve();
    }
    await animationFrames(2);
  }
}

/**
 * The text a recording leaves in a field that held `start`: what it adds to its own `before`.
 */
function textAfter(start: string, replayed: CompositionRecording): string {
  return start + replayed.after.slice(replayed.before.length);
}

/**
 * A Japanese composition replayed in the block's text: the board keeps its text while the
 * composition is under way, Enter commits it and never leaves, and one change then brings the
 * board to the composed text.
 */
export async function compositionSendsOnce(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  const start = textOf(state, id);
  const from = state.log().length;
  const japanese = recording("the Japanese input method");
  // Every press but the last, the Enter that ends the composition.
  await replayPresses(view, japanese.presses.slice(0, -1));
  await letTypingSend();
  expectSameList(
    [textOf(state, id), typedChanges(state, from)],
    [start, 0],
    "while composing",
  );
  await replayPresses(view, japanese.presses.slice(-1));
  const expected = textAfter(start, japanese);
  await waitForList(
    () => [textOf(state, id)],
    [expected],
    "the board after the composition",
  );
  await letTypingSend();
  expectSameList(
    [typedChanges(state, from)],
    [1],
    "one change for the whole composition",
  );
  expectSameList([view.state.doc.toString(), state.edit().phase], [
    expected,
    "editing",
  ], "field");
  await pressOn(view, "Escape");
  expectSameList(
    [state.edit().phase, textOf(state, id)],
    ["idle", expected],
    "after Escape",
  );
}

/**
 * A press away in the middle of a composition: the edit ends and the board keeps the text the
 * composition showed.
 */
export async function leavingMidComposition(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  const start = textOf(state, id);
  const japanese = recording("the Japanese input method");
  await replayPresses(view, japanese.presses.slice(0, -1));
  expectSameList([textOf(state, id)], [start], "nothing sent while composing");
  await clickOnCanvas(
    state.canvas,
    expectDefined(state.emptyPoint(), "empty board"),
  );
  const expected = textAfter(start, japanese);
  await waitForList(() => [state.edit().phase, textOf(state, id)], [
    "idle",
    expected,
  ], "kept");
}

/**
 * Misspelled words typed into the block: its field asks the browser to check spelling, so they
 * are underlined, and the edit stays open to show them.
 */
export async function misspelledWord(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  typeText(view, " Teh quik brwon fox");
  await letTypingSend();
  expectSameList(
    [view.contentDOM.getAttribute("spellcheck")],
    ["true"],
    "spelling checked",
  );
  expectSameList(
    [view.contentDOM.getAttribute("autocorrect")],
    ["off"],
    "never autocorrected",
  );
}

/**
 * A misspelled word typed over a frame's name, opened with Enter: the name's field checks
 * spelling too.
 */
export async function misspelledFrameName(id: string): Promise<void> {
  const state = await settledHarness();
  // A frame is taken by its name, not its inside (S1, #2279), so the press lands where the kind says.
  await clickOnCanvas(state.canvas, pressPointOf(state, id));
  await pressKey("Enter");
  const view = await editorOf(id, "title");
  typeText(view, "Weke one");
  await letTypingSend();
  expectSameList(
    [view.contentDOM.getAttribute("spellcheck")],
    ["true"],
    "the name checked",
  );
}

/**
 * With "Check spelling" off, the block's field asks for no spell check.
 */
export async function spellCheckOff(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  typeText(view, " Teh quik brwon fox");
  expectSameList(
    [view.contentDOM.getAttribute("spellcheck")],
    ["false"],
    "spelling not checked",
  );
}

/**
 * A note's prose lines are spell checked and its Solve expressions are not.
 */
export async function noteExpressionsUnchecked(id: string): Promise<void> {
  const state = await settledHarness();
  const view = await openAtEnd(state, id);
  typeText(view, "\nTeh packing lisst\nrent = 1200 GBP");
  await animationFrames(2);
  // Find the prose line and the expression line, then compare their spellcheck settings.
  const lines = [...view.contentDOM.querySelectorAll(".cm-line")];
  const prose = lines.find((line) => line.textContent === "Teh packing lisst");
  const expression = lines.find((line) => line.textContent?.startsWith("rent = 1200") === true);
  expectTrue(
    prose !== undefined && expression !== undefined,
    "both lines on screen",
  );
  expectSameList(
    [
      prose?.getAttribute("spellcheck") ?? null,
      expression?.getAttribute("spellcheck") ?? null,
    ],
    [null, "false"],
    "the prose line inherits the field's check, the expression is left out",
  );
  expectSameList(
    [view.contentDOM.getAttribute("spellcheck")],
    ["true"],
    "the note's field",
  );
}
