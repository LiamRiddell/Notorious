/**
 * The board's shortcuts (#156): every key runs a registered command through the dispatcher, the
 * settled key map (docs/research/canvas-shortcut-map.md) replaces the old letters, a key has one
 * meaning per scope, type-to-edit comes before the letters, the Escape order holds, held keys and
 * gestures behave, and the "Single-key shortcuts" preference turns off only what it should.
 */
import "#every-plugin-model";
import "#sticky-page";
import "./frameStandIns.ts";
import "./strokeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { ARROW_PAN, NUDGE } from "@notorious/commands";
import { keyBoard } from "./keyboardHelpers.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
// The presence plugin's keyed commands, as stand-ins (ADR-0373).
import "./presenceStandIns.ts";
// The comments plugin's Shift+C, as a stand-in (ADR-0374).
import "./commentsStandIns.ts";
// The arranging plugin's keyed commands, as stand-ins (ADR-0376).
import "./arrangingStandIns.ts";

Deno.test("shortcuts: each key runs the command of its button or row", () => {
  const board = keyBoard({ selection: ["n1"] });
  useBoardStore.getState().setCommentsShown(true);
  // Each key as the map gives it, the digits by their physical keys.
  const keys: [string, Record<string, boolean>][] = [
    ["z", { ctrlKey: true }],
    ["Z", { ctrlKey: true, shiftKey: true }],
    ["y", { ctrlKey: true }],
    ["=", { ctrlKey: true }],
    ["+", { ctrlKey: true, shiftKey: true }],
    ["-", { ctrlKey: true }],
    ["0", { ctrlKey: true }],
    [")", { shiftKey: true }],
    ["Delete", {}],
    ["Backspace", {}],
    ["!", { shiftKey: true }],
    ["@", { shiftKey: true }],
    ["Enter", {}],
    ["F2", {}],
    ["F10", { shiftKey: true }],
    ["ContextMenu", {}],
    ["E", { ctrlKey: true, shiftKey: true }],
    ["g", {}],
    ["m", {}],
    // Shift+C hides the comment pins (#209); C alone picks the comment tool.
    ["C", { shiftKey: true }],
    ["a", { ctrlKey: true }],
  ];
  const codes: Readonly<Record<string, string>> = { ")": "Digit0", "!": "Digit1", "@": "Digit2" };
  for (const [key, modifiers] of keys) {
    const code = codes[key];
    assertEquals(board.press(key, { ...modifiers, ...(code ? { code } : {}) }), "handled", key);
  }
  assertEquals(board.log, [
    "undo",
    "redo",
    "redo",
    "in",
    "in",
    "out",
    "zoom 1",
    "zoom 1",
    "remove",
    "remove",
    "fit all",
    "fit selection",
    "edit n1",
    "rename n1",
    "menu",
    "menu",
    "export",
    "grid false",
    "minimap false",
    "select 3",
    "select connectors 2",
  ]);
  // Shift+C ran the comments plugin's handler, which hides the pins in the board store.
  assertEquals(useBoardStore.getState().commentsShown, false);
});

Deno.test("shortcuts: the reference whiteboard's tool letters, and the letters of tools not built do nothing", () => {
  const empty = keyBoard({ selection: [] });
  for (const key of ["v", "h", "d", "n", "l", "f", "p", "e", "c"]) {
    assertEquals(empty.press(key), "handled", key);
  }
  assertEquals(empty.press("P", { shiftKey: true }), "handled", "Shift+P");
  assertEquals(empty.log, [
    "tool select",
    "tool hand",
    "tool note",
    "tool sticky",
    // L draws a Line, straight with no heads (parity_15).
    "tool connect line",
    "tool frame",
    // P picks the pen and Shift+P the highlighter (#167).
    "tool stroke",
    // E picks the eraser (#201).
    "tool erase eraser",
    // C picks the comment tool (#208).
    "tool comment",
    "tool stroke highlighter",
  ]);
  // Q with Select in use has nothing to lock (#175); B means
  // something only in the rail; Shift with a letter is another key (Shift+V flips). S, R and O
  // pick the shape tool on a page composed with the shapes plugin (shapeRail.test.ts).
  const waiting = keyBoard({ selection: [] });
  assertEquals(waiting.press("q"), "handled");
  for (const key of ["b", "x", "s", "r", "o"]) {
    assertEquals(waiting.press(key), "ignored", key);
  }
  for (const key of ["V", "N", "D"]) {
    assertEquals(waiting.press(key, { shiftKey: true }), "ignored", `Shift+${key}`);
  }
  assertEquals(waiting.log, []);
  // With a selection that does not type (two blocks), the tool letters still pick tools. F frames
  // the selection on a page composed with the frames plugin, whose key it is (ADR-0396).
  const two = keyBoard({ selection: ["a", "b"] });
  two.press("n");
  two.press("v");
  assertEquals(two.log, ["tool sticky", "tool select"]);
});

