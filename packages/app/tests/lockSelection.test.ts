/**
 * @module
 * Locking the selection in place from the page (#136, ADR-0078): Ctrl+Shift+L (Cmd+Shift+L on the
 * Mac) runs `app.selection.lock` by the L key on any layout, never while editing, during a gesture,
 * with nothing selected or with AltGr; the toggle unlocks a selection locked whole and otherwise
 * locks the rest; the actions that change blocks keep to the unlocked ones and say so; and a
 * refusal for a lock is said in the person's words.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import {
  changeableSelection,
  lockedHint,
  lockedRefusalText,
  lockedSkipped,
  lockToggleCall,
  toggleSelectionLock,
  unlockedOf,
} from "../src/lockSelection.ts";
import type { CommandCall } from "../src/edits.ts";
import { keyBoard } from "./keyboardHelpers.ts";

/**
 * A block, unlocked unless `locked`.
 */
function block(id: string, locked = false): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: NO_STYLE,
    z: "V",
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
  };
}

Deno.test("lock keys: Ctrl+Shift+L locks or unlocks the selection, by the L key on any layout", () => {
  const board = keyBoard({ selection: ["s1"] });
  assertEquals(board.press("L", { ctrlKey: true, shiftKey: true, code: "KeyL" }), "handled");
  // A Russian layout types Д on the L key; Dvorak types L on the key US calls P.
  assertEquals(board.press("Д", { ctrlKey: true, shiftKey: true, code: "KeyL" }), "handled");
  assertEquals(board.press("L", { ctrlKey: true, shiftKey: true, code: "KeyP" }), "handled");
  // A synthetic press with no physical key still matches the letter typed.
  assertEquals(board.press("l", { ctrlKey: true, shiftKey: true }), "handled");
  assertEquals(board.log, ["lock", "lock", "lock", "lock"]);
  const mac = keyBoard({ selection: ["s1"] }, "macos");
  mac.press("L", { metaKey: true, shiftKey: true, code: "KeyL" });
  assertEquals(mac.press("L", { ctrlKey: true, shiftKey: true, code: "KeyL" }), "ignored");
  assertEquals(mac.log, ["lock"]);
});

Deno.test("lock keys: nothing with nothing selected, while editing, mid-gesture, or with AltGr", () => {
  const empty = keyBoard({ selection: [] });
  const editing = keyBoard({ selection: ["s1"], editing: true });
  const dragging = keyBoard({ selection: ["s1"], busy: true });
  for (const board of [empty, editing, dragging]) {
    board.press("L", { ctrlKey: true, shiftKey: true, code: "KeyL" });
  }
  const board = keyBoard({ selection: ["s1"] });
  // AltGr arrives as Ctrl and Alt; Ctrl+L alone and Shift+L alone are other keys.
  board.press("L", { ctrlKey: true, altKey: true, shiftKey: true, code: "KeyL" });
  board.press("l", { ctrlKey: true, code: "KeyL" });
  assertEquals([...empty.log, ...editing.log, ...dragging.log, ...board.log], []);
});

Deno.test("lock toggle: a selection locked whole unlocks; any other locks what is not locked", () => {
  assertEquals(lockToggleCall([]), null);
  assertEquals(lockToggleCall([block("a"), block("b")]), {
    command: "board.block.lock",
    input: { ids: ["a", "b"] },
  });
  assertEquals(lockToggleCall([block("a"), block("b", true)]), {
    command: "board.block.lock",
    input: { ids: ["a"] },
  });
  assertEquals(lockToggleCall([block("a", true), block("b", true)]), {
    command: "board.block.unlock",
    input: { ids: ["a", "b"] },
  });
});

Deno.test("lock toggle: the selection's blocks go to one run; ids with no block are left out", async () => {
  const runs: (readonly CommandCall[])[] = [];
  const blocks = new Map([["a", block("a", true)], ["b", block("b", true)]]);
  const ports = (selection: readonly string[]) => ({
    selection: () => selection,
    block: (id: string) => blocks.get(id),
    run: (calls: readonly CommandCall[]) => {
      runs.push(calls);
      return Promise.resolve(true);
    },
  });
  await toggleSelectionLock(ports(["a", "b", "gone"]));
  assertEquals(runs, [[{ command: "board.block.unlock", input: { ids: ["a", "b"] } }]]);
  await toggleSelectionLock(ports([]));
  await expectPrototypeUntouched(() => toggleSelectionLock(ports([...PROTOTYPE_WORDS])));
  assertEquals(runs.length, 1, "nothing to lock runs nothing");
});

Deno.test("changing the selection: the unlocked blocks, saying so when locked ones stay", () => {
  const blocks = new Map([["a", block("a")], ["b", block("b", true)], ["c", block("c", true)]]);
  const read = (id: string) => blocks.get(id);
  const said: string[] = [];
  const say = (message: BoardMessage) => void said.push(messageText(message));
  assertEquals(changeableSelection(["a"], read, say), ["a"]);
  assertEquals(changeableSelection(["a", "b"], read, say), ["a"]);
  assertEquals(changeableSelection(["b", "c"], read, say), []);
  assertEquals(changeableSelection(["b"], read, say, "macos"), []);
  assertEquals(said, [
    lockedSkipped(),
    "Locked. Press Ctrl+Shift+L to unlock",
    "Locked. Press Cmd+Shift+L to unlock",
  ]);
  // An id the page does not have is the board's to refuse, so it counts as not locked.
  assertEquals(unlockedOf(["gone", "b"], read), { free: ["gone"], locked: 1 });
});

Deno.test("lock words: the hint and a refusal name the key, never an id or an edit number", () => {
  assertEquals(lockedHint(), "Locked. Press Ctrl+Shift+L to unlock");
  assertEquals(lockedHint("macos"), "Locked. Press Cmd+Shift+L to unlock");
  assertEquals(
    lockedRefusalText("Locked by Ana. Unlock block s1 to change it (edit 2)"),
    "Locked by Ana. Press Ctrl+Shift+L to unlock",
  );
  assertEquals(
    lockedRefusalText("Locked. Unlock block s1 to change it (edit 1)", "macos"),
    "Locked. Press Cmd+Shift+L to unlock",
  );
  // A message that does not start as the board's does is not repeated.
  for (const message of ["", "<script>alert(1)</script>", "x".repeat(10_000)]) {
    assertEquals(lockedRefusalText(message), "Locked. Press Ctrl+Shift+L to unlock");
  }
});
