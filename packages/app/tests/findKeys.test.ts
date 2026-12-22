/**
 * The keys of find (#210): Ctrl+F opens the bar wherever the keyboard is, F3 and Shift+F3 step,
 * Alt+Enter selects every match while the bar is open, macOS uses Cmd, and the keys never fall
 * through to the webview's own find.
 */
import "./frameStandIns.ts";
import { assertEquals } from "@std/assert";
import { keyBoard } from "./keyboardHelpers.ts";

Deno.test("find keys: Ctrl+F opens the bar, on the board and while an edit is open", () => {
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("f", { ctrlKey: true }), "handled");
  const editing = keyBoard({ selection: ["n1"], editing: true });
  assertEquals(editing.press("f", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["find open"]);
  assertEquals(editing.log, ["find open"]);
});

Deno.test("find keys: a bare F is still the frame tool, and Ctrl+F is not", () => {
  const board = keyBoard({ selection: [] });
  board.press("f");
  board.press("f", { ctrlKey: true });
  assertEquals(board.log, ["tool frame", "find open"]);
});

Deno.test("find keys: F3 and Shift+F3 step, and are handled with the bar closed so the webview's find stays shut", () => {
  const board = keyBoard({ selection: [] });
  assertEquals(board.press("F3"), "handled");
  assertEquals(board.press("F3", { shiftKey: true }), "handled");
  assertEquals(board.log, ["find next", "find previous"]);
});

Deno.test("find keys: Alt+Enter selects all matches only while the bar is open", () => {
  const closed = keyBoard({ selection: [] });
  assertEquals(closed.press("Enter", { altKey: true }), "ignored");
  assertEquals(closed.log, []);
  const open = keyBoard({ selection: [], findOpen: true });
  assertEquals(open.press("Enter", { altKey: true }), "handled");
  assertEquals(open.log, ["find select all"]);
});

Deno.test("find keys: on macOS Cmd+F opens the bar and Ctrl+F does not", () => {
  const mac = keyBoard({ selection: [] }, "macos");
  assertEquals(mac.press("f", { metaKey: true }), "handled");
  assertEquals(mac.press("f", { ctrlKey: true }), "ignored");
  assertEquals(mac.log, ["find open"]);
});

Deno.test("find keys: Escape closes the bar first", () => {
  const board = keyBoard({ selection: ["n1"], findOpen: true });
  board.press("Escape");
  assertEquals(board.log, ["find close"]);
});
