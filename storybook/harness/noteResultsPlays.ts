/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note's results while it is edited (#490, ADR-0157): `2 * 3 =` typed into a
 * note shows 6 at the line's right as soon as Solve's answer comes, without leaving the edit; a
 * line typed after it keeps the 6 beside the first; a change to the first line takes its 6
 * away until the next answer, so a result never sits beside a line it is not for; and the
 * answer for the changed line shows in its place.
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The results drawn at the right of the edited note's lines, top to bottom.
 */
function shownResults(view: EditorView): string[] {
  return [...view.dom.querySelectorAll(".nui-note__result")].map((result) =>
    result.textContent ?? ""
  );
}

/**
 * Waits until the board holds `text` as the note's text, as the core would before it works the
 * text out, so the answer the play gives is for that text.
 */
async function sent(
  state: HarnessState,
  id: string,
  text: string,
): Promise<void> {
  await waitUntil(
    () => state.block(id)?.text === text,
    `the note's text "${text}" sent`,
  );
}

/**
 * Opens the note `id`, clears it and types `2 * 3 =`: Solve's answer of 6 shows beside the
 * line while the note is still edited. A second line keeps the 6; a change to the first line
 * takes it away; the answer for the changed text shows the new result.
 */
export async function resultsWhileTyping(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
  });
  typeText(view, "2 * 3 =");
  await sent(state, id, "2 * 3 =");
  expectSameList(shownResults(view), [], "no result before Solve answers");
  // Solve answers while the note is still open.
  state.setResults(id, [{ line: 0, text: "6", error: false }]);
  await waitUntil(() => shownResults(view).join() === "6", "6 beside 2 * 3 =");
  // A new line typed under it keeps the 6 beside the line it is for.
  typeText(view, "\nTotal");
  await sent(state, id, "2 * 3 =\nTotal");
  expectSameList(
    shownResults(view),
    ["6"],
    "the 6 kept while another line is typed",
  );
  // The first line changed: its 6 goes, since it is no longer the line Solve answered.
  view.dispatch({ changes: { from: 4, to: 5, insert: "4" } });
  await waitUntil(
    () => shownResults(view).length === 0,
    "the old 6 gone from 2 * 4 =",
  );
  await sent(state, id, "2 * 4 =\nTotal");
  state.setResults(id, [{ line: 0, text: "8", error: false }]);
  await waitUntil(() => shownResults(view).join() === "8", "8 beside 2 * 4 =");
}
