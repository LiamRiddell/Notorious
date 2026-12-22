/**
 * @module
 * Moving between blocks from the keyboard (#190): Tab and Shift+Tab on the board step through
 * blocks in reading order, Ctrl with an arrow (Cmd on macOS) to the nearest block, Ctrl+Shift+Down
 * into a frame and Ctrl+Shift+Up or Shift+Enter out; the view follows each step. In an edit, with
 * AltGr, or with Ctrl+Tab the keys are not the steps'.
 */
import { assertEquals } from "@std/assert";
import { keyBoard } from "./keyboardHelpers.ts";

/**
 * The lines a board's log holds for selecting and showing.
 */
const steps = (log: readonly string[]) =>
  log.filter((line) =>
    line.startsWith("select ") || line.startsWith("show ") || line.startsWith("say ")
  );

Deno.test("steps: Tab and Shift+Tab go through the blocks, and the view follows", () => {
  const board = keyBoard({ selection: [] });
  assertEquals(board.press("Tab"), "handled");
  assertEquals(board.state.selection, ["n1"]);
  board.press("Tab");
  assertEquals(board.state.selection, ["n2"]);
  board.press("Tab", { shiftKey: true });
  board.press("Tab", { shiftKey: true });
  assertEquals(board.state.selection, ["n3"], "wraps at the start");
  assertEquals(steps(board.log), [
    "select 1",
    "show n1",
    "select 1",
    "show n2",
    "select 1",
    "show n1",
    "select 1",
    "show n3",
  ]);
});

Deno.test("steps: Ctrl with an arrow goes to the nearest block, Cmd on macOS", () => {
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("ArrowRight", { ctrlKey: true }), "handled");
  assertEquals(board.state.selection, ["n2"]);
  const mac = keyBoard({ selection: ["n3"] }, "macos");
  mac.press("ArrowLeft", { metaKey: true });
  assertEquals(mac.state.selection, ["n2"]);
  // Nothing that way: the selection stays and the board says so.
  const edge = keyBoard({ selection: ["n1"] });
  edge.press("ArrowUp", { ctrlKey: true });
  assertEquals(edge.state.selection, ["n1"]);
  assertEquals(steps(edge.log), ["say There is nothing above"]);
});

Deno.test("steps: Ctrl+Shift+Down into a frame, Ctrl+Shift+Up and Shift+Enter out", () => {
  // The recording board has no frames: into a note says why, out of the top does nothing.
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("ArrowDown", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(steps(board.log), ["say Select one frame or group to move into it"]);
  const top = keyBoard({ selection: ["n1"] });
  assertEquals(top.press("ArrowUp", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(top.press("Enter", { shiftKey: true }), "handled");
  assertEquals(steps(top.log), []);
  assertEquals(top.state.selection, ["n1"]);
});

Deno.test("steps: Ctrl+Shift+Right and Left walk a block's lines, saying so when it has none (#1830)", () => {
  // The recording board has no lines: the walk says why and the selection stays.
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("ArrowRight", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(board.press("ArrowLeft", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(board.state.selection, ["n1"]);
  assertEquals(steps(board.log), [
    "say This block has no lines to walk",
    "say This block has no lines to walk",
  ]);
  // Nothing selected is no scope for it; in an edit and with AltGr the keys are not the walk's.
  const none = keyBoard({ selection: [] });
  none.press("ArrowRight", { ctrlKey: true, shiftKey: true });
  assertEquals(steps(none.log), []);
  const editing = keyBoard({ selection: ["n1"], editing: true });
  editing.press("ArrowRight", { ctrlKey: true, shiftKey: true });
  assertEquals(steps(editing.log), []);
  const german = keyBoard({ selection: ["n1"] });
  assertEquals(
    german.press("ArrowRight", { ctrlKey: true, shiftKey: true, altKey: true }),
    "ignored",
  );
});

Deno.test("steps: walking onto a line selects it and says where it runs (#1830)", () => {
  const board = keyBoard({
    selection: ["n1"],
    lineEnds: { c1: ["n1", "n2"], c2: ["n1", "n3"] },
  });
  assertEquals(board.press("ArrowRight", { ctrlKey: true, shiftKey: true }), "handled");
  // The notes sit in a row, so both lines leave n1 to the right and the lower id comes first.
  assertEquals(board.state.connectors, ["c1"]);
  assertEquals(board.state.selection, []);
  assertEquals(steps(board.log).filter((line) => line.startsWith("say ")), ["say Line c1"]);
  // Tab from the line goes on to the next line of the same block, and says it too.
  board.press("Tab");
  assertEquals(board.state.connectors, ["c2"]);
  assertEquals(steps(board.log).filter((line) => line.startsWith("say ")), [
    "say Line c1",
    "say Line c2",
  ]);
  // Ctrl and an arrow goes to the block at the end, and says nothing of a line.
  board.press("ArrowRight", { ctrlKey: true });
  assertEquals(board.state.selection, ["n3"]);
});

Deno.test("hostile: an edit, AltGr, Ctrl+Tab and Alt+Tab are never the steps'", () => {
  const editing = keyBoard({ selection: ["n1"], editing: true });
  editing.press("Tab");
  editing.press("ArrowRight", { ctrlKey: true });
  assertEquals(steps(editing.log), []);
  // AltGr reads as Ctrl and Alt on Windows.
  const german = keyBoard({ selection: ["n1"] });
  assertEquals(german.press("ArrowRight", { ctrlKey: true, altKey: true }), "ignored");
  assertEquals(german.state.selection, ["n1"]);
  for (const modifiers of [{ altKey: true }, { metaKey: true }]) {
    const board = keyBoard({ selection: ["n1"] });
    board.press("Tab", modifiers);
    assertEquals(board.state.selection, ["n1"], JSON.stringify(modifiers));
  }
  // Ctrl+Tab is still the previous board, never a step.
  const boards = keyBoard({ selection: ["n1"] });
  boards.press("Tab", { ctrlKey: true });
  assertEquals(boards.state.selection, ["n1"]);
});
