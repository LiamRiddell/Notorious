/**
 * @module
 * Duplicating from the page (#192): Ctrl+D and Alt with an arrow reach the duplicate on US, UK
 * and German keyboards, never with AltGr and never while typing, and Ctrl+D never reaches the
 * webview; the duplicator copies the selection one duplicate at a time, repeats the offset the
 * copies were moved by, drops a held key's repeats within 150 ms, forgets the offset on any other
 * edit, and says the copies are unlocked when every block copied was someone else's.
 */
import { messageText } from "../src/boardMessage.ts";
import { assertEquals } from "@std/assert";
import { present } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  COPIES_UNLOCKED,
  DUPLICATE_COMMAND,
  DUPLICATE_REPEAT_MS,
  Duplicator,
} from "../src/duplicates.ts";
import type { CommandCall } from "../src/edits.ts";
import { keyBoard } from "./keyboardHelpers.ts";

Deno.test("duplicate keys: Ctrl+D and Alt with each arrow, on US, UK and German layouts", () => {
  const board = keyBoard({ selection: ["s1"] });
  // The D key is KeyD on all three; QWERTZ moves Y and Z, not D.
  for (const code of ["KeyD", "KeyD", "KeyD"]) board.press("d", { code, ctrlKey: true });
  board.press("ArrowRight", { altKey: true, code: "ArrowRight" });
  board.press("ArrowLeft", { altKey: true, code: "ArrowLeft" });
  board.press("ArrowDown", { altKey: true, code: "ArrowDown" });
  board.press("ArrowUp", { altKey: true, code: "ArrowUp" });
  assertEquals(board.log, [
    "duplicate free",
    "duplicate free",
    "duplicate free",
    "duplicate right",
    "duplicate left",
    "duplicate down",
    "duplicate up",
  ]);
});

Deno.test("duplicate keys: a held key says it repeats, and AltGr is not Alt", () => {
  const board = keyBoard({ selection: ["s1"] });
  board.press("ArrowRight", { altKey: true, repeat: true });
  // AltGr arrives as Ctrl and Alt on Windows: an arrow with it is no duplicate.
  assertEquals(board.press("ArrowRight", { altKey: true, ctrlKey: true }), "ignored");
  const altGraph = (key: string) => key === "AltGraph";
  assertEquals(
    board.press("ArrowRight", { altKey: true, getModifierState: altGraph }),
    "ignored",
  );
  assertEquals(board.log, ["duplicate right repeat"]);
});

Deno.test("duplicate keys: Ctrl+D is kept from the webview with nothing selected, not in an editor", () => {
  const empty = keyBoard({ selection: [] });
  assertEquals(empty.press("d", { code: "KeyD", ctrlKey: true }), "handled");
  assertEquals(empty.log, ["duplicate free"]);
  // Alt with Left or Right is the webview's Back and Forward: the board keeps it everywhere.
  const editing = keyBoard({ selection: ["s1"], editing: true });
  assertEquals(editing.press("d", { code: "KeyD", ctrlKey: true }), "ignored");
  assertEquals(editing.press("ArrowLeft", { altKey: true }), "handled");
  assertEquals(editing.press("ArrowDown", { altKey: true }), "ignored");
});

/**
 * A sticky at a place, for the duplicator's board.
 */
