/**
 * @module
 * What a board keeps of its cards between commands survives another device's changes (#1520,
 * ADR-0348): the handles of the cards the import did not touch stay, the cards it named are read
 * again, a lock or a fold another device made is honored by the next command, and a change that
 * cannot be read as operations (a revert, a very large import) drops everything. The board reads
 * ahead of the command in short slices that resume, stop at their budget, start over when the
 * handles were dropped, and never change what a card reads. A differential test runs random
 * commands, imports and slices against a board opened fresh from the same document.
 */
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";
import { MAX_WATCHED_OPERATIONS } from "../src/documentWatch.ts";

const PERSON = { kind: "person", name: "Ada" } as const;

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
 * Gives `target` what `source` has made since `target` last had it.
 */
function deliver(source: Board, target: Board): void {
  target.document.import(source.document.exportSince(target.document.version()));
}

/**
 * Reads every card's lock and fold the way a command does, with the board's handles in use.
 */
function readAll(board: Board, ids: readonly string[]): string[] {
  return board.indexed(() =>
    ids.map((id) => {
      const lock = board.lockOf(id);
      const folded = board.fieldOf(id, "collapsed");
      return `${id}:${
        lock === undefined ? "none" : lock.locked ? lock.by?.name ?? "?" : "open"
      }:${folded}`;
    })
  );
}

/**
 * Runs the board's read-ahead to its end in slices of `budgetMs`, and how many slices it took.
 */
function readAheadFully(board: Board, budgetMs = 0): number {
  let slices = 1;
  while (board.readAhead(budgetMs)) {
    slices++;
    assert(slices < 10_000, "the read-ahead does not end");
  }
  return slices;
}

Deno.test("kept handles: an import of one card's change keeps every other card's handle", () => {
  const local = boardOf(50);
  const ids = Array.from({ length: 50 }, (_, index) => `c${index}`);
  readAll(local, ids);
  assertEquals(local.keptHandles, 50);
  const remote = replicaOf(local);
  remote.moveBlock("c7", 3, 3);
  remote.commit();
  deliver(remote, local);
  readAll(local, ["c0"]);
  // Only the card the import named was dropped, and read again by the command that used it.
  assertEquals(local.keptHandles, 49);
});

Deno.test("kept handles: a lock another device set is honored by the next command, and one it removed is gone", () => {
  const local = boardOf(20);
  const ids = Array.from({ length: 20 }, (_, index) => `c${index}`);
  local.indexed(() => local.setLocked("c4", true, PERSON));
  local.commit();
  const remote = replicaOf(local);
  readAll(local, ids);
  remote.indexed(() => {
    remote.setLocked("c9", true, { kind: "person", name: "Grace" });
    remote.setLocked("c4", false, null);
  });
  remote.commit();
  deliver(remote, local);
  const after = readAll(local, ids);
  assertEquals(after[9], "c9:Grace:false");
  assertEquals(after[4], "c4:open:false");
  assertEquals(after[0], "c0:open:false");
});

Deno.test("kept handles: a fold another device made is read by the next command", () => {
  const local = boardOf(20);
  const ids = Array.from({ length: 20 }, (_, index) => `c${index}`);
  readAll(local, ids);
  const remote = replicaOf(local);
  remote.indexed(() => {
    for (const id of ids.slice(0, 10)) remote.setCollapsed(id, true);
  });
  remote.commit();
  deliver(remote, local);
  const after = readAll(local, ids);
  assertEquals(after.filter((line) => line.endsWith(":true")).length, 10);
  assertEquals(local.keptHandles, 20);
});

Deno.test("kept handles: a card another device added or removed is read as the document holds it", () => {
  const local = boardOf(10);
  const ids = Array.from({ length: 10 }, (_, index) => `c${index}`);
  readAll(local, ids);
  const remote = replicaOf(local);
  remote.removeBlock("c2");
  remote.addBlock({ id: "late", kind: "note", x: 0, y: 5, w: 320, h: 240 });
  remote.commit();
  deliver(remote, local);
  const after = readAll(local, [...ids, "late"]);
  assertEquals(after[2], "c2:none:undefined");
  assertEquals(after[10], "late:open:false");
  assertEquals(local.hasBlock("c2"), false);
  assertEquals(local.hasBlock("late"), true);
});

