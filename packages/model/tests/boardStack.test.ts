/**
 * @module
 * Tests of the board's stacking keys (#187, ADR-0070): a block or connector added without a key
 * goes above the top of its band, a frame drawn around a sticky goes under it, explicit keys are
 * checked and kept, hostile keys are refused with `bad_z`, two replicas adding at once agree on
 * the order, a refused command leaves no key behind, and the arrange rules read the board
 * through its index.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_STACK_KEY, STACK_KEY_PATTERN } from "@notorious/protocol";
import {
  type BlockInput,
  Board,
  BoardError,
  CrdtDocument,
  drawOrder,
  planArrange,
} from "../module.ts";

/**
 * A block of `kind` at a place, 200 by 200 unless a size is given.
 */
function block(id: string, kind: BlockInput["kind"], x = 0, y = 0, size = 200): BlockInput {
  return { id, kind, x, y, w: size, h: size };
}

/**
 * The board's blocks in the order they draw, the lowest first.
 */
function order(board: Board): string[] {
  return drawOrder([...board.blocks().values()]);
}

Deno.test("board stacking: each new block goes above every block of its band", () => {
  const board = Board.create();
  board.addBlock(block("s1", "sticky"));
  board.addBlock(block("n1", "note"));
  board.addBlock(block("s2", "sticky"));
  board.commit();
  const keys = ["s1", "n1", "s2"].map((id) => present(board.block(id)).z);
  assert(keys.every((z) => STACK_KEY_PATTERN.test(z)), keys.join(" "));
  assertEquals(keys.toSorted(), keys, "each above the last");
  assertEquals(new Set(keys).size, 3);
  assertEquals(order(board), ["s1", "n1", "s2"]);
});

Deno.test("board stacking: a frame drawn around a sticky after it draws under it", () => {
  const board = Board.create();
  board.addBlock(block("sticky", "sticky", 100, 100));
  board.addBlock(block("frame", "frame", 0, 0, 800));
  board.commit();
  assertEquals(order(board), ["frame", "sticky"]);
  // A second frame goes above the first, still under the sticky.
  board.addBlock(block("second", "frame", 50, 50, 600));
  board.commit();
  assertEquals(order(board), ["frame", "second", "sticky"]);
});

Deno.test("board stacking: blocks added in one change each go above the last", () => {
  const board = Board.create();
  for (let at = 0; at < 50; at++) board.addBlock(block(`b${at}`, "note"));
  board.commit();
  assertEquals(order(board), Array.from({ length: 50 }, (_, at) => `b${at}`));
  assertEquals(board.document.changeCount(), 2, "the creation and one change");
});

Deno.test("board stacking: a connector without a key goes above every block and connector", () => {
  const board = Board.create();
  board.addBlock(block("a", "note"));
  board.addBlock(block("b", "note"));
  board.addConnector("c1", "a", "b");
  board.addBlock(block("c", "note"));
  board.addConnector("c2", "a", "c", "", "0V");
  board.commit();
  const z = (id: string) => present(board.connector(id)).z;
  assert(z("c1") > present(board.block("b")).z && z("c1") < present(board.block("c")).z);
  assertEquals(z("c2"), "0V", "an explicit key is kept");
});

Deno.test("board stacking: an explicit key is kept, and a key is set and taken away", () => {
  const board = Board.create();
  board.addBlock({ ...block("a", "note"), z: "a" });
  board.addBlock({ ...block("b", "note"), z: "Zz" });
  board.commit();
  assertEquals(order(board), ["b", "a"]);
  board.setZ("block", "b", "b");
  assertEquals(order(board), ["a", "b"]);
  assertEquals(board.zOf("block", "b"), "b");
  board.setZ("block", "b", null);
  assertEquals(board.zOf("block", "b"), null);
  assertEquals(board.block("b")?.z, "", "a block with no key reads as empty, below the rest");
  assertEquals(order(board), ["b", "a"]);
  assertThrows(() => board.setZ("block", "gone", "a"), BoardError, "no block gone");
  assertThrows(() => board.setZ("connector", "gone", "a"), BoardError, "no connector gone");
  assertEquals(board.zOf("connector", "gone"), null);
});

