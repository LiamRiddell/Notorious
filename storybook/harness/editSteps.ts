/// <reference lib="dom" />
/**
 * @module
 * The steps the editing plays are made of: finding the editor an edit draws where its block
 * sits, typing into one of its fields as the keyboard does (a CodeMirror transaction marked as
 * typed, so it is the person's own change), pressing keys on a field, and waiting for a
 * condition while the edit sends its typing to the fake board.
 */
import { EditorView } from "@codemirror/view";
import { expectDefined, StoryCheckError } from "./assertions.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The longest a step waits for something to appear or come true, in milliseconds: long enough
 * for an editor to open while other heavy jobs share the machine (#626). A step that comes
 * true sooner waits no longer.
 */
export const STEP_WAIT_MS = 10_000;

/**
 * Waits until `holds` answers true, a frame at a time, and fails naming `what` after
 * STEP_WAIT_MS. A `what` that is a function is asked when the wait fails, so it can say what the
 * page shows then.
 */
export async function waitUntil(
  holds: () => boolean,
  what: string | (() => string),
): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    if (performance.now() - started > STEP_WAIT_MS) {
      const wanted = typeof what === "string" ? what : what();
      throw new StoryCheckError(`expected ${wanted} within ${STEP_WAIT_MS} ms`);
    }
    await animationFrames(1);
  }
}

/**
 * Waits until `read` answers `expected`, item for item, and fails naming `what` with what it
 * last read after STEP_WAIT_MS: for an outcome that lands a frame or two after the input that
 * makes it, later when the machine is busy (#626).
 */
export async function waitForList(
  read: () => readonly unknown[],
  expected: readonly unknown[],
  what: string,
): Promise<void> {
  const same = () => {
    const actual = read();
    return actual.length === expected.length &&
      actual.every((item, index) => Object.is(item, expected[index]));
  };
  const started = performance.now();
  while (!same()) {
    if (performance.now() - started > STEP_WAIT_MS) {
      throw new StoryCheckError(
        `expected ${what} to be ${JSON.stringify(expected)} within ${STEP_WAIT_MS} ms, ` +
          `but it was ${JSON.stringify(read())}`,
      );
    }
    await animationFrames(1);
  }
}

/**
 * The selector of a field of the editor open on a block: its text by default.
 */
function fieldSelector(id: string, field: "title" | "text"): string {
  return `[data-block="${
    CSS.escape(id)
  }"][data-editing="true"] [data-edit-field="${field}"] .cm-content`;
}

/**
 * The editor of a field of the block being edited, once it is on screen.
 */
export async function editorOf(
  id: string,
  field: "title" | "text" = "text",
): Promise<EditorView> {
  const find = () => {
    const content = document.querySelector(fieldSelector(id, field));
    return content instanceof HTMLElement ? EditorView.findFromDOM(content) : null;
  };
  await waitUntil(() => find() !== null, `the ${field} editor of ${id}`);
  return expectDefined(find() ?? undefined, `the ${field} editor of ${id}`);
}

/**
 * Whether an editor is open on a block.
 */
export function editorOpen(id: string): boolean {
  return document.querySelector(
    `[data-block="${CSS.escape(id)}"][data-editing="true"]`,
  ) !== null;
}

/**
 * Types text where the caret is, as typing does.
 */
export function typeText(view: EditorView, text: string): void {
  view.dispatch({
    ...view.state.replaceSelection(text),
    userEvent: "input.type",
  });
}

/**
 * Pastes text where the caret is, as a paste does, through the field's own paste rules.
 */
export function pasteText(view: EditorView, text: string): void {
  const event = new ClipboardEvent("paste", {
    clipboardData: new DataTransfer(),
    bubbles: true,
    cancelable: true,
  });
  event.clipboardData?.setData("text/plain", text);
  view.contentDOM.dispatchEvent(event);
}

/**
 * Presses a key on a field's editor, as the keyboard does.
 */
export async function pressOn(
  view: EditorView,
  key: string,
  modifiers: {
    readonly ctrlKey?: boolean;
    readonly shiftKey?: boolean;
    readonly isComposing?: boolean;
  } = {},
): Promise<void> {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    }),
  );
  await animationFrames(2);
}

/**
 * Waits long enough for an edit to send what was typed: past its send delay and a few frames.
 */
export async function letTypingSend(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 120));
  await animationFrames(2);
}
