/**
 * @module
 * Where a line's label is opened and moved (#67, #108): which label Enter or Add text opens on the
 * one selected line, the next free place along it for a new one, the caret placed in the drawn
 * label nearest a point, and the one change a label drag makes. These are the board's input and
 * stay the core's with the canvas's gestures (ADR-0397); the label editor itself, which types and
 * sends the text, is the connectors plugin's (`PagePlugin.lines.labelEdits`).
 */
import type { CommandCall } from "../edits.ts";
import type { LabelEditor } from "../plugins/linesPart.ts";

/**
 * Where a label added to a line goes when nothing says (#67): the middle, then the quarters,
 * then the eighths, the first place no label sits within a twentieth of the line.
 */
export function nextLabelPlace(taken: readonly number[]): number {
  const places = taken.filter(Number.isFinite);
  for (let parts = 2; parts <= 64; parts *= 2) {
    for (let step = 1; step < parts; step += 2) {
      const place = step / parts;
      if (places.every((other) => Math.abs(other - place) >= 0.05)) return place;
    }
  }
  return 0.5;
}

/**
 * Puts the caret in a label's editor nearest board point `at`, through `toScreen` and the page's
 * caret from a point, or at the end of its text with no point or no page.
 */
export function placeCaret(
  editor: LabelEditor,
  at: { readonly x: number; readonly y: number } | null,
  toScreen: (point: { readonly x: number; readonly y: number }) => { x: number; y: number } | null,
): void {
  if (typeof document === "undefined" || !(editor instanceof Node)) return;
  const selection = globalThis.getSelection?.();
  if (selection === null || selection === undefined) return;
  const screen = at === null ? null : toScreen(at);
  const found = screen === null ? null : document.caretPositionFromPoint?.(screen.x, screen.y);
  const range = document.createRange();
  if (found !== null && found !== undefined && editor.contains(found.offsetNode)) {
    range.setStart(found.offsetNode, found.offset);
    range.collapse(true);
  } else {
    range.selectNodeContents(editor);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * What Enter or Add text on the selected lines opens (#67): with one line selected alone, its
 * first label, or a new one at the next free place along it when it has none or `add` asks;
 * null otherwise.
 */
export function lineLabelTarget(
  selected: readonly string[],
  labelsOf: (
    connector: string,
  ) => readonly { readonly id: string; readonly position: number }[] | undefined,
  add: boolean,
): { readonly connector: string; readonly label: string | null; readonly position: number } | null {
  const [only] = selected;
  if (only === undefined || selected.length !== 1) return null;
  const labels = labelsOf(only);
  if (labels === undefined) return null;
  const [first] = labels;
  if (!add && first !== undefined) {
    return { connector: only, label: first.id, position: first.position };
  }
  return {
    connector: only,
    label: null,
    position: nextLabelPlace(labels.map((each) => each.position)),
  };
}

/**
 * The one change that moves connector `connector`'s label `label` to `position` along its line,
 * where a drag let it go (#108); nothing for a place that is not a number from 0 to 1.
 */
export function labelMoveCall(
  connector: string,
  label: string,
  position: number,
): CommandCall | null {
  if (!(position >= 0 && position <= 1)) return null;
  return { command: "board.connector.label", input: { id: connector, label, position } };
}
