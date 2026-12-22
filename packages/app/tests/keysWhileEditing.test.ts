/**
 * @module
 * Tests for where keys go while an edit is open (#138): the zoom keys move the board on Windows
 * (Ctrl) and macOS (Cmd) alike, and every text key, tool letter, arrow, Tab, Alt letter and
 * AltGr character is the editor's, never the board's; and Tab in a note's text indents the lines
 * it touches by two spaces, Shift+Tab taking them back, with the selection kept on its text.
 */
import { stickyFieldBehaviors } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { EditorSelection, EditorState } from "@codemirror/state";
import { INDENT, indentLines } from "../src/blocks/shared/indentLines.ts";
import { bodyField, titleField } from "../src/blocks/shared/fieldBehaviors.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { assertFasterThan } from "#test-kit";

/**
 * Every key the editor keeps, with what it holds.
 */
const EDITOR_KEYS: readonly [string, Record<string, boolean | string>][] = [
  ["a", {}],
  ["v", {}],
  ["n", {}],
  ["t", {}],
  [" ", {}],
  ["Delete", {}],
  ["Backspace", {}],
  ["ArrowLeft", {}],
  ["ArrowRight", {}],
  ["ArrowUp", {}],
  ["ArrowDown", {}],
  ["Home", {}],
  ["End", {}],
  ["Enter", {}],
  ["Escape", {}],
  ["Tab", {}],
  ["Tab", { shiftKey: true }],
  ["F10", { altKey: true }],
  ["a", { altKey: true }],
  ["l", { altKey: true, shiftKey: true }],
];

for (const platform of ["windows", "macos"] as const) {
  const primary = platform === "macos" ? "metaKey" : "ctrlKey";

  Deno.test(`keys while editing (${platform}): the zoom keys move the board`, () => {
    const board = keyBoard({ selection: ["n1"], editing: true }, platform);
    board.press("=", { [primary]: true });
    board.press("-", { [primary]: true });
    board.press("0", { [primary]: true });
    assertEquals(board.log, ["in", "out", "zoom 1"]);
  });

  Deno.test(`keys while editing (${platform}): text keys and letters are the editor's`, () => {
    const board = keyBoard({ selection: ["n1"], editing: true }, platform);
    for (const [key, modifiers] of EDITOR_KEYS) {
      assertEquals(board.press(key, modifiers), "ignored", `${key} ${JSON.stringify(modifiers)}`);
    }
    // Select all, undo, redo, commit and a sticky's next (#205) with the main modifier are the
    // editor's too.
    for (const key of ["a", "z", "y", "Enter", "d"]) {
      assertEquals(board.press(key, { [primary]: true }), "ignored", `${primary} ${key}`);
    }
    assertEquals(board.log, []);
  });

  Deno.test(`keys while editing (${platform}): the mark keys format the text being edited`, () => {
    const board = keyBoard({ selection: ["n1"], editing: true }, platform);
    for (
      const [key, shiftKey] of [["b", false], ["i", false], ["u", false], ["x", true]] as const
    ) {
      assertEquals(board.press(key, { [primary]: true, shiftKey }), "handled", key);
    }
    assertEquals(board.log, ["format bold", "format italic", "format underline", "format strike"]);
  });
}

