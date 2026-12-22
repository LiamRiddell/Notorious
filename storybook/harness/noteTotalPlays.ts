/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note's Total (ADR-0165): the Total the note's Solve worker worked out shows on
 * the card's Total strip and on its header when it is collapsed, and goes when a later answer
 * gives none.
 */
import { expectDefined } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The text of card `id`'s Total, or null when it shows none.
 */
function shownTotal(id: string): string | null {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return card?.querySelector(".nui-note__total-value")?.textContent ?? null;
}

/**
 * Types `2 km` and `300 m` into the note `id` and leaves the edit. Solve's answer with the Total
 * `2.30 km` puts it on the card's Total strip; a later answer with no Total takes it away.
 */
export async function totalFromSolve(id: string): Promise<void> {
  // Open the note for editing and replace whatever it holds with two lengths.
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
  });
  typeText(view, "2 km\n300 m");
  await pressOn(view, "Escape");
  await state.settled();
  await waitUntil(() => !editorOpen(id), "the editor closed");
  // Solve answers with a Total, which shows on the card.
  const lines = [
    { line: 0, text: "2.00 km", error: false },
    { line: 1, text: "300.00 m", error: false },
  ];
  state.setResults(id, lines, "2.30 km");
  await waitUntil(
    () => shownTotal(id) === "2.30 km",
    "the Total 2.30 km on the card",
  );
  // A later answer without a Total takes the strip away.
  state.setResults(id, lines);
  await waitUntil(
    () => shownTotal(id) === null,
    "no Total once Solve gives none",
  );
}
