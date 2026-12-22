/**
 * @module
 * The Arrange keys and the selection's arrange (#191, ADR-0077): both settled sets, the reference
 * whiteboard's Page Up and Page Down and a design tool's brackets, by their physical keys on any
 * layout; the steps repeat while held, the front and the back do not; and nothing runs with nothing
 * selected, while an edit is open, during a gesture, with AltGr or with the platform's other
 * modifier. The command is the arranging plugin's, here as a stand-in with its keys; what it sends
 * and says is tested in
 * `packages/plugin-arranging`.
 */
import { assertEquals } from "@std/assert";
import { chordLabel, parseChord } from "@notorious/commands";
import { keyBoard } from "./keyboardHelpers.ts";
// The arranging plugin's keyed commands, as stand-ins (ADR-0376).
import "./arrangingStandIns.ts";

Deno.test("arrange keys: the reference whiteboard's page keys and a design tool's brackets arrange the selection", () => {
  const board = keyBoard({ selection: ["s1"] });
  const presses: [string, Record<string, unknown>][] = [
    ["PageUp", {}],
    ["PageDown", {}],
    ["PageUp", { shiftKey: true }],
    ["PageDown", { shiftKey: true }],
    // Shift with a bracket types a brace; the press is matched by its physical key.
    ["}", { ctrlKey: true, shiftKey: true, code: "BracketRight" }],
    ["{", { ctrlKey: true, shiftKey: true, code: "BracketLeft" }],
    ["]", { ctrlKey: true, code: "BracketRight" }],
    ["[", { ctrlKey: true, code: "BracketLeft" }],
  ];
  for (const [key, modifiers] of presses) {
    assertEquals(board.press(key, modifiers), "handled", `${key} ${JSON.stringify(modifiers)}`);
  }
  assertEquals(board.log, [
    "arrange front",
    "arrange back",
    "arrange forward",
    "arrange backward",
    "arrange front",
    "arrange back",
    "arrange forward",
    "arrange backward",
  ]);
});

Deno.test("arrange keys: the brackets work by their physical key on other layouts", () => {
  const board = keyBoard({ selection: ["s1"] });
  // AZERTY types $ and £ on the key US calls BracketRight; ^ sits on BracketLeft.
  board.press("$", { ctrlKey: true, code: "BracketRight" });
  board.press("£", { ctrlKey: true, shiftKey: true, code: "BracketRight" });
  board.press("^", { ctrlKey: true, code: "BracketLeft" });
  assertEquals(board.log, ["arrange forward", "arrange front", "arrange backward"]);
  // A synthetic press with no physical key still matches the bracket typed.
  const plain = keyBoard({ selection: ["s1"] });
  plain.press("]", { ctrlKey: true });
  assertEquals(plain.log, ["arrange forward"]);
});

Deno.test("arrange keys: on macOS Cmd with the brackets, and Fn with an arrow is Page Up", () => {
  const mac = keyBoard({ selection: ["s1"] }, "macos");
  mac.press("]", { metaKey: true, code: "BracketRight" });
  mac.press("}", { metaKey: true, shiftKey: true, code: "BracketRight" });
  mac.press("PageUp", {});
  assertEquals(mac.press("]", { ctrlKey: true, code: "BracketRight" }), "ignored");
  assertEquals(mac.log, ["arrange forward", "arrange front", "arrange front"]);
});

Deno.test("arrange keys: the steps repeat while held; the front and the back go there once", () => {
  const board = keyBoard({ selection: ["s1"] });
  board.press("PageUp", { shiftKey: true });
  board.press("PageUp", { shiftKey: true, repeat: true });
  board.press("[", { ctrlKey: true, code: "BracketLeft", repeat: true });
  board.press("PageUp");
  assertEquals(board.press("PageUp", { repeat: true }), "handled", "swallowed while held");
  assertEquals(board.log, [
    "arrange forward",
    "arrange forward",
    "arrange backward",
    "arrange front",
  ]);
});

Deno.test("arrange keys: nothing with nothing selected, while editing or mid-gesture", () => {
  const empty = keyBoard({ selection: [] });
  for (const key of ["PageUp", "PageDown"]) assertEquals(empty.press(key), "ignored", key);
  assertEquals(empty.press("]", { ctrlKey: true, code: "BracketRight" }), "ignored");
  // Page Up and Page Down go to an open editor.
  const editing = keyBoard({ selection: ["s1"], editing: true });
  assertEquals(editing.press("PageUp"), "ignored");
  assertEquals(editing.press("PageDown", { shiftKey: true }), "ignored");
  const dragging = keyBoard({ selection: ["s1"], busy: true });
  assertEquals(dragging.press("PageUp"), "ignored");
  assertEquals(dragging.press("]", { ctrlKey: true, code: "BracketRight" }), "ignored");
  assertEquals([...empty.log, ...editing.log, ...dragging.log], []);
});

Deno.test("arrange keys: AltGr, Alt and the Win key with a bracket run nothing", () => {
  const board = keyBoard({ selection: ["s1"] });
  // German AltGr+9 types ], arriving as Ctrl and Alt.
  assertEquals(board.press("]", { ctrlKey: true, altKey: true, code: "Digit9" }), "ignored");
  // AltGr as the browser says it: the event's modifier state, which the press reads (9 is the
  // rail's ninth place, so a press that lost the AltGr would pick a tool).
  const altGraph = (name: string) => name === "AltGraph";
  assertEquals(board.press("]", { getModifierState: altGraph, code: "Digit9" }), "ignored");
  assertEquals(board.press("PageUp", { altKey: true }), "ignored");
  assertEquals(board.press("]", { metaKey: true, code: "BracketRight" }), "ignored");
  assertEquals(board.log, []);
});

Deno.test("arrange keys: Shift is allowed on a bracket and named as the key caps read it", () => {
  assertEquals(parseChord("Ctrl+Shift+]"), { primary: true, alt: false, shift: true, key: "]" });
  assertEquals(chordLabel(parseChord("Ctrl+Shift+[")), "Ctrl Shift [");
  assertEquals(chordLabel(parseChord("Ctrl+Shift+]"), "macos"), "⌘ ⇧ ]");
  assertEquals(chordLabel(parseChord("Shift+PageUp")), "Shift PgUp");
  assertEquals(chordLabel(parseChord("PageDown"), "macos"), "PgDn");
});