Deno.test("keys while editing: Ctrl+E writes a note's code, and no Ctrl+Alt key aligns", () => {
  const board = keyBoard({ selection: ["n1"], editing: true });
  assertEquals(board.press("e", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["markdown code"]);
  // A design tool's Ctrl+Alt+L, T and R are never bound: Windows reports AltGr as Ctrl+Alt (#203).
  for (const key of ["l", "t", "r"]) {
    assertEquals(board.press(key, { ctrlKey: true, altKey: true }), "ignored", key);
  }
  assertEquals(board.log, ["markdown code"]);
  // Out of an edit, Ctrl+E writes nothing.
  const resting = keyBoard({ selection: ["n1"] });
  resting.press("e", { ctrlKey: true });
  assert(!resting.log.includes("markdown code"));
});

Deno.test("keys while editing: AltGr characters type and are never read as Ctrl+Alt", () => {
  const board = keyBoard({ selection: ["n1"], editing: true });
  for (const [key, code] of [["@", "KeyQ"], ["ą", "KeyA"], ["€", "KeyE"], ["{", "Digit7"]]) {
    assertEquals(board.press(key, { ctrlKey: true, altKey: true, code }), "ignored", key);
  }
  assertEquals(board.log, []);
});

Deno.test("keys while editing: only a note's text indents with Tab", () => {
  assertEquals(bodyField("note.textLabel", "", { tab: "indent" }).tab, "indent");
  assertEquals(bodyField("note.textLabel", "").tab, "stay");
  assertEquals(titleField("note.titleLabel", "").tab, "stay");
});

Deno.test("keys while editing: Tab in each of a sticky's fields makes the next sticky", () => {
  // The sticky's fields, as its editor hands them to their views (#205).
  const fields = stickyFieldBehaviors();
  assertEquals(fields.map((field) => [field.label, field.tab]), [
    ["Sticky title", "next"],
    ["Sticky text", "next"],
    ["Sticky text", "next"],
  ]);
});

Deno.test("keys while editing: a mind map node's Tab adds a child and Enter a sibling", () => {
  // A shape is a mind map's node (#166), its field the shapes plugin's; no shared field takes
  // either.
  const field = bodyField("text.label", "", { tab: "child", enter: "sibling" });
  assertEquals([field.label, field.tab, field.enter], ["Text", "child", "sibling"]);
  for (const other of [...stickyFieldBehaviors(), bodyField("note.textLabel", "")]) {
    assert(other.tab !== "child" && other.enter !== "sibling", other.label);
  }
});

/**
 * A state holding `text` with `selection`, its text and selection after one indent or outdent.
 */
function indented(text: string, selection: EditorSelection, direction: 1 | -1) {
  const extensions = EditorState.allowMultipleSelections.of(true);
  const state = EditorState.create({ doc: text, selection, extensions });
  const change = indentLines(state, direction);
  if (change === null) return null;
  const next = state.update(change).state;
  return {
    text: next.doc.toString(),
    ranges: next.selection.ranges.map((range) => [range.anchor, range.head]),
  };
}

Deno.test("indent: Tab adds two spaces to each line the selection touches", () => {
  assertEquals(INDENT, "  ");
  // A caret indents its line and stays on the same character.
  assertEquals(indented("ab\ncd", EditorSelection.single(4), 1), {
    text: "ab\n  cd",
    ranges: [[6, 6]],
  });
  // A selection over two lines indents both; one ending at a line's start leaves that line.
  assertEquals(indented("ab\ncd\nef", EditorSelection.single(0, 4), 1)?.text, "  ab\n  cd\nef");
  assertEquals(indented("ab\ncd\nef", EditorSelection.single(0, 3), 1)?.text, "  ab\ncd\nef");
  // Two carets on one line indent it once.
  const twice = EditorSelection.create([EditorSelection.cursor(0), EditorSelection.cursor(1)]);
  assertEquals(indented("ab", twice, 1)?.text, "  ab");
  assertEquals(indented("", EditorSelection.single(0), 1)?.text, "  ");
});

Deno.test("indent: Shift+Tab takes back up to two spaces and never a tab or a letter", () => {
  assertEquals(indented("    ab", EditorSelection.single(6), -1), {
    text: "  ab",
    ranges: [[4, 4]],
  });
  assertEquals(indented(" ab\nx", EditorSelection.single(0, 5), -1)?.text, "ab\nx");
  assertEquals(indented("\tab", EditorSelection.single(0), -1), null);
  assertEquals(indented("ab", EditorSelection.single(0), -1), null);
  assertEquals(indented("", EditorSelection.single(0), -1), null);
});

Deno.test("indent: a million characters on many lines indent in one change", () => {
  const lines = "x".repeat(99).concat("\n").repeat(10_000);
  const started = performance.now();
  const result = indented(lines, EditorSelection.single(0, lines.length), 1);
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
  assert(result !== null);
  assertEquals(result.text.split("\n").filter((line) => line.startsWith(INDENT)).length, 10_000);
});
