/**
 * @module
 * What an undo or redo does about items someone removed since (#196, #839), each function on its
 * own: the connector an edit is of, the connectors edits name, the first connector they need
 * that is gone, the gone ends of a connector drawn again, and the split of an entry's edits into
 * what still applies and the blocks a left-out connector would have joined.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  connectorsNamed,
  goneEnds,
  leaveOutAbsent,
  missingConnector,
  namedConnector,
} from "../src/absentItems.ts";

/**
 * A board with stickies a and b joined by connector c.
 */
function sampleBoard(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
  board.addBlock({ id: "b", kind: "sticky", x: 50, y: 0, w: 10, h: 10 });
  board.addConnector("c", "a", "b");
  board.commit();
  return board;
}

/**
 * The edit that puts sticky `id` back.
 */
function add(id: string): BoardOperation {
  return { action: "add", block: { id, kind: "sticky", x: 0, y: 0, w: 10, h: 10 } };
}

/**
 * The edit that draws connector `id` from `from` to `to`.
 */
function connect(
  id: string,
  from: string | { x: number; y: number },
  to: string | { x: number; y: number },
): Extract<BoardOperation, { action: "connect" }> {
  return { action: "connect", id, from, to };
}

Deno.test("absent items: the connector an edit is of", () => {
  assertEquals(namedConnector(connect("c", "a", "b")), "c");
  assertEquals(namedConnector({ action: "disconnect", id: "c" }), "c");
  assertEquals(namedConnector({ action: "reverse", id: "c" }), "c");
  assertEquals(namedConnector({ action: "line", id: "c", style: { color: "red" } }), "c");
  assertEquals(namedConnector({ action: "z", item: "connector", id: "c", z: "a0" }), "c");
  assertEquals(namedConnector({ action: "z", item: "block", id: "a", z: "a0" }), undefined);
  assertEquals(namedConnector({ action: "move", id: "a", x: 1, y: 1 }), undefined);
  assertEquals(namedConnector(add("a")), undefined);
});

Deno.test("absent items: connectors named once each, in order, and none for no edits", () => {
  assertEquals(
    connectorsNamed([
      connect("c", "a", "b"),
      { action: "move", id: "a", x: 1, y: 1 },
      { action: "disconnect", id: "d" },
      { action: "reverse", id: "c" },
    ]),
    ["c", "d"],
  );
  assertEquals(connectorsNamed([]), []);
});

Deno.test("absent items: the first connector edits need that is gone", () => {
  const board = sampleBoard();
  assertEquals(missingConnector(board, [{ action: "reverse", id: "c" }]), undefined);
  assertEquals(missingConnector(board, [{ action: "disconnect", id: "gone" }]), "gone");
  assertEquals(
    missingConnector(board, [connect("d", "a", "b"), { action: "reverse", id: "d" }]),
    undefined,
    "a connector the edits draw first is there for the edits after",
  );
  assertEquals(missingConnector(board, [{ action: "move", id: "gone", x: 0, y: 0 }]), undefined);
  assertEquals(missingConnector(board, []), undefined);
});

Deno.test("absent items: the gone ends of a connector drawn again", () => {
  const board = sampleBoard();
  assertEquals(goneEnds(board, connect("d", "a", "b"), new Set()), []);
  assertEquals(goneEnds(board, connect("d", "a", "gone"), new Set()), ["gone"]);
  assertEquals(goneEnds(board, connect("d", "a", "gone"), new Set(["gone"])), [], "put back");
  assertEquals(goneEnds(board, connect("d", { x: 0, y: 0 }, "gone"), new Set()), ["gone"]);
  assertEquals(goneEnds(board, connect("d", "gone", "gone"), new Set()), ["gone"], "once");
  assertEquals(goneEnds(board, connect("d", { x: 0, y: 0 }, { x: 1, y: 1 }), new Set()), []);
});

Deno.test("absent items: a removal undone keeps the block and leaves out its connector to a gone end", () => {
  const board = sampleBoard();
  board.removeBlock("b");
  board.commit();
  const split = leaveOutAbsent(board, [
    add("y"),
    connect("e", "y", "b"),
    { action: "line", id: "e", style: { color: "red" } },
    { action: "z", item: "connector", id: "e", z: "a5" },
  ]);
  assertEquals(split.kept, [add("y")], "later edits of the connector left out go with it");
  assertEquals(split.ends, ["b"]);
});

Deno.test("absent items: removals of items already gone are done; the rest stays in order", () => {
  const board = sampleBoard();
  const move: BoardOperation = { action: "move", id: "a", x: 5, y: 5 };
  const split = leaveOutAbsent(board, [
    { action: "remove", id: "gone" },
    { action: "disconnect", id: "gone" },
    move,
    { action: "disconnect", id: "c" },
    { action: "remove", id: "b" },
  ]);
  assertEquals(split.kept, [move, { action: "disconnect", id: "c" }, {
    action: "remove",
    id: "b",
  }]);
  assertEquals(split.ends, [], "a removal already done gives way to nobody");
});

Deno.test("absent items: what the edits add or draw themselves is not gone", () => {
  const board = Board.create();
  const operations: BoardOperation[] = [
    add("p"),
    add("q"),
    connect("e", "p", "q"),
    { action: "disconnect", id: "e" },
    { action: "remove", id: "q" },
  ];
  assertEquals(leaveOutAbsent(board, operations), { kept: operations, ends: [] });
  assertEquals(leaveOutAbsent(board, []), { kept: [], ends: [] });
});

Deno.test("absent items: an entry of only gone items leaves nothing, naming each gone end once", () => {
  const board = Board.create();
  const split = leaveOutAbsent(board, [
    connect("e", "p", "q"),
    connect("f", "q", "p"),
    { action: "remove", id: "p" },
  ]);
  assertEquals(split, { kept: [], ends: ["p", "q"] });
});

Deno.test("absent items: hostile: prototype names are ids like any other", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each));
    const board = Board.create();
    for (const word of words) {
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 1, h: 1 });
    }
    board.commit();
    // Each word is a block on the board, and a connector nowhere: drawn again to a gone end.
    const edits = words.map((word) => connect(word, word, `${word}-gone`));
    const split = leaveOutAbsent(board, edits);
    assertEquals(split.kept, []);
    assertEquals(split.ends, words.map((word) => `${word}-gone`));
    assertEquals(connectorsNamed(edits), words);
    assertEquals(missingConnector(board, words.map((id) => ({ action: "reverse", id }))), words[0]);
  });
});

Deno.test("absent items: the largest entry is split in one pass", () => {
  const board = Board.create();
  const edits = Array.from({ length: 20_000 }, (_, at) => connect(`e${at}`, "p", "q"));
  const started = performance.now();
  const split = leaveOutAbsent(board, edits);
  assertEquals([split.kept.length, split.ends], [0, ["p", "q"]]);
  // A generous bound: one pass over 20,000 edits takes a few milliseconds.
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
});
