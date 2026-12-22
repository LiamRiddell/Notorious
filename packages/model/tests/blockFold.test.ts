/**
 * @module
 * A block's fold in the model (#550, ADR-0139): any kind folds, stored as `folded` and as no key
 * when it is unfolded; an add may fold a block; a value that is not true or false is refused, and
 * a stored one that is not true reads as unfolded; copies, JSON Canvas and the history archive
 * keep it; a board from schema 22 opens unchanged; the lock rule counts folding as a change to the
 * block. Hostile: prototype words as ids, numbers and strings as a fold, a board of 10,000 folds.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  fragmentOf,
  importJsonCanvas,
  lockedTarget,
  readArchivedBlock,
  readFragment,
} from "../module.ts";
import { plainFragmentSource } from "../fragment.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with a folded note n leading to a sticky s, and an unfolded frame f.
 */
function foldedBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "n", kind: "note", x: 0, y: 0, w: 320, h: 120, folded: true });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 400, w: 600, h: 400, folded: false });
  board.addConnector("c", "n", "s");
  board.commit();
  return board;
}

/**
 * The stored map of block `id`.
 */
function storedOf(board: Board, id: string): LoroMap {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap);
  return stored;
}

Deno.test("fold: any kind folds, stored as true and as no key when unfolded", () => {
  const board = foldedBoard();
  assertEquals(board.block("n")?.folded, true);
  assertEquals(Object.hasOwn(board.block("f") ?? {}, "folded"), false);
  assertEquals(storedOf(board, "f").get("folded"), undefined);
  board.setFolded("f", true);
  board.setFolded("s", true);
  assertEquals([board.block("f")?.folded, board.block("s")?.folded], [true, true]);
  assertEquals(board.fieldOf("f", "folded"), true);
  board.setFolded("f", false);
  assertEquals(storedOf(board, "f").get("folded"), undefined);
  assertEquals(board.fieldOf("f", "folded"), null);
  // Folding twice, or unfolding what is unfolded, leaves it so.
  board.setFolded("n", true);
  board.setFolded("f", false);
  assertEquals([board.block("n")?.folded, board.block("f")?.folded], [true, undefined]);
});

Deno.test("fold: hostile: a fold that is not true or false is refused, and stored reads as none", () => {
  const board = foldedBoard();
  for (const value of [1, 0, "true", null, {}, [], Number.NaN]) {
    assertThrows(() => Reflect.apply(board.setFolded, board, ["f", value]), BoardError);
    const input = { id: "x", kind: "note", x: 0, y: 0, w: 10, h: 10, folded: value };
    assertThrows(() => Reflect.apply(board.addBlock, board, [input]), BoardError);
  }
  assertEquals(board.block("x"), undefined);
  assertThrows(() => board.setFolded("gone", true), BoardError);
  // What a hostile or older document stored that is not true reads as unfolded.
  for (const value of [1, "true", "yes"]) {
    storedOf(board, "n").set("folded", value);
    assertEquals(board.block("n")?.folded, undefined, String(value));
  }
  storedOf(board, "n").set("folded", true);
  assertEquals(board.block("n")?.folded, true);
});

Deno.test("fold: hostile: blocks named like inherited properties fold as ordinary blocks", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
      board.setFolded(word, true);
      assertEquals(board.block(word)?.folded, true, word);
      assertThrows(() => Board.create().setFolded(word, true), BoardError, undefined, word);
    }
  });
});

Deno.test("fold: copies, JSON Canvas and the history archive keep the fold", () => {
  const board = foldedBoard();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["n", "f"], null);
  assert(made.ok);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  assertEquals(read.fragment.blocks.find((block) => block.id === "n")?.folded, true);
  assertEquals(read.fragment.blocks.find((block) => block.id === "f")?.folded, undefined);
  // A fragment holding a fold that is not true is refused.
  const blocks = made.fragment.blocks.map((block) => ({ ...block, folded: false }));
  assert(!readFragment({ ...made.fragment, blocks }).ok);
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [...board.connectors().values()],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const nodes: { id: string; notoriousFolded?: boolean }[] = file.nodes;
  assertEquals(nodes.find((node) => node.id === "n")?.notoriousFolded, true);
  assertEquals(
    Object.hasOwn(nodes.find((node) => node.id === "f") ?? {}, "notoriousFolded"),
    false,
  );
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  assertEquals(imported.blocks.find((block) => block.kind === "note")?.folded, true);
  assertEquals(imported.blocks.find((block) => block.kind === "frame")?.folded, undefined);
  // A fold another app wrote as anything but true is left out on import.
  const odd = importJsonCanvas(
    JSON.stringify(file).replaceAll('"notoriousFolded":true', '"notoriousFolded":"yes"'),
  );
  assert(odd.ok);
  assertEquals(odd.blocks.some((block) => block.folded === true), false);
  const archived = readArchivedBlock("n", {
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 120,
    title: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    folded: true,
  });
  assertEquals(archived?.folded, true);
});

Deno.test("fold: the lock rule counts folding as a change to the block", () => {
  assertEquals(lockedTarget({ action: "fold", id: "n", folded: true }), "n");
  assertEquals(lockedTarget({ action: "fold", id: "n", folded: false }), "n");
});

Deno.test("fold: hostile: a board of 10,000 folded blocks reads back folded", () => {
  const board = Board.create();
  for (let at = 0; at < 10_000; at++) {
    board.addBlock({ id: `b${at}`, kind: "sticky", x: at, y: 0, w: 200, h: 200, folded: true });
  }
  board.commit();
  const folded = [...board.blocks().values()].filter((block) => block.folded === true);
  assertEquals(folded.length, 10_000);
});
