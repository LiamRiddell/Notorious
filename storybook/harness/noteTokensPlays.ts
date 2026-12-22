/// <reference lib="dom" />
/**
 * @module
 * Play steps for a note colored by Solve's own token categories (ADR-0162): while the note is
 * edited, a word the kit's tokenizer reads as a plain name but Solve reads as a unit or a function
 * takes Solve's color, and a comment, which Solve leaves out, keeps the kit's. Once the edit ends
 * the card at rest is colored the same way (ADR-0164).
 */
import type { EditorView } from "@codemirror/view";
import { expectDefined, expectEqual } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The colors drawn on the parts of the note reading `word`, as the kit's class names.
 */
function colorsOf(view: EditorView, word: string): string[] {
  return colorsIn(view.contentDOM, word);
}

/**
 * The colors drawn on the parts inside `root` reading `word`, as the kit's class names.
 */
function colorsIn(root: ParentNode, word: string): string[] {
  return [...root.querySelectorAll("[class*='nui-hl-']")]
    .filter((part) => part.textContent === word)
    .flatMap((part) => [...part.classList].filter((name) => name.startsWith("nui-hl-")));
}

/**
 * Waits until the parts reading `word` are drawn in `color` alone.
 */
async function drawnIn(
  view: EditorView,
  word: string,
  color: string,
): Promise<void> {
  await waitUntil(
    () => colorsOf(view, word).join() === `nui-hl-${color}`,
    `${word} drawn as ${color}`,
  );
}

/**
 * Opens the note `id`, clears it and types three lines. `miles` is drawn as a unit and `hex` as
 * a function, as Solve reads them, and the comment after `x = 5` keeps the kit's comment color.
 */
export async function solveColorsWhileTyping(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
  });
  typeText(view, "3 km to miles\nsqrt(16) in hex\nx = 5 // the count");
  await drawnIn(view, "miles", "unit");
  await drawnIn(view, "km", "unit");
  await drawnIn(view, "hex", "function");
  await drawnIn(view, "sqrt", "function");
  await drawnIn(view, "// the count", "comment");
  expectEqual(
    colorsOf(view, "to").join(),
    "nui-hl-keyword",
    "to drawn as a keyword",
  );
}

/**
 * The colors drawn on the parts of card `id` at rest reading `word`.
 */
function restingColorsOf(id: string, word: string): string[] {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return card === null ? [] : colorsIn(card, word);
}

/**
 * Types three lines into the note `id` and leaves the edit with Escape. At rest its card draws
 * `miles` as a unit and `hex` as a function, as Solve reads them and as the editor drew them,
 * where the kit's tokenizer would draw both as plain names; the comment keeps the kit's color.
 */
export async function solveColorsAtRest(id: string): Promise<void> {
  const state = await settledHarness();
  const at = expectDefined(state.blockOnScreen(id), "the note on screen");
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(id);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: "" },
  });
  typeText(view, "3 km to miles\nsqrt(16) in hex\nx = 5 // the count");
  await pressOn(view, "Escape");
  await state.settled();
  await waitUntil(() => !editorOpen(id), "the editor closed");
  // A line is a calculation because Solve answered it (#3938), so each of the three has its answer.
  state.setResults(id, [
    { line: 0, text: "1.86 miles", error: false },
    { line: 1, text: "0x4", error: false },
    { line: 2, text: "5", error: false },
  ]);
  const restingIn = (word: string, color: string) =>
    waitUntil(
      () => restingColorsOf(id, word).join() === `nui-hl-${color}`,
      `${word} drawn as ${color} at rest`,
    );
  await restingIn("miles", "unit");
  await restingIn("hex", "function");
  await restingIn("km", "unit");
  await restingIn("// the count", "comment");
}
