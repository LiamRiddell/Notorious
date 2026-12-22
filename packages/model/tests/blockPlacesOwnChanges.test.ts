/**
 * @module
 * Tests of the spatial index following the board's own changes without reading the board again
 * (#192, ADR-0127): a block the board adds is indexed as written, a change the board commits
 * moves the index's last look past it when the index had seen everything before, and a change
 * from another replica, a revert or a commit the index had not caught up with is still read
 * from the document. The connectors that go with a set of blocks are named by the index.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "../module.ts";
import { CARD_BAND } from "../src/blocks/stackOrder.ts";

/**
 * A board with a frame and a note beside it, its index made by a first question.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "frame", kind: "frame", x: 0, y: 0, w: 1000, h: 600 });
  made.addBlock({ id: "note", kind: "note", x: 1200, y: 0, w: 320, h: 180 });
  made.commit();
  assertEquals(made.frameAt(10, 10), "frame");
  return made;
}

/**
 * A replica of `board`, opened from everything it holds.
 */
function replicaOf(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

Deno.test("block places own changes: blocks added are indexed as written, in their order", () => {
  const made = board();
  for (let index = 0; index < 50; index++) {
    made.addBlock({ id: `s${index}`, kind: "sticky", x: 2000 + index * 300, y: 0, w: 200, h: 200 });
  }
  made.commit();
  assertEquals(made.blocksOverlapping({ x: 2000, y: 0, w: 450, h: 10 }).sort(), ["s0", "s1"]);
  const order = made.stackSource().band(CARD_BAND).map((entry) => entry.id);
  assertEquals(order.slice(-3), ["s47", "s48", "s49"]);
});

Deno.test("block places own changes: a move and a resize the board commits are indexed", () => {
  const made = board();
  made.moveBlock("note", 5000, 5000);
  made.commit();
  assertEquals(made.blocksOverlapping({ x: 1200, y: 0, w: 50, h: 50 }), []);
  assertEquals(made.blocksOverlapping({ x: 5100, y: 5100, w: 1, h: 1 }), ["note"]);
  made.resizeBlock("frame", 100, 100);
  made.commit();
  assertEquals(made.frameAt(500, 500), null);
  assertEquals(made.frameAt(50, 50), "frame");
});

Deno.test("block places own changes: a change from another replica is still read", () => {
  const made = board();
  const other = replicaOf(made);
  other.moveBlock("note", 9000, 0);
  other.addBlock({ id: "far", kind: "frame", x: 20_000, y: 0, w: 100, h: 100 });
  other.commit();
  made.document.import(other.document.exportSince(made.document.version()));
  // The board's own commit after the import does not hide the imported change.
  made.addBlock({ id: "mine", kind: "note", x: 3000, y: 0, w: 100, h: 100 });
  made.commit();
  assertEquals(made.blocksOverlapping({ x: 9000, y: 0, w: 10, h: 10 }), ["note"]);
  assertEquals(made.frameAt(20_050, 50), "far");
  assertEquals(made.blocksOverlapping({ x: 3000, y: 0, w: 10, h: 10 }), ["mine"]);
});

Deno.test("block places own changes: a reverted command leaves no block behind", () => {
  const made = board();
  const mark = made.document.mark();
  made.addBlock({ id: "gone", kind: "frame", x: 4000, y: 0, w: 100, h: 100 });
  made.moveBlock("note", 7000, 0);
  assertEquals(made.frameAt(4050, 50), "gone");
  made.revertTo(mark, "reverted");
  assertEquals(made.frameAt(4050, 50), null);
  assertEquals(made.blocksOverlapping({ x: 1200, y: 0, w: 10, h: 10 }), ["note"]);
  made.addBlock({ id: "after", kind: "note", x: 8000, y: 0, w: 100, h: 100 });
  made.commit();
  assertEquals(made.blocksOverlapping({ x: 8000, y: 0, w: 10, h: 10 }), ["after"]);
  assertEquals(made.frameAt(4050, 50), null);
});

Deno.test("block places own changes: an index made mid-command reads what was written", () => {
  const made = Board.create();
  made.addBlock({ id: "frame", kind: "frame", x: 0, y: 0, w: 1000, h: 600 });
  // The first question comes before anything is committed.
  assertEquals(made.frameAt(10, 10), "frame");
  made.addBlock({ id: "inner", kind: "frame", x: 10, y: 10, w: 100, h: 100 });
  made.commit();
  assertEquals(made.frameAt(20, 20), "inner");
  made.removeBlock("inner");
  made.commit();
  assertEquals(made.frameAt(20, 20), "frame");
});

Deno.test("block places own changes: the connectors that go with a set of blocks", () => {
  const made = board();
  made.addBlock({ id: "a", kind: "note", x: 0, y: 2000, w: 100, h: 100 });
  made.addBlock({ id: "b", kind: "note", x: 500, y: 2000, w: 100, h: 100 });
  made.addConnector("ab", "a", "b");
  made.addConnector("an", "a", "note");
  made.addConnector("free", "a", { x: 50, y: 5000 });
  made.addConnector("loose", { x: 0, y: 0 }, { x: 10, y: 10 });
  made.commit();
  const among = (ids: string[]) => made.connectorsAmong(new Set(ids)).map((line) => line.id);
  assertEquals(among(["a", "b"]).sort(), ["ab", "free"]);
  assertEquals(among(["a", "b", "note"]).sort(), ["ab", "an", "free"]);
  assertEquals(among(["b"]), []);
  assertEquals(among([]), []);
  // The same answer as filtering every connector, in the same order.
  const all = [...made.connectors().values()].filter((line) =>
    [line.from, line.to].some((end) => typeof end === "string") &&
    [line.from, line.to].every((end) => typeof end !== "string" || ["a", "b"].includes(end))
  );
  assertEquals(made.connectorsAmong(new Set(["a", "b"])), all);
  made.removeBlock("b");
  made.commit();
  assertEquals(among(["a", "b"]), ["free"]);
});

Deno.test("block places own changes: hostile ids name no connector and touch nothing", async () => {
  await expectPrototypeUntouched(() => {
    const made = board();
    assertEquals(made.connectorsAmong(new Set(PROTOTYPE_WORDS)), []);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(made.frameAt(10, 10, new Set([word])), "frame");
    }
  });
});

Deno.test("block places own changes: 2,000 blocks added and committed are found without a rebuild", () => {
  const made = board();
  for (let index = 0; index < 2_000; index++) {
    made.addBlock({ id: `n${index}`, kind: "note", x: index * 200, y: 3000, w: 100, h: 100 });
  }
  made.commit();
  const started = performance.now();
  assertEquals(made.blocksOverlapping({ x: 199_800, y: 3000, w: 10, h: 10 }), ["n999"]);
  assertEquals(made.frameAt(10, 10), "frame");
  // Reading 2,000 blocks again would take far longer than reading none.
  assertFasterThan(performance.now() - started, 50, "the time limit");
});