Deno.test("board stacking: hostile keys are refused with bad_z and change nothing", async () => {
  const board = Board.create();
  board.addBlock(block("a", "note"));
  board.commit();
  const hostile = [
    "",
    "a".repeat(MAX_STACK_KEY + 1),
    "a".repeat(10_000),
    "__proto__",
    "a-b",
    "<script>",
    "а",
    "V\u0000",
    " V",
  ];
  await expectPrototypeUntouched(() => {
    for (const z of [...hostile, ...PROTOTYPE_WORDS.filter((word) => word.includes("_"))]) {
      const error = assertThrows(() => board.addBlock({ ...block("b", "note"), z }), BoardError);
      assertEquals(error.problem, "bad_z", JSON.stringify(z));
      assertThrows(() => board.setZ("block", "a", z), BoardError, "stacking key");
    }
    // A prototype word of letters is an ordinary key.
    board.addBlock({ ...block("proto", "note"), z: "constructor" });
  });
  assertEquals(board.hasBlock("b"), false, "a refused block leaves nothing behind");
  assertEquals(board.block("proto")?.z, "constructor");
  assert(STACK_KEY_PATTERN.test(present(board.block("a")).z));
});

Deno.test("board stacking: two replicas adding at once agree on the order, ties by id", () => {
  const first = Board.create();
  first.addBlock(block("base", "note"));
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = Board.open(document);
  // Both add above the same top, so both new keys are equal: the ids settle the order.
  first.addBlock(block("x-first", "sticky"));
  second.addBlock(block("a-second", "sticky"));
  first.commit();
  second.commit();
  assertEquals(first.block("x-first")?.z, second.block("a-second")?.z);
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(order(first), ["base", "a-second", "x-first"]);
  assertEquals(order(second), order(first));
  // The next block on either replica goes above both.
  first.addBlock(block("next", "note"));
  first.commit();
  assertEquals(order(first).at(-1), "next");
});

Deno.test("board stacking: a reverted command leaves no key and no item in the order", () => {
  const board = Board.create();
  board.addBlock(block("a", "note"));
  board.commit();
  const mark = board.document.mark();
  board.addBlock(block("ghost", "note"));
  board.document.revertTo(mark, "reverted");
  board.addBlock(block("b", "note"));
  board.commit();
  assertEquals(order(board), ["a", "b"]);
  const source = board.stackSource();
  assertEquals(source.locate("block", "ghost"), undefined);
  assertEquals(source.band(1).map((entry) => entry.id), ["a", "b"]);
});

Deno.test("board stacking: removing a block takes it and its connectors out of the order", () => {
  const board = Board.create();
  board.addBlock(block("a", "note"));
  board.addBlock(block("b", "note"));
  board.addConnector("c1", "a", "b");
  board.commit();
  board.removeBlock("a");
  board.commit();
  const source = board.stackSource();
  assertEquals(source.band(1).map((entry) => entry.id), ["b"]);
  assertEquals(source.locate("connector", "c1"), undefined);
});

Deno.test("board stacking: the arrange rules read the board, with overlaps from its index", () => {
  const board = Board.create();
  board.addBlock(block("under", "sticky", 0, 0));
  board.addBlock(block("apart", "sticky", 5_000, 0));
  board.addBlock(block("over", "sticky", 50, 50));
  board.commit();
  const source = board.stackSource();
  // Forward skips the block that does not overlap and goes above the one that does.
  const planned = planArrange(source, ["under"], [], "forward");
  assert(planned.ok);
  for (const change of planned.changes) board.setZ(change.item, change.id, change.z);
  board.commit();
  assertEquals(order(board), ["apart", "over", "under"]);
  assertEquals(source.rectOf("block", "over"), { x: 50, y: 50, w: 200, h: 200 });
});

Deno.test("board stacking: the top of a band is read at once on a 10,000-block board", () => {
  const board = Board.create();
  for (let at = 0; at < 10_000; at++) board.addBlock(block(`b${at}`, "note", at * 10, 0, 100));
  board.commit();
  board.addBlock(block("warm", "note"));
  board.commit();
  // 200 more blocks, each read against the cached top: far less than a read of every block.
  const started = performance.now();
  for (let at = 0; at < 200; at++) board.addBlock(block(`n${at}`, "note"));
  const elapsed = performance.now() - started;
  board.commit();
  assertEquals(order(board).at(-1), "n199");
  assertFasterThan(elapsed, 2_000, `${elapsed} ms for 200 adds`);
});
