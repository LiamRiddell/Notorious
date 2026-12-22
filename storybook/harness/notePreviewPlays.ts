/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note's live preview while it is edited (#1742, note.md section 18 item 3): the
 * line the caret is on shows its Markdown source and every other line stays rendered, markers
 * hidden, its bold, code, heading, quote and divider drawn. Moving the caret to another line draws
 * the one it left and shows the one it reached, and the note's text is never changed by drawing it.
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The note's text the play types: a heading, prose with a bold word and code, a quote, a divider
 * and a last line the caret rests on.
 */
const TEXT = "# Trip\nLand **early** on `train`\n> pack light\n---\nlast";

/**
 * The text each line of the editor shows, top to bottom.
 */
function shownLines(view: EditorView): string[] {
  return [...view.dom.querySelectorAll(".cm-line")].map((line) => line.textContent ?? "");
}

/**
 * Opens the note `id`, replaces its text with the sample and leaves the caret on the last line:
 * the first four lines are rendered and the last is the caret's. Then the caret goes to the first
 * line, which shows its `# Trip` as typed while the last renders as it is.
 */
export async function previewWhileEditing(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: TEXT },
    selection: { anchor: TEXT.length },
  });
  await waitUntil(
    () => shownLines(view).join("|") === "Trip|Land early on train|pack light||last",
    "every line off the caret rendered",
  );
  expectTrue(view.dom.querySelector(".notorious-md-heading1") !== null, "the heading is drawn");
  expectEqual(view.dom.querySelector(".notorious-md-bold")?.textContent, "early", "the bold word");
  expectEqual(view.dom.querySelector(".notorious-md-code")?.textContent, "train", "the code");
  expectTrue(view.dom.querySelector(".notorious-md-quote") !== null, "the quote has its rule");
  expectTrue(view.dom.querySelector(".notorious-md-divider") !== null, "the divider has its rule");
  // The caret moves to the heading: it shows its source and the last line stays as it was.
  view.dispatch({ selection: { anchor: 2 } });
  await waitUntil(
    () => shownLines(view)[0] === "# Trip" && shownLines(view)[1] === "Land early on train",
    "the caret's line shown as typed",
  );
  expectEqual(view.state.doc.toString(), TEXT, "the text is never changed by the preview");
}
