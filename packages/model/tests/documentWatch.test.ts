/**
 * @module
 * Tests of the watch a board keeps on its document (#1520, ADR-0348): nothing changed when the
 * count is the same, the blocks and folds an import names when it is read as operations, and "cannot
 * tell" for a document never noted, edits not yet committed, an import too large to read and a
 * block taken away with its inner edits in the same import. A hostile block id is a name like any
 * other.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { DocumentWatch, MAX_WATCHED_OPERATIONS } from "../src/documentWatch.ts";

/**
 * A board of notes `c0`, `c1`, ... in one committed change.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `c${index}`, kind: "note", x: index, y: 0, w: 320, h: 240 });
  }
  board.commit();
  return board;
}

/**
 * Another replica of a board, from everything it holds.
 */
function replicaOf(source: Board): Board {
  const document = CrdtDocument.create();
  document.import(source.document.exportSince(null));
  return Board.open(document);
}

/**
 * A watch on a board's document, noted now, and the board.
 */
function watched(board: Board): DocumentWatch {
  const watch = new DocumentWatch(loroOf(board.document));
  watch.note();
  return watch;
}

/**
 * Gives `target` what `source` has made since `target` last had it, as another device's changes
 * arrive.
 */
function deliver(source: Board, target: Board): void {
  target.document.import(source.document.exportSince(target.document.version()));
}

Deno.test("document watch: a document never noted cannot be told from any other", () => {
  const board = boardOf(3);
  const watch = new DocumentWatch(loroOf(board.document));
  assertEquals(watch.changes(), "unknown");
  assertEquals(watch.matches(), false);
});

Deno.test("document watch: nothing changed while the document holds the same operations", () => {
  const watch = watched(boardOf(3));
  assertEquals(watch.changes(), "none");
  assertEquals(watch.changes(), "none");
  assertEquals(watch.matches(), true);
});

Deno.test("document watch: an import names the block it changed and nothing else", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.moveBlock("c3", 40, 50);
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.matches(), false);
  assertEquals(watch.changes(), { blocks: new Set(["c3"]), folds: false });
});

Deno.test("document watch: a block added or taken away by an import is named by its id", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.addBlock({ id: "fresh", kind: "note", x: 1, y: 1, w: 320, h: 240 });
  remote.removeBlock("c1");
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set(["fresh", "c1"]), folds: false });
});

Deno.test("document watch: an edit to the text inside a block names the block", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.insertText("c2", 0, "typed elsewhere");
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set(["c2"]), folds: false });
});

Deno.test("document watch: a fold another device made names the folds, not the cards", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.indexed(() => remote.setCollapsed("c0", true));
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set<string>(), folds: true });
});

Deno.test("document watch: a change to a connector or a tag names no block", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.addConnector("k1", "c0", "c1");
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set<string>(), folds: false });
});

Deno.test("document watch: after noting again, only what came later is named", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.moveBlock("c1", 9, 9);
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set(["c1"]), folds: false });
  watch.note();
  assertEquals(watch.changes(), "none");
  remote.moveBlock("c4", 9, 9);
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set(["c4"]), folds: false });
});

Deno.test("document watch: forgetting what was noted cannot be told from a revert", () => {
  const local = boardOf(5);
  const watch = watched(local);
  watch.forget();
  assertEquals(watch.changes(), "unknown");
  assertEquals(watch.matches(), false);
});

Deno.test("document watch: edits not yet committed are never read as a diff or committed by the question", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.moveBlock("c2", 1, 1);
  remote.commit();
  deliver(remote, local);
  // An edit of its own, still pending in the document.
  local.moveBlock("c0", 7, 7);
  const pending = loroOf(local.document).getPendingTxnLength();
  assert(pending > 0);
  assertEquals(watch.changes(), "unknown");
  assertEquals(loroOf(local.document).getPendingTxnLength(), pending);
});

Deno.test("document watch: edits pending when it was noted are read as a diff once committed", () => {
  const local = boardOf(5);
  local.moveBlock("c0", 7, 7);
  const watch = new DocumentWatch(loroOf(local.document));
  // Noted with an edit pending: the document's version does not hold it yet.
  watch.note();
  assertEquals(watch.changes(), "none");
  local.commit();
  assertEquals(watch.changes(), "none");
  const remote = replicaOf(local);
  remote.moveBlock("c3", 2, 2);
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), { blocks: new Set(["c3"]), folds: false });
});

Deno.test("document watch: an import with pending edits noted and never settled cannot be told", () => {
  const local = boardOf(5);
  local.moveBlock("c0", 7, 7);
  const watch = new DocumentWatch(loroOf(local.document));
  watch.note();
  const remote = replicaOf(boardOf(5));
  remote.moveBlock("c1", 2, 2);
  remote.commit();
  loroOf(local.document).commit();
  local.document.import(remote.document.exportSince(null));
  assertEquals(watch.changes(), "unknown");
});

Deno.test("document watch: an import of more operations than are read one by one cannot be told", () => {
  const local = boardOf(3);
  const remote = replicaOf(local);
  const watch = watched(local);
  for (let index = 0; index < MAX_WATCHED_OPERATIONS + 100; index++) {
    remote.addBlock({ id: `more${index}`, kind: "note", x: index, y: 1, w: 320, h: 240 });
  }
  remote.commit();
  deliver(remote, local);
  assertEquals(watch.changes(), "unknown");
});

Deno.test("document watch: a block's inner edit and its removal in one import is named or cannot be told, never missed", () => {
  const local = boardOf(5);
  const remote = replicaOf(local);
  const watch = watched(local);
  remote.insertText("c2", 0, "typed then gone");
  remote.removeBlock("c2");
  remote.commit();
  deliver(remote, local);
  const changes = watch.changes();
  assert(
    changes === "unknown" || (changes !== "none" && changes.blocks.has("c2")),
    "the block taken away must be named",
  );
});

Deno.test("document watch: a block named like an object's own property is named, and no prototype is touched", async () => {
  await expectPrototypeUntouched(() => {
    const hostile = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    assert(hostile.includes("__proto__"));
    const local = boardOf(2);
    for (const id of hostile) {
      local.addBlock({ id, kind: "note", x: 1, y: 1, w: 320, h: 240 });
    }
    local.commit();
    const remote = replicaOf(local);
    const watch = watched(local);
    for (const id of hostile) remote.moveBlock(id, 5, 5);
    remote.commit();
    deliver(remote, local);
    assertEquals(watch.changes(), { blocks: new Set(hostile), folds: false });
  });
});

Deno.test("document watch: preparing a lookup on a board with no blocks changes nothing", () => {
  const board = Board.create();
  const watch = watched(board);
  watch.prepare(loroOf(board.document).getMap("meta").id);
  assertEquals(watch.changes(), "none");
});
