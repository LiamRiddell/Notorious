/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note worked out by the real Solve Engine (#1502, ADR-0157): the harness's
 * stand-in for the core (solveStandIn.ts) runs the engine in a worker as the note is typed, so
 * `2 * 3 =` shows 6 at the line's right with nothing set by the story, a line typed under it
 * shows its own answer, and a change to the first line takes its answer away and gives the new
 * one. The play waits for what the engine answers; it never sets a result itself.
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The results drawn at the right of the edited note's lines, top to bottom.
 */
function shownResults(view: EditorView): string[] {
  return [...view.dom.querySelectorAll(".nui-note__result")].map((result) =>
    result.textContent ?? ""
  );
}

/**
 * Opens the note `id`, clears it and types `2 * 3 =`; the engine's answer of 6 shows beside the
 * line while the note is still edited. A sum of money typed under it gets its own answer, and the
 * first line changed to `2 * 4 =` gets 8. No work-out failed, and the answers came from the
 * engine in a worker.
 */
export async function resultsFromTheEngine(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "" } });
  typeText(view, "2 * 3 =");
  await waitUntil(() => shownResults(view).join() === "6", "6 from the engine beside 2 * 3 =");
  // A second line, typed in pieces as a person types, is worked out too.
  for (const piece of ["\nflights", " = 2", " * 640", " GBP"]) typeText(view, piece);
  await waitUntil(
    () => shownResults(view).length === 2 && shownResults(view)[0] === "6",
    "the flights' answer under the 6",
  );
  expectTrue(shownResults(view)[1]?.includes("1,280") === true, "1,280 pounds for the flights");
  // The first line changed: the engine's next answer gives its new result.
  view.dispatch({ changes: { from: 4, to: 5, insert: "4" } });
  await waitUntil(() => shownResults(view)[0] === "8", "8 from the engine beside 2 * 4 =");
  await state.solvedSettled();
  const counts = state.solved();
  expectEqual(counts.failures, 0, "no work-out failed");
  expectTrue(counts.answers >= 3, `${counts.answers} answers came back from the engine`);
}
