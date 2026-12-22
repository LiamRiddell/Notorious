/**
 * @module
 * The flip keys, the selection's flip and its menu rows (#163, ADR-0218): Shift+H flips the
 * selection horizontally and Shift+V vertically, except that with one block selected that types
 * (a sticky, a text block, a shape, a note) the letter types into it; nothing runs with nothing
 * selected, while an edit is open, during a gesture, or with "Single-key shortcuts" off; and Flip
 * horizontal and Flip vertical show after Arrange only for a selection holding a shape or an image
 * that may change. The command is the arranging plugin's, here as a stand-in with its keys; what it
 * sends and says is tested in `packages/plugin-arranging`.
 */
import { assert, assertEquals } from "@std/assert";
import { flipRows, selectionMenu } from "../src/blocks/selectionMenu.ts";
import type { SceneBlock } from "../src/blocks/shared/contract.ts";
import { keyBoard } from "./keyboardHelpers.ts";
// The arranging plugin's keyed commands, as stand-ins (ADR-0376).
import "./arrangingStandIns.ts";
// The shapes plugin's kind, as a stand-in (ADR-0385).
import "./shapeStandIn.ts";

Deno.test("flip keys: Shift+H and Shift+V flip the selection, by the letter on any layout", () => {
  const board = keyBoard({ selection: ["s1", "s2"] });
  assertEquals(board.press("H", { shiftKey: true, code: "KeyH" }), "handled");
  assertEquals(board.press("V", { shiftKey: true, code: "KeyV" }), "handled");
  assertEquals(board.log, ["flip horizontal", "flip vertical"]);
  // H and V alone are other keys (the hand and select tools), never a flip.
  const plain = keyBoard({ selection: ["s1", "s2"] });
  plain.press("h", { code: "KeyH" });
  plain.press("v", { code: "KeyV" });
  assert(!plain.log.some((entry) => entry.startsWith("flip")), plain.log.join());
});

Deno.test("flip keys: one block that types takes the capital letter instead", () => {
  // The recording port says a printable key opens an edit of the one selected block.
  const one = keyBoard({ selection: ["sticky"], typing: true });
  one.press("H", { shiftKey: true, code: "KeyH" });
  one.press("V", { shiftKey: true, code: "KeyV" });
  assertEquals(one.log, ["type H", "type V"]);
});

Deno.test("flip keys: nothing with nothing selected, while editing, mid-gesture or single keys off", () => {
  const empty = keyBoard({ selection: [] });
  empty.press("H", { shiftKey: true, code: "KeyH" });
  const editing = keyBoard({ selection: ["s1"], editing: true });
  assertEquals(editing.press("H", { shiftKey: true, code: "KeyH" }), "ignored");
  const dragging = keyBoard({ selection: ["s1", "s2"], busy: true });
  dragging.press("V", { shiftKey: true, code: "KeyV" });
  const off = keyBoard({ selection: ["s1", "s2"] });
  off.singleKeys = false;
  assertEquals(off.press("H", { shiftKey: true, code: "KeyH" }), "ignored");
  const flips = [...empty.log, ...editing.log, ...dragging.log, ...off.log].filter((entry) =>
    entry.startsWith("flip")
  );
  assertEquals(flips, []);
});

/**
 * A scene block of `kind`, unlocked unless said.
 */
function sceneBlock(id: string, kind: SceneBlock["kind"], locked = false): SceneBlock {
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
    style: {},
    z: "",
    locked,
    lockedBy: null,
  };
}

/**
 * The ids of every row of a menu, submenus left closed.
 */
function rowIds(menu: ReturnType<typeof selectionMenu>): string[] {
  return menu.sections.flatMap((rows) => rows.map((row) => row.id));
}

Deno.test("flip rows: Flip horizontal and vertical are a shape's first rows, its kind rows", () => {
  // An image flips too, as the images plugin's definition says (ADR-0388), and the shape is a
  // stand-in for the shapes plugin's (ADR-0385). Its interaction row puts them first (N1).
  const options = { lockedBy: () => undefined, covers: true };
  for (const kind of ["shape"] as const) {
    const ids = rowIds(selectionMenu([], [sceneBlock("a", kind)], options));
    assertEquals(ids.slice(0, 2), ["flip-horizontal", "flip-vertical"], kind);
  }
  const rows = flipRows([sceneBlock("a", "shape")]);
  assertEquals(rows.map((row) => [row.label, row.kbd]), [
    ["Flip horizontal", "Shift H"],
    ["Flip vertical", "Shift V"],
  ]);
  assertEquals(rows.map((row) => row.does), [
    { command: "app.selection.flip", input: { axis: "horizontal" } },
    { command: "app.selection.flip", input: { axis: "vertical" } },
  ]);
  // Kind rows show only where every selected kind declares them (N1): a sticky with a shape
  // shows none, and Shift+H and Shift+V still flip the shape; stickies, notes, text and frames
  // alone never do.
  const mixed = [sceneBlock("s", "sticky"), sceneBlock("a", "shape")];
  assert(!rowIds(selectionMenu([], mixed, options)).includes("flip-vertical"));
  for (const kind of ["sticky", "note", "textBlock", "frame", "boardLink"] as const) {
    const ids = rowIds(selectionMenu([], [sceneBlock("x", kind)], options));
    assert(!ids.includes("flip-horizontal"), kind);
  }
  // A locked shape is left out, so a selection whose only shape is locked offers no flip.
  const locked = [sceneBlock("s", "sticky"), sceneBlock("a", "shape", true)];
  assert(!rowIds(selectionMenu([], locked, options)).includes("flip-horizontal"));
  assertEquals(flipRows([]), []);
});