Deno.test("shortcuts: a key typed with one sticky selected types into it, before the letters", () => {
  const typing = keyBoard({ selection: ["s1"], typing: true });
  for (const key of ["n", "N", "d", "f", "v", "é", "Я", "\u{1f600}", "1", "?"]) {
    typing.press(key, key === "N" ? { shiftKey: true } : {});
  }
  // Shift with a digit keeps its zoom, Space pans, Enter edits, Ctrl, Cmd or Alt never type.
  typing.press("!", { shiftKey: true, code: "Digit1" });
  typing.press(")", { shiftKey: true, code: "Digit0" });
  assertEquals(typing.press(" "), "ignored");
  typing.press("Enter");
  assertEquals(typing.press("s", { ctrlKey: true }), "ignored");
  assertEquals(typing.press("s", { metaKey: true }), "ignored");
  assertEquals(typing.press("q", { altKey: true, code: "KeyQ" }), "ignored");
  // Alt+S aligns the bottoms (#1307), which for one sticky only says why: it never types.
  typing.press("s", { altKey: true, code: "KeyS" });
  typing.press("Escape");
  assertEquals(typing.log, [
    "type n",
    "type N",
    "type d",
    "type f",
    "type v",
    "type é",
    "type Я",
    "type \u{1f600}",
    "type 1",
    "type ?",
    "fit all",
    "zoom 1",
    "edit s1",
    "align bottom",
    "cancel",
    "select 0",
  ]);
  // AltGr typing is typing: Polish "ą" goes into the sticky, never select all.
  const polish = keyBoard({ selection: ["s1"], typing: true });
  polish.press("ą", { ctrlKey: true, altKey: true, code: "KeyA" });
  assertEquals(polish.log, ["type ą"]);
});

Deno.test("shortcuts: arrows nudge the selection by one or ten, or move the view", () => {
  const board = keyBoard({ selection: ["a", "b"] });
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]) board.press(key);
  board.press("ArrowLeft", { shiftKey: true });
  board.press("ArrowDown", { shiftKey: true });
  // Alt with an arrow duplicates that way (#192); Ctrl with one steps between blocks (#190).
  assertEquals(board.press("ArrowUp", { altKey: true }), "handled");
  // Each names the key held, so the nudge lands when that key comes up (#1398).
  assertEquals(board.log, [
    `nudge -${NUDGE.step} 0 held ArrowLeft`,
    `nudge ${NUDGE.step} 0 held ArrowRight`,
    `nudge 0 -${NUDGE.step} held ArrowUp`,
    `nudge 0 ${NUDGE.step} held ArrowDown`,
    `nudge -${NUDGE.large} 0 held ArrowLeft`,
    `nudge 0 ${NUDGE.large} held ArrowDown`,
    "duplicate up",
  ]);
  const empty = keyBoard({ selection: [] });
  empty.press("ArrowLeft");
  empty.press("ArrowDown");
  // Shift moves 80% of the view: the test's view is 1000 by 500.
  empty.press("ArrowRight", { shiftKey: true });
  empty.press("ArrowUp", { shiftKey: true });
  assertEquals(empty.log, [
    `pan -${ARROW_PAN.pixels} 0`,
    `pan 0 ${ARROW_PAN.pixels}`,
    "pan 800 0",
    "pan 0 -400",
  ]);
  // Enter edits one block only, and a selection of none does nothing on Delete.
  assertEquals(empty.press("Enter"), "ignored");
  assertEquals(empty.press("Delete"), "ignored");
  assertEquals(board.press("Enter"), "ignored", "not two at once");
});