Deno.test("kept handles: a change too large to read operation by operation drops every handle", () => {
  const local = boardOf(20);
  const ids = Array.from({ length: 20 }, (_, index) => `c${index}`);
  readAll(local, ids);
  const remote = replicaOf(local);
  for (let index = 0; index < MAX_WATCHED_OPERATIONS + 50; index++) {
    remote.addBlock({ id: `more${index}`, kind: "note", x: index, y: 3, w: 320, h: 240 });
  }
  remote.indexed(() => remote.setLocked("c1", true, PERSON));
  remote.commit();
  deliver(remote, local);
  assertEquals(readAll(local, ["c1"])[0], "c1:Ada:false");
  assertEquals(local.keptHandles, 1);
});

Deno.test("kept handles: a revert drops every handle and the next command reads the document", () => {
  const local = boardOf(10);
  const ids = Array.from({ length: 10 }, (_, index) => `c${index}`);
  const mark = local.document.mark();
  local.indexed(() => local.setLocked("c3", true, PERSON));
  local.commit();
  assertEquals(readAll(local, ids)[3], "c3:Ada:false");
  local.revertTo(mark);
  assertEquals(local.keptHandles, 0);
  assertEquals(readAll(local, ids)[3], "c3:open:false");
});

Deno.test("kept handles: the board's own edits left pending are not mistaken for an import", () => {
  const local = boardOf(10);
  const ids = Array.from({ length: 10 }, (_, index) => `c${index}`);
  readAll(local, ids);
  // An edit outside a command, still pending, and then another device's change.
  local.moveBlock("c0", 4, 4);
  const remote = replicaOf(boardOf(10));
  remote.moveBlock("c5", 1, 1);
  remote.commit();
  local.document.import(remote.document.exportSince(null));
  // Whatever the board cannot follow, it reads again: the answers are the document's.
  assertEquals(readAll(local, ids), readAll(replicaOf(local), ids));
});

Deno.test("read ahead: reads every block in slices that resume where they stopped", () => {
  const board = boardOf(200);
  assertEquals(board.readsAhead, true);
  assertEquals(board.keptHandles, 0);
  // With no time to spare each slice reads one run of blocks and returns; setup steps come first.
  const slices = readAheadFully(board, 0);
  assert(slices > 3, `${slices} slices`);
  assertEquals(board.keptHandles, 200);
  assertEquals(board.readsAhead, false);
  assertEquals(board.readAhead(1), false);
});

Deno.test("read ahead: a generous budget reads the blocks in few slices", () => {
  const board = boardOf(200);
  assert(readAheadFully(board, 1_000) <= 4);
  assertEquals(board.keptHandles, 200);
});

Deno.test("read ahead: changes nothing a card reads", () => {
  const ahead = boardOf(60);
  const cold = replicaOf(ahead);
  const ids = Array.from({ length: 60 }, (_, index) => `c${index}`);
  ahead.indexed(() => ahead.setLocked("c8", true, PERSON));
  ahead.commit();
  cold.document.import(ahead.document.exportSince(cold.document.version()));
  readAheadFully(ahead, 0);
  assertEquals(readAll(ahead, ids), readAll(cold, ids));
  assertEquals(ahead.blocks().size, cold.blocks().size);
});

Deno.test("read ahead: a lock set between two slices is honored", () => {
  const board = boardOf(100);
  const ids = Array.from({ length: 100 }, (_, index) => `c${index}`);
  // The setup steps and part of the blocks.
  for (let slice = 0; slice < 5; slice++) board.readAhead(0);
  assert(board.keptHandles > 0 && board.keptHandles < 100);
  const remote = replicaOf(board);
  remote.indexed(() => {
    remote.setLocked("c0", true, PERSON);
    remote.setLocked("c99", true, PERSON);
  });
  remote.commit();
  deliver(remote, board);
  readAheadFully(board, 0);
  const lines = readAll(board, ids);
  assertEquals(lines[0], "c0:Ada:false");
  assertEquals(lines[99], "c99:Ada:false");
  assertEquals(board.keptHandles, 100);
});

