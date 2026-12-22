/**
 * @module
 * What a key does in a table's grid (../src/cellKeys.ts, #1409), which the board hands the
 * selected cell first through its board editor (packages/app/tests/boardEditor.test.ts): the
 * arrows, Tab, Home and End move; Enter, F2, Backspace and a printable key edit; Delete empties; Escape lets go; Ctrl and
 * Alt chords stay the board's; an input method's first press opens the cell for its composition;
 * and in a cell's editor, Enter, Tab and Up or Down keep the text and move, Escape puts it back,
 * Alt+Enter adds a line only to a text cell and Ctrl+; types today only into a date cell.
 */
import { assertEquals } from "@std/assert";
import type { CellStep } from "@notorious/model/blocks";
import type { KeyPress } from "@notorious/app/plugin";
import { cellKeyAction, editorKeyAction, todayCell } from "../src/cellKeys.ts";

/**
 * A press of `key` with no modifiers but those given.
 */
function press(key: string, held: Partial<KeyPress> = {}): KeyPress {
  return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held };
}

Deno.test("cell keys: the arrows, Tab, Home and End move, Ctrl to the grid's edge", () => {
  const steps: [KeyPress, CellStep][] = [
    [press("ArrowUp"), "up"],
    [press("ArrowDown"), "down"],
    [press("ArrowLeft"), "left"],
    [press("ArrowRight"), "right"],
    [press("ArrowRight", { shiftKey: true }), "right"],
    [press("ArrowUp", { ctrlKey: true }), "top"],
    [press("ArrowDown", { metaKey: true }), "bottom"],
    [press("ArrowLeft", { ctrlKey: true }), "rowStart"],
    [press("ArrowRight", { ctrlKey: true }), "rowEnd"],
    [press("Tab"), "next"],
    [press("Tab", { shiftKey: true }), "previous"],
    [press("Home"), "rowStart"],
    [press("End"), "rowEnd"],
    [press("Home", { ctrlKey: true }), "first"],
    [press("End", { ctrlKey: true }), "last"],
    [press("Enter", { shiftKey: true }), "up"],
  ];
  for (const [each, step] of steps) assertEquals(cellKeyAction(each), { kind: "step", step });
});

Deno.test("cell keys: Enter, F2, Backspace and typing edit, Delete empties, Escape lets go", () => {
  assertEquals(cellKeyAction(press("Enter")), { kind: "edit", entry: "end", seed: "" });
  assertEquals(cellKeyAction(press("F2")), { kind: "edit", entry: "end", seed: "" });
  assertEquals(cellKeyAction(press("Backspace")), { kind: "edit", entry: "replace", seed: "" });
  assertEquals(cellKeyAction(press("q")), { kind: "edit", entry: "replace", seed: "q" });
  assertEquals(cellKeyAction(press("Q", { shiftKey: true })), {
    kind: "edit",
    entry: "replace",
    seed: "Q",
  });
  // AltGr types characters on many layouts: it edits, as the character typed.
  assertEquals(cellKeyAction(press("@", { ctrlKey: true, altKey: true, altGraph: true })), {
    kind: "edit",
    entry: "replace",
    seed: "@",
  });
  assertEquals(cellKeyAction(press("Delete")), { kind: "clear" });
  assertEquals(cellKeyAction(press("Escape")), { kind: "release" });
  assertEquals(cellKeyAction(press("Escape", { shiftKey: true })), { kind: "release" });
});

Deno.test("cell keys: chords, repeats and other keys stay the board's", () => {
  for (
    const each of [
      press("z", { ctrlKey: true }),
      press("y", { metaKey: true }),
      press("c", { altKey: true }),
      press("Enter", { ctrlKey: true }),
      press("F2", { altKey: true }),
      press("Delete", { ctrlKey: true }),
      press("Tab", { altKey: true }),
      press("x", { repeat: true }),
      press("PageDown"),
      press("F6"),
      press("Shift", { shiftKey: true }),
      press("Unidentified"),
    ]
  ) assertEquals(cellKeyAction(each), undefined, each.key);
});

Deno.test("cell keys: an input method's first press opens the cell for its composition", () => {
  assertEquals(cellKeyAction(press("Process")), { kind: "edit", entry: "select-all", seed: "" });
  assertEquals(cellKeyAction(press("Dead")), { kind: "edit", entry: "select-all", seed: "" });
  assertEquals(cellKeyAction(press("a", { isComposing: true })), {
    kind: "edit",
    entry: "select-all",
    seed: "",
  });
  assertEquals(cellKeyAction(press("Process", { repeat: true })), undefined);
});

Deno.test("cell keys: in the editor, keys keep and move, Escape puts back, the rest is the field's", () => {
  // The keys that keep the text and move on, in each type's editor.
  assertEquals(editorKeyAction(press("Enter"), "text"), { kind: "commit", step: "down" });
  assertEquals(editorKeyAction(press("Enter", { shiftKey: true }), "number"), {
    kind: "commit",
    step: "up",
  });
  assertEquals(editorKeyAction(press("Tab"), "date"), { kind: "commit", step: "next" });
  assertEquals(editorKeyAction(press("Tab", { shiftKey: true }), "link"), {
    kind: "commit",
    step: "previous",
  });
  assertEquals(editorKeyAction(press("ArrowUp"), "person"), { kind: "commit", step: "up" });
  assertEquals(editorKeyAction(press("ArrowDown"), "text"), { kind: "commit", step: "down" });
  assertEquals(editorKeyAction(press("Escape"), "choice"), { kind: "cancel" });
  for (
    const each of [
      press("ArrowLeft"),
      press("ArrowRight"),
      press("Home"),
      press("a"),
      press("Backspace"),
      press("z", { ctrlKey: true }),
      press("Enter", { ctrlKey: true }),
      press("Enter", { isComposing: true }),
      press("Process"),
    ]
  ) assertEquals(editorKeyAction(each, "text"), undefined, each.key);
});

Deno.test("cell keys: Alt+Enter adds a line only to text, Ctrl+; types today only into a date", () => {
  assertEquals(editorKeyAction(press("Enter", { altKey: true }), "text"), { kind: "newline" });
  assertEquals(editorKeyAction(press("Enter", { altKey: true }), "number"), undefined);
  assertEquals(editorKeyAction(press(";", { ctrlKey: true }), "date"), { kind: "today" });
  assertEquals(editorKeyAction(press(";", { metaKey: true }), "date"), { kind: "today" });
  assertEquals(editorKeyAction(press(";", { ctrlKey: true }), "text"), undefined);
  assertEquals(todayCell(new Date(2026, 10, 2, 23, 59)), "2026-11-02");
  assertEquals(todayCell(new Date(987, 0, 9)), "0987-01-09");
});