Deno.test("shortcuts: a gesture under way stops on Escape or undo, and every other key waits", () => {
  const dragging = keyBoard({ busy: true, tool: "connect" });
  dragging.press("Escape", { shiftKey: true });
  assertEquals(dragging.log, ["cancel"], "the gesture stops, the tool and the selection stay");
  const held = keyBoard({ busy: true });
  held.press("z", { ctrlKey: true });
  held.press("z", { ctrlKey: true, repeat: true });
  held.press("Z", { ctrlKey: true, shiftKey: true });
  assertEquals(held.log, ["cancel", "undo", "redo"], "one stop, then undo and redo");
  // Mid-gesture, nothing else runs: not even a modifier pressed or let go.
  const waiting = keyBoard({ busy: true });
  const keys: [string, Record<string, unknown>][] = [
    ["a", { ctrlKey: true }],
    ["0", { ctrlKey: true }],
    ["Delete", {}],
    ["ArrowLeft", {}],
    ["Enter", {}],
    ["!", { shiftKey: true, code: "Digit1" }],
    ["v", {}],
    ["Shift", { shiftKey: true }],
    ["Control", { ctrlKey: true }],
    ["Alt", { altKey: true }],
    ["AltGraph", {}],
  ];
  for (const [key, modifiers] of keys) assertEquals(waiting.press(key, modifiers), "ignored", key);
  assertEquals(waiting.log, []);
});

Deno.test("shortcuts: the Escape order: a menu, a gesture, the tool, then the selection", () => {
  // The pen is not built; the line tool stands in for "a tool other than Select".
  const board = keyBoard({ tool: "connect", selection: ["s1"], overlay: true });
  board.press("Escape");
  assertEquals(board.log, ["close overlay"]);
  board.press("Escape");
  assertEquals(board.log.slice(1), ["cancel", "tool select"], "Select, and the sticky kept");
  assertEquals(board.state.selection, ["s1"]);
  board.press("Escape");
  assertEquals(board.log.slice(3), ["cancel", "select 0"]);
  assertEquals(board.press("Escape"), "handled", "a fourth press asks the same and never throws");
});

Deno.test("shortcuts: a held tool key picks once; undo, zoom and nudges repeat", () => {
  const board = keyBoard({ selection: [] });
  board.press("n");
  for (let repeat = 0; repeat < 5; repeat++) {
    assertEquals(board.press("n", { repeat: true }), "handled", "swallowed, not typed");
  }
  board.press("z", { ctrlKey: true, repeat: true });
  board.press("=", { ctrlKey: true, repeat: true });
  board.press("ArrowLeft", { repeat: true });
  board.press("g", { repeat: true });
  assertEquals(board.log, ["tool sticky", "undo", "in", "pan -80 0"]);
});

Deno.test("shortcuts: a held arrow names its physical key and says each repeat (#1398)", () => {
  const board = keyBoard({ selection: ["a"] });
  board.press("ArrowRight", { code: "ArrowRight" });
  board.press("ArrowRight", { code: "ArrowRight", repeat: true });
  board.press("ArrowDown", { code: "ArrowDown", shiftKey: true, repeat: true });
  // A synthetic press with no code is named by its key, as its release will be.
  board.press("ArrowUp", { code: "" });
  assertEquals(board.log, [
    "nudge 1 0 held ArrowRight",
    "nudge 1 0 held ArrowRight repeat",
    "nudge 0 10 held ArrowDown repeat",
    "nudge 0 -1 held ArrowUp",
  ]);
});

Deno.test("shortcuts: while a held nudge shows, the arrows add to it and every other key waits", () => {
  const board = keyBoard({ selection: ["a"], nudging: true });
  board.press("ArrowLeft", { repeat: true });
  board.press("ArrowUp", { shiftKey: true });
  // Delete, a tool letter, select all and Enter wait for the nudge to land, as during a drag.
  for (
    const [key, modifiers] of [["Delete", {}], ["n", {}], ["a", { ctrlKey: true }], [
      "Enter",
      {},
    ]] as const
  ) {
    assertEquals(board.press(key, modifiers), "ignored", key);
  }
  assertEquals(board.log, ["nudge -1 0 held ArrowLeft repeat", "nudge 0 -10 held ArrowUp"]);
});

Deno.test("shortcuts: Escape, undo and redo mid-nudge drop it and do nothing else", () => {
  for (
    const [key, modifiers] of [
      ["Escape", {}],
      ["Escape", { shiftKey: true }],
      ["z", { ctrlKey: true }],
      ["y", { ctrlKey: true }],
    ] as const
  ) {
    const board = keyBoard({ selection: ["a"], nudging: true });
    assertEquals(board.press(key, modifiers), "handled", key);
    assertEquals(board.log, ["cancel"], `${key} drops the nudge, keeping the selection`);
    assertEquals(board.state.selection, ["a"]);
    assertEquals(board.state.nudging, false);
  }
  // With chrome hidden or a peek open, the nudge still drops first.
  const hidden = keyBoard({ selection: ["a"], nudging: true, chromeHidden: true, peek: true });
  hidden.press("Escape");
  assertEquals(hidden.log, ["cancel"]);
  assertEquals(hidden.state.chromeHidden, true, "the next Escape shows the controls");
});

