/// <reference lib="dom" />
/**
 * @module
 * A note edited with a line that cannot be answered (#3975): the message that line gets sits on
 * its own row under it, as it does when the note is read, and the editor stays as wide as its
 * note, so every answer is whole, inside the note, with no scrollbar under the last line.
 */
import { expectDefined, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas } from "./gestures.ts";

/**
 * The lines typed into the note: answers on both sides of a line that cannot be answered.
 */
const LINES = "\n3.11 miles in m\n70 kg in pounds\n100 USD in GBP\n2 hours in minutes";

/**
 * The pixel the page may differ by from the layout's whole numbers.
 */
const SUBPIXEL = 1;

/**
 * Opens the note, types lines with one that fails, and checks the editor holds its note: the
 * editor's content is no wider than its box, every answer ends inside the note, and the message
 * is a row of its own under its line. The edit stays open, so the picture shows it.
 */
export async function failingLineKeepsTheEditorInsideItsNote(id: string): Promise<void> {
  // Open the editor with a double click and put the lines at the end of the note.
  const state = await settledHarness();
  const block = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  await doubleClickOnCanvas(state.canvas, block);
  const view = await editorOf(id);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, LINES);
  await waitUntil(
    () => view.dom.querySelector(".nui-note__result[data-error]") !== null,
    "the message of the line that cannot be answered",
  );
  await waitUntil(
    () => view.dom.querySelectorAll(".nui-note__result:not([data-error])").length >= 2,
    "the answers of the other lines",
  );
  // Once the answers have settled, the editor must hold its note: no wider, no scrollbar.
  await animationFrames(3);
  const scroller = view.scrollDOM;
  expectTrue(
    scroller.scrollWidth <= scroller.clientWidth + SUBPIXEL,
    `the editor holds ${scroller.scrollWidth} pixels in ${scroller.clientWidth}`,
  );
  const note = expectDefined(view.dom.closest(".nui-note__editor") ?? undefined, "the editor box");
  const edge = note.getBoundingClientRect().right;
  for (const result of view.dom.querySelectorAll(".nui-note__result")) {
    const right = result.getBoundingClientRect().right;
    if (right > edge + SUBPIXEL) {
      throw new StoryCheckError(`an answer ends at ${right}, past the note's edge at ${edge}`);
    }
  }
  // The message is a row of its own under its line, as when the note is read.
  const message = expectDefined(
    view.dom.querySelector(".nui-note__result[data-error]") ?? undefined,
    "the message",
  );
  const line = expectDefined(message.closest(".cm-line") ?? undefined, "the message's line");
  expectTrue(
    message.getBoundingClientRect().top >=
      line.getBoundingClientRect().top + parseFloat(getComputedStyle(line).lineHeight) - SUBPIXEL,
    "the message sits on a row of its own under its line",
  );
  // And nothing under it but the next line: the line is its text's row and the message's rows.
  expectTrue(
    line.getBoundingClientRect().bottom - message.getBoundingClientRect().bottom <= SUBPIXEL + 1,
    "no empty row under the message",
  );
}
