/**
 * @module
 * The context toolbar from the keyboard (#64): Ctrl+Enter, and Cmd+Enter on macOS, goes to the
 * toolbar with a selection and no edit open; nothing selected, an edit open or AltGr with Enter
 * runs nothing; and the bar is named for what is selected.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { selectionName, toolbarName } from "../src/composedToolbar.ts";
import { keyBoard } from "./keyboardHelpers.ts";

/**
 * A block of `kind`.
 */
function block(kind: string, id = "b1"): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("toolbar focus: Ctrl+Enter, or Cmd+Enter on macOS, goes to the toolbar", () => {
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("Enter", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["toolbar"]);
  const mac = keyBoard({ selection: ["n1"] }, "macos");
  assertEquals(mac.press("Enter", { metaKey: true }), "handled");
  assertEquals(mac.log, ["toolbar"]);
  // Only connectors selected: their toolbar is the one gone to.
  const lines = keyBoard({ selection: [], connectors: ["c1"] });
  lines.press("Enter", { ctrlKey: true });
  assertEquals(lines.log, ["toolbar"]);
});

Deno.test("hostile: nothing selected, an edit open, or AltGr with Enter goes nowhere", () => {
  const empty = keyBoard({ selection: [], connectors: [] });
  assertEquals(empty.press("Enter", { ctrlKey: true }), "ignored");
  assertEquals(empty.log, []);
  // In an edit Ctrl+Enter is the editor's, which finishes the edit.
  const editing = keyBoard({ selection: ["n1"], editing: true });
  editing.press("Enter", { ctrlKey: true });
  assertEquals(editing.log.includes("toolbar"), false);
  // AltGr reads as Ctrl and Alt on Windows, and never runs a board key.
  const german = keyBoard({ selection: ["n1"] });
  assertEquals(german.press("Enter", { ctrlKey: true, altKey: true }), "ignored");
  assertEquals(german.log, []);
  // Enter alone still edits.
  const plain = keyBoard({ selection: ["n1"] });
  plain.press("Enter");
  assertEquals(plain.log, ["edit n1"]);
});

Deno.test("toolbar name: one block's noun, one line, or how many items", () => {
  assertEquals(toolbarName([]), selectionName());
  assertEquals(
    toolbarName([{ kind: "sticky", sections: [], blocks: [block("sticky")] }]),
    "Sticky options",
  );
  assertEquals(
    toolbarName([{ kind: "textBlock", sections: [], blocks: [block("textBlock")] }]),
    "Text block options",
  );
  const line: SceneConnector = { id: "c1", from: "a", to: "b", label: "" };
  assertEquals(
    toolbarName([{ kind: "connector", sections: [], blocks: [], connectors: [line] }]),
    "Line options",
  );
  assertEquals(
    toolbarName([
      { kind: "note", sections: [], blocks: [block("note"), block("note", "b2")] },
      { kind: "sticky", sections: [], blocks: [block("sticky", "b3")] },
    ]),
    "3 items options",
  );
  assertEquals(
    toolbarName([{
      kind: "note",
      sections: [],
      blocks: Array.from({ length: 1200 }, () => block("note")),
    }]),
    "1,200 items options",
  );
  // A kind this build does not know, or a prototype word, is an item.
  for (const kind of [...PROTOTYPE_WORDS, "hologram"]) {
    assertEquals(
      toolbarName([{ kind, sections: [], blocks: [block(kind)] }]),
      "Item options",
      kind,
    );
  }
});