Deno.test("shortcuts: during a drag the arrows still wait, a held nudge or not", () => {
  const board = keyBoard({ selection: ["a"], busy: true, nudging: true });
  assertEquals(board.press("ArrowRight"), "ignored");
  assertEquals(board.log, []);
});

Deno.test("shortcuts: while editing, a held nudge leaves the keys to the editor", () => {
  const board = keyBoard({ selection: ["a"], editing: true, nudging: true });
  assertEquals(board.press("ArrowRight"), "ignored");
  assertEquals(board.press("Escape"), "ignored");
  assertEquals(board.log, []);
});

Deno.test("shortcuts: with single-key shortcuts off, letters do nothing and Ctrl keys still run", () => {
  const board = keyBoard({ selection: [] });
  board.singleKeys = false;
  for (const key of ["v", "n", "g", "m"]) assertEquals(board.press(key), "ignored", key);
  assertEquals(board.press("!", { shiftKey: true, code: "Digit1" }), "ignored");
  board.press("z", { ctrlKey: true });
  board.press("1", { altKey: true, code: "Digit1" });
  board.press("ArrowLeft");
  board.press("Escape");
  assertEquals(board.log, ["undo", "fit all", "pan -80 0", "cancel"]);
  // Typing into a selected sticky is a single key too, and waits with the rest.
  const typing = keyBoard({ selection: ["s1"], typing: true });
  typing.singleKeys = false;
  assertEquals(typing.press("n"), "ignored");
  typing.press("Delete");
  assertEquals(typing.log, ["remove"]);
});

Deno.test("shortcuts: while an edit is open only the zoom keys reach the board", () => {
  const board = keyBoard({ selection: ["n1"], editing: true });
  for (const key of ["v", "n", "Delete", "Enter", "Escape", "ArrowLeft", "g"]) {
    assertEquals(board.press(key), "ignored", key);
  }
  assertEquals(board.press("z", { ctrlKey: true }), "ignored", "the editor's own undo");
  assertEquals(board.press("a", { ctrlKey: true }), "ignored", "select all in the field");
  board.press("=", { ctrlKey: true });
  board.press("-", { ctrlKey: true });
  board.press("0", { ctrlKey: true });
  assertEquals(board.log, ["in", "out", "zoom 1"]);
});

Deno.test("shortcuts: on macOS Cmd is the main modifier and Ctrl takes nothing", () => {
  const mac = keyBoard({ selection: ["n1"] }, "macos");
  mac.press("z", { metaKey: true });
  mac.press("z", { metaKey: true, shiftKey: true });
  assertEquals(mac.press("z", { ctrlKey: true }), "ignored");
  mac.press("¡", { altKey: true, code: "Digit1" });
  assertEquals(mac.log, ["undo", "redo", "fit all"]);
  const windows = keyBoard({ selection: ["n1"] });
  assertEquals(windows.press("z", { metaKey: true }), "ignored", "the Win key runs nothing");
  assertEquals(windows.press("z", { metaKey: true, ctrlKey: true }), "ignored");
});

Deno.test("shortcuts: twenty keys a second, and a thousand, each dispatch well inside 16 ms", () => {
  const board = keyBoard({ selection: ["a"] });
  const keys = ["ArrowLeft", "ArrowRight", "v", "h", "=", "-"];
  const started = performance.now();
  for (let index = 0; index < 1_000; index++) {
    const key = keys[index % keys.length] ?? "";
    board.press(key, key === "=" || key === "-" ? { ctrlKey: true } : {});
  }
  const mean = (performance.now() - started) / 1_000;
  assert(mean < 1, `${mean.toFixed(3)} ms a key`);
  assertEquals(board.log.length, 1_000, "every key ran, in order");
  assertEquals(board.log.slice(0, 3), [
    "nudge -1 0 held ArrowLeft",
    "nudge 1 0 held ArrowRight",
    "tool select",
  ]);
});

Deno.test("shortcuts: the slash opens the cursor chat input, and does so only for the board (#985)", () => {
  const board = keyBoard();
  assertEquals(board.press("/"), "handled");
  assertEquals(board.log, ["open chat"]);
  // With single keys off, a plain symbol key is left for the page.
  const off = keyBoard();
  off.singleKeys = false;
  assertEquals(off.press("/"), "ignored");
  assertEquals(off.log, []);
  // With Ctrl held it is not the chat's key but the palette's (ADR-0445).
  const ctrl = keyBoard();
  assertEquals(ctrl.press("/", { ctrlKey: true }), "handled");
  assertEquals(ctrl.log, ["command bar"]);
});