Deno.test("read ahead: handles dropped by a revert are read ahead again", () => {
  const board = boardOf(100);
  readAheadFully(board, 1_000);
  assertEquals(board.readsAhead, false);
  const mark = board.document.mark();
  board.indexed(() => board.setLocked("c1", true, PERSON));
  board.commit();
  board.revertTo(mark);
  assertEquals(board.readsAhead, true);
  readAheadFully(board, 1_000);
  assertEquals(board.keptHandles, 100);
});

Deno.test("read ahead: a large import is noticed by the next slice, which starts over", () => {
  const board = boardOf(100);
  readAheadFully(board, 1_000);
  const remote = replicaOf(board);
  for (let index = 0; index < MAX_WATCHED_OPERATIONS + 10; index++) {
    remote.addBlock({ id: `more${index}`, kind: "note", x: index, y: 2, w: 320, h: 240 });
  }
  remote.commit();
  deliver(remote, board);
  assertEquals(board.readAhead(1_000), true);
  assertEquals(board.keptHandles, 0);
  readAheadFully(board, 1_000);
  assertEquals(board.keptHandles, board.blockCount);
});

Deno.test("read ahead: does nothing while a command runs, and the command is not disturbed", () => {
  const board = boardOf(100);
  board.indexed(() => {
    assertEquals(board.readAhead(1_000), true);
    assertEquals(board.keptHandles, 0);
    assertEquals(board.lockOf("c1")?.locked, false);
  });
  readAheadFully(board, 1_000);
  assertEquals(board.keptHandles, 100);
});

Deno.test("read ahead: a board with no blocks ends at once", () => {
  const board = Board.create();
  assertEquals(readAheadFully(board, 1), 3);
  assertEquals(board.readsAhead, false);
  assertEquals(board.keptHandles, 0);
});

Deno.test("read ahead: hostile block ids are read like any other, and a key that is no id is left alone", () => {
  const board = Board.create();
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
  for (const id of words) board.addBlock({ id, kind: "note", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  // A key a hostile document holds that is no id (a path, a space) is never read as a card.
  const blocks = loroOf(board.document).getMap("blocks");
  blocks.setContainer("not an id/../x", new LoroMap());
  board.commit();
  readAheadFully(board, 1_000);
  assertEquals(board.keptHandles, words.length);
  for (const id of words) assertEquals(board.lockOf(id)?.locked, false, id);
});

Deno.test("kept handles: random commands, imports, locks, folds and slices always read what the document holds", () => {
  const ids = Array.from({ length: 30 }, (_, index) => `c${index}`);
  const local = boardOf(30);
  const remote = replicaOf(local);
  // A seeded generator, so a failure is the same on every run.
  let seed = 20_261_107;
  const next = (bound: number): number => {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
    return seed % bound;
  };
  // One random command in one committed change: a lock, an unlock, a fold, an unfold or a move.
  const act = (board: Board): void => {
    const id = ids[next(ids.length)] ?? "c0";
    const choice = next(6);
    board.indexed(() => {
      if (choice === 0) board.setLocked(id, true, PERSON);
      else if (choice === 1) board.setLocked(id, false, null);
      else if (choice === 2) board.setCollapsed(id, true);
      else if (choice === 3) board.setCollapsed(id, false);
      else if (choice === 4) board.moveBlock(id, next(100), next(100));
      else board.setLocked(id, next(2) === 0, next(2) === 0 ? PERSON : null);
    });
    board.commit();
  };
  for (let step = 0; step < 300; step++) {
    // Local commands, the other replica's, syncs both ways, slices of reading ahead and reads
    // with the handles in use come in a mix; after each, a board opened fresh from the same
    // document must read every card the same.
    const choice = next(8);
    if (choice < 3) act(local);
    else if (choice < 5) act(remote);
    else if (choice === 5) {
      deliver(remote, local);
      deliver(local, remote);
    } else if (choice === 6) local.readAhead(next(2));
    else readAll(local, ids);
    const fresh = replicaOf(local);
    assertEquals(readAll(local, ids), readAll(fresh, ids), `after step ${step}`);
  }
  deliver(remote, local);
  assertEquals(readAll(local, ids), readAll(replicaOf(local), ids));
});