function sticky(id: string, x: number, y: number): SceneBlock {
  return {
    id,
    kind: "sticky",
    x,
    y,
    w: 220,
    h: 200,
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

/**
 * A duplicator over a small board that places copies as the core would for an offset or a
 * direction (right of the original when neither), and records what it was asked.
 */
function duplicatorBoard() {
  const blocks = new Map<string, SceneBlock>([["s1", sticky("s1", 0, 0)]]);
  const selection: readonly string[] = ["s1"];
  const state = {
    selection,
    editing: false,
    time: 0,
    locked: new Set<string>(),
    next: 0,
  };
  const sent: Record<string, unknown>[] = [];
  const said: string[] = [];
  // The fake core: one copy per block named, at the offset asked for or to the right.
  const run = (calls: readonly CommandCall[]): Promise<readonly string[] | null> => {
    const call = present(calls[0]);
    sent.push(call.input);
    if (call.command !== DUPLICATE_COMMAND) return Promise.resolve([]);
    const offset = call.input["offset"];
    const shift = typeof offset === "object" && offset !== null
      ? { x: Number(Reflect.get(offset, "x")), y: Number(Reflect.get(offset, "y")) }
      : { x: 260, y: 0 };
    const ids = Array.isArray(call.input["blocks"]) ? call.input["blocks"] : [];
    const created = ids.map((id) => {
      const source = present(blocks.get(String(id)));
      const copy = sticky(`c${++state.next}`, source.x + shift.x, source.y + shift.y);
      blocks.set(copy.id, copy);
      return copy.id;
    });
    return Promise.resolve(created);
  };
  const duplicator = new Duplicator({
    selection: () => state.selection,
    block: (id) => blocks.get(id),
    editing: () => state.editing,
    lockedBy: (id) => state.locked.has(id) ? "Agent" : undefined,
    run,
    selectAndShow: (ids) => {
      state.selection = ids;
    },
    say: (message) => void said.push(messageText(message)),
    now: () => state.time,
  });
  return { blocks, state, sent, said, duplicator };
}

Deno.test("duplicator: copies the selection and selects the copies", async () => {
  const { state, sent, duplicator } = duplicatorBoard();
  await duplicator.duplicate();
  assertEquals(sent, [{ blocks: ["s1"] }]);
  assertEquals(state.selection, ["c1"]);
  await duplicator.duplicate({ direction: "down" });
  assertEquals(sent[1], { blocks: ["c1"], direction: "down" });
});

Deno.test("duplicator: after moving the copies, Ctrl+D repeats the offset", async () => {
  const { blocks, state, sent, duplicator } = duplicatorBoard();
  await duplicator.duplicate();
  // The person drags the copy 100 units down: a move of the copies keeps the memory.
  const copy = present(blocks.get("c1"));
  blocks.set("c1", { ...copy, y: copy.y + 100 });
  duplicator.edited([{ command: "board.block.move", input: { id: "c1", x: copy.x, y: 100 } }]);
  await duplicator.duplicate();
  assertEquals(sent[1], { blocks: ["c1"], offset: { x: 260, y: 100 } });
  const third = present(blocks.get(present(state.selection[0])));
  assertEquals([third.x, third.y], [520, 200], "100 below the second, as far right again");
  // Not moved since, the offset is still known, so the next one goes as far again.
  await duplicator.duplicate();
  assertEquals(sent[2], { blocks: ["c2"] });
});

Deno.test("duplicator: any other edit, or an undo, forgets the offset", async () => {
  const { blocks, sent, duplicator } = duplicatorBoard();
  await duplicator.duplicate();
  const copy = present(blocks.get("c1"));
  blocks.set("c1", { ...copy, y: 100 });
  duplicator.edited([{ command: "board.block.rename", input: { id: "c1", title: "x" } }]);
  await duplicator.duplicate();
  assertEquals(sent[1], { blocks: ["c1"] });
  blocks.set("c2", { ...present(blocks.get("c2")), y: 500 });
  duplicator.forget();
  await duplicator.duplicate();
  assertEquals(sent[2], { blocks: ["c2"] });
});

Deno.test("duplicator: a held key's repeats run at most every 150 ms, presses all run in turn", async () => {
  const { state, sent, duplicator } = duplicatorBoard();
  await Promise.all([
    duplicator.duplicate({ direction: "right" }, true),
    duplicator.duplicate({ direction: "right" }, true),
  ]);
  assertEquals(sent.length, 1, "the second repeat came too soon");
  state.time += DUPLICATE_REPEAT_MS;
  await duplicator.duplicate({ direction: "right" }, true);
  assertEquals(sent.length, 2);
  // Three quick presses each copy the copy the press before made.
  await Promise.all([
    duplicator.duplicate({ direction: "right" }),
    duplicator.duplicate({ direction: "right" }),
    duplicator.duplicate({ direction: "right" }),
  ]);
  assertEquals(sent.slice(2).map((input) => input["blocks"]), [["c2"], ["c3"], ["c4"]]);
});

Deno.test("duplicator: nothing selected or an edit open does nothing; someone else's blocks say so", async () => {
  const { state, sent, said, duplicator } = duplicatorBoard();
  state.selection = [];
  await duplicator.duplicate();
  state.selection = ["s1"];
  state.editing = true;
  await duplicator.duplicate();
  assertEquals(sent, []);
  state.editing = false;
  state.locked.add("s1");
  await duplicator.duplicate();
  assertEquals(said, [COPIES_UNLOCKED]);
  assertEquals(state.selection, ["c1"]);
});

Deno.test("duplicator: copies of a block locked in place say they are unlocked", async () => {
  const { state, said, duplicator, blocks } = duplicatorBoard();
  const original = present(blocks.get("s1"));
  blocks.set("s1", { ...original, locked: true, lockedBy: { kind: "person", name: "Ana" } });
  state.selection = ["s1"];
  await duplicator.duplicate();
  assertEquals(said, [COPIES_UNLOCKED]);
});

Deno.test("duplicator: an Alt drag's drop copies the blocks it names by its offset", async () => {
  const { sent, state, duplicator } = duplicatorBoard();
  state.selection = [];
  await duplicator.duplicate({ blocks: ["s1"], offset: { x: 12.4, y: -7.6 } });
  assertEquals(sent, [{ blocks: ["s1"], offset: { x: 12, y: -8 } }]);
  assertEquals(state.selection, ["c1"]);
});
