/// <reference lib="dom" />
/**
 * @module
 * Play steps for the words a note's editor offers as a word is typed (ADR-0161): with a name
 * defined on the line above, typing its start lists it first, above Solve's own words; Down and
 * Up move the choice and Enter puts the chosen word in, the edit still open and no new line made.
 * Typing the start of a unit lists the units, more of the word narrows the list, and Escape
 * closes only the list, the edit still open.
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The words listed under the caret, top to bottom, the chosen one marked with a star.
 */
function listed(view: EditorView): string[] {
  return [...view.dom.querySelectorAll(".cm-tooltip-autocomplete li")].map(
    (item) => {
      const label = item.querySelector(".cm-completionLabel")?.textContent ??
        "";
      return item.getAttribute("aria-selected") === "true" ? `*${label}` : label;
    },
  );
}

/**
 * Waits until the list reads `words`, in order, the chosen one starred.
 */
async function listReads(
  view: EditorView,
  words: readonly string[],
): Promise<void> {
  await waitUntil(
    () => listed(view).join() === words.join(),
    `the list reading ${words.join()}`,
  );
}

/**
 * Opens the note `id`, clears it and defines `flights` on its first line. On the next line
 * `fl` lists `flights` first, then Solve's `floor`; Down chooses `floor`, Up `flights` again, and
 * Enter puts it in. `* 2 kilo` lists the units, `kilom` narrows them to kilometer, and Escape
 * closes the list while the note stays open.
 */
export async function suggestionsWhileTyping(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
  });
  typeText(view, "flights = 2 * 640 GBP\n");
  await waitUntil(
    () => state.block(id)?.text === "flights = 2 * 640 GBP\n",
    "the name sent",
  );
  typeText(view, "fl");
  await listReads(view, ["*flights", "floor"]);
  await pressOn(view, "ArrowDown");
  await listReads(view, ["flights", "*floor"]);
  await pressOn(view, "ArrowUp");
  await listReads(view, ["*flights", "floor"]);
  await pressOn(view, "Enter");
  await waitUntil(() => listed(view).length === 0, "the list closed");
  expectEqual(
    view.state.doc.line(2).text,
    "flights",
    "the chosen word in place of fl",
  );
  expectEqual(view.state.doc.lines, 2, "Enter made no new line");
  // A unit's start lists the units with their measures; more of it narrows the list.
  typeText(view, " * 2 kilo");
  await listReads(view, ["*kilobyte", "kilogram", "kilometer"]);
  const details = [...view.dom.querySelectorAll(".cm-completionDetail")].map((
    detail,
  ) => detail.textContent ?? "");
  expectSameList(
    details,
    ["data", "mass", "length"],
    "each unit's measure beside it",
  );
  typeText(view, "m");
  await listReads(view, ["*kilometer"]);
  await pressOn(view, "Escape");
  await waitUntil(() => listed(view).length === 0, "Escape closed the list");
  expectTrue(
    editorOpen(id),
    "Escape closed only the list; the note is still edited",
  );
  expectEqual(
    view.state.doc.line(2).text,
    "flights * 2 kilom",
    "nothing put in by Escape",
  );
}
