/**
 * @module
 * What a key does in a table's grid (#1409, ADR-0331), as a spreadsheet's keys do, decided without
 * the page so it is tested alone. On a selected cell: the arrows, Tab and Shift+Tab, Home and End
 * (Ctrl for the table's ends) move; Enter and F2 edit; a printable key replaces the cell's text
 * with itself; Backspace opens it empty, Delete empties it; Escape lets the cell go. In a cell's
 * editor: Enter, Tab and Up or Down keep the text and move on (Shift the other way), Escape puts
 * the cell back as it was, Alt+Enter adds a line to a text cell and Ctrl+; types today's date into
 * a date cell. Every other key is left to the board or to the editor.
 *
 * ```mermaid
 * flowchart LR
 *   SELECTED["A selected cell"] -->|"arrows, Tab, Home, End"| SELECTED
 *   SELECTED -->|"Enter, F2, typing, Backspace, double click"| EDITING["Its editor"]
 *   EDITING -->|"Enter, Tab, Up, Down: keep and move"| SELECTED
 *   EDITING -->|"Escape: put back"| SELECTED
 *   SELECTED -->|"Escape"| TABLE["The table selected"]
 * ```
 */
import type { CellStep, TableColumnType } from "@notorious/model/blocks";
import type { CellEntry, KeyPress } from "@notorious/app/plugin";

/**
 * What a key does on a selected cell.
 */
export type CellKeyAction =
  | { readonly kind: "step"; readonly step: CellStep }
  | { readonly kind: "edit"; readonly entry: CellEntry; readonly seed: string }
  | { readonly kind: "clear" }
  | { readonly kind: "release" };

/**
 * What a key does in a cell's editor: keep the text (and move by `step`), put the cell back, add
 * a line, or type today's date.
 */
export type EditorKeyAction =
  | { readonly kind: "commit"; readonly step: CellStep }
  | { readonly kind: "cancel" }
  | { readonly kind: "newline" }
  | { readonly kind: "today" };

/**
 * The arrows and the steps they take, and with Ctrl or Cmd, to the grid's edge.
 */
const ARROWS: Readonly<Record<string, readonly [CellStep, CellStep]>> = Object.freeze({
  ArrowUp: ["up", "top"],
  ArrowDown: ["down", "bottom"],
  ArrowLeft: ["left", "rowStart"],
  ArrowRight: ["right", "rowEnd"],
});

/**
 * The keys an input method or a dead key sends before the character it makes.
 */
const COMPOSING_KEYS: ReadonlySet<string> = new Set(["Process", "Dead"]);

/**
 * Whether Ctrl or Cmd is held, as the platform's command key.
 */
function commandHeld(press: KeyPress): boolean {
  return press.ctrlKey || press.metaKey;
}

/**
 * Whether a press types one character: a single character with no Ctrl, Cmd or Alt held, or with
 * AltGr, which types characters on many layouts.
 */
function typesCharacter(press: KeyPress): boolean {
  if ([...press.key].length !== 1) return false;
  if (press.altGraph === true) return true;
  return !press.ctrlKey && !press.metaKey && !press.altKey;
}

/**
 * The step a moving key takes, or undefined for a key that does not move.
 */
function movingStep(press: KeyPress): CellStep | undefined {
  const arrow = ARROWS[press.key];
  if (arrow !== undefined && Object.hasOwn(ARROWS, press.key)) {
    return commandHeld(press) ? arrow[1] : arrow[0];
  }
  if (press.key === "Tab" && !commandHeld(press) && !press.altKey) {
    return press.shiftKey ? "previous" : "next";
  }
  if (press.key === "Home") return commandHeld(press) ? "first" : "rowStart";
  if (press.key === "End") return commandHeld(press) ? "last" : "rowEnd";
  return undefined;
}

/**
 * What a key press does on a selected cell, or undefined when the cell leaves it to the board
 * (undo, the zoom keys, every chord it does not name).
 */
export function cellKeyAction(press: KeyPress): CellKeyAction | undefined {
  if (press.isComposing === true || COMPOSING_KEYS.has(press.key)) {
    return press.repeat === true ? undefined : { kind: "edit", entry: "select-all", seed: "" };
  }
  const step = movingStep(press);
  if (step !== undefined) return { kind: "step", step };
  const plain = !commandHeld(press) && !press.altKey;
  if (press.key === "Enter" && plain) {
    return press.shiftKey ? { kind: "step", step: "up" } : { kind: "edit", entry: "end", seed: "" };
  }
  if (press.key === "F2" && plain) return { kind: "edit", entry: "end", seed: "" };
  if (press.key === "Escape") return { kind: "release" };
  if (press.key === "Delete" && plain) return { kind: "clear" };
  if (press.key === "Backspace" && plain) return { kind: "edit", entry: "replace", seed: "" };
  // A held key repeating never opens the editor again; the first press did.
  if (typesCharacter(press) && press.repeat !== true) {
    return { kind: "edit", entry: "replace", seed: press.key };
  }
  return undefined;
}

/**
 * What a key press does in the editor of a cell of `type`, or undefined when the editor keeps it
 * (the caret, typing, its own undo). A choice's editor reads its own Up, Down and Enter first.
 */
export function editorKeyAction(
  press: KeyPress,
  type: TableColumnType,
): EditorKeyAction | undefined {
  if (press.isComposing === true || COMPOSING_KEYS.has(press.key)) return undefined;
  const command = commandHeld(press);
  if (press.key === "Escape") return { kind: "cancel" };
  if (press.key === "Enter" && press.altKey && !command) {
    return type === "text" ? { kind: "newline" } : undefined;
  }
  if (press.key === "Enter" && !command) {
    return { kind: "commit", step: press.shiftKey ? "up" : "down" };
  }
  if (press.key === "Tab" && !command && !press.altKey) {
    return { kind: "commit", step: press.shiftKey ? "previous" : "next" };
  }
  if ((press.key === "ArrowUp" || press.key === "ArrowDown") && !command && !press.altKey) {
    return { kind: "commit", step: press.key === "ArrowUp" ? "up" : "down" };
  }
  if (press.key === ";" && command && !press.altKey && type === "date") return { kind: "today" };
  return undefined;
}

/**
 * Today's date as a date cell stores it, `YYYY-MM-DD`, in the page's own time zone.
 */
export function todayCell(now: Date = new Date()): string {
  const year = String(now.getFullYear()).padStart(4, "0");
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
