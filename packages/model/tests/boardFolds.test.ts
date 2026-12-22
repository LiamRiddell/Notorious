/**
 * @module
 * A board's folds as records (#1519, ADR-0344): folding 10,000 cards writes a handful of
 * operations and leaves the cards alone; a card reads the newest record that names it, else its
 * own flag, so a board written before fold records opens as it was; a command that is refused
 * or reverted leaves no record; two replicas folding and unfolding at once end the same; what the
 * board kept of the document is read again when something else wrote it; and a lock another
 * replica set is honored by the next command, however many commands ran before it.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  BoardError,
  BoardHistoryReader,
  boardToJsonCanvas,
  CrdtDocument,
  type HistoryChange,
} from "../module.ts";
import { foldKey, FOLDS_ROOT } from "../src/blockFolds.ts";
import { loroOf, versionRecord } from "../src/crdt.ts";

/**
 * A board of `count` notes `c0`, `c1`, ..., open, in one committed change.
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
 * Gives each replica everything the other has.
 */
function sync(first: Board, second: Board): void {
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

/**
 * How many operations the board's document holds.
 */
function operationsOf(board: Board): number {
  return loroOf(board.document).opCount();
}

/**
 * The ids `c<from>` up to but not including `c<to>`.
 */
function idsBetween(from: number, to: number): string[] {
  return Array.from({ length: to - from }, (_, index) => `c${from + index}`);
}

Deno.test("board folds: folding 10,000 cards in one command writes a handful of operations and no card", () => {
  const board = boardOf(10_000);
  const ids = idsBetween(0, 10_000);
  const before = operationsOf(board);
  board.indexed(() => {
    for (const id of ids) board.setCollapsed(id, true);
  });
  board.commit("fold");
  assert(operationsOf(board) - before <= 4, `${operationsOf(board) - before} operations`);
  assertEquals(loroOf(board.document).getMap(FOLDS_ROOT).size, 1);
  assertEquals(board.block("c0")?.collapsed, true);
  assertEquals(board.block("c9999")?.collapsed, true);
  assertEquals(board.fieldOf("c5000", "collapsed"), true);
  // The cards themselves were not written: their own flags still say open.
  const stored = loroOf(board.document).getMap("blocks").get("c5000");
  assert(stored instanceof LoroMap);
  assertEquals(stored.get("collapsed"), false);
  // Unfolding them all is one more record, which replaces the first.
  board.indexed(() => {
    for (const id of ids) board.setCollapsed(id, false);
  });
  board.commit("unfold");
  assertEquals(loroOf(board.document).getMap(FOLDS_ROOT).size, 1);
  assertEquals([...board.blocks().values()].filter((block) => block.collapsed).length, 0);
});

Deno.test("board folds: a card reads the newest record that names it, else its own flag", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 240 });
  board.addBlock({ id: "b", kind: "note", x: 400, y: 0, w: 320, h: 240, collapsed: true });
  board.commit();
  assertEquals([board.fieldOf("a", "collapsed"), board.fieldOf("b", "collapsed")], [false, true]);
  board.setCollapsed("a", true);
  board.setCollapsed("b", false);
  assertEquals([board.block("a")?.collapsed, board.block("b")?.collapsed], [true, false]);
  board.setCollapsed("a", false);
  assertEquals([board.block("a")?.collapsed, board.block("b")?.collapsed], [false, false]);
  // The same answers from a replica that has only the document.
  const replica = replicaOf(board);
  assertEquals([replica.block("a")?.collapsed, replica.block("b")?.collapsed], [false, false]);
});

Deno.test("board folds: a board written before fold records opens as it was, and folds over its flags", () => {
  const board = Board.create();
  for (let index = 0; index < 1_000; index++) {
    board.addBlock({
      id: `c${index}`,
      kind: "note",
      x: index,
      y: 0,
      w: 320,
      h: 240,
      collapsed: index % 2 === 0,
    });
  }
  board.commit();
  assertEquals(hasFolds(board), false);
  const opened = replicaOf(board);
  assertEquals([...opened.blocks().values()].filter((block) => block.collapsed).length, 500);
  // Unfolding the folded ones is a record over their flags.
  opened.indexed(() => {
    for (let index = 0; index < 1_000; index += 2) opened.setCollapsed(`c${index}`, false);
  });
  opened.commit();
  assertEquals([...opened.blocks().values()].filter((block) => block.collapsed).length, 0);
  assertEquals(
    [...replicaOf(opened).blocks().values()].filter((block) => block.collapsed).length,
    0,
  );
});

/**
 * Whether the board's document holds a `folds` root map.
 */
function hasFolds(board: Board): boolean {
  return loroOf(board.document).getByPath(FOLDS_ROOT) !== undefined;
}

Deno.test("board folds: reading a board never makes the folds root", () => {
  const board = boardOf(10);
  board.block("c1");
  board.blocks();
  board.fieldOf("c1", "collapsed");
  board.indexed(() => board.fieldOf("c2", "collapsed"));
  assertEquals(hasFolds(board), false);
});

Deno.test("board folds: a kind that does not fold is refused, and reads open whatever a record says", () => {
  const board = boardOf(1);
  board.addBlock({ id: "p", kind: "textBlock", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  assertThrows(() => board.setCollapsed("p", true), BoardError, "does not fold");
  assertEquals(board.block("p")?.collapsed, false);
  // A record written by something else that names the text block reads open all the same.
  loroOf(board.document).getMap(FOLDS_ROOT).set(foldKey(1, "5", 0), {
    collapsed: true,
    ids: "p,c0",
  });
  board.commit();
  const replica = replicaOf(board);
  assertEquals(replica.block("p")?.collapsed, false);
  assertEquals(replica.block("c0")?.collapsed, true);
  // Unfolding a text block is allowed, as for a block an older board left folded.
  board.setCollapsed("p", false);
});

Deno.test("board folds: a command refused part way leaves no record and no fold", () => {
  const board = boardOf(100);
  const mark = board.document.mark();
  const before = operationsOf(board);
  assertThrows(() =>
    board.indexed(() => {
      for (const id of idsBetween(0, 50)) board.setCollapsed(id, true);
      board.setCollapsed("missing", true);
    })
  );
  board.revertTo(mark, "reverted");
  assertEquals(hasFolds(board), false);
  assertEquals([...board.blocks().values()].filter((block) => block.collapsed).length, 0);
  assertEquals(board.fieldOf("c3", "collapsed"), false);
  // Only the revert's own commit may have been written.
  assert(operationsOf(board) - before <= 1);
});

Deno.test("board folds: a command reverted after its records were written leaves the folds as they were", () => {
  const board = boardOf(100);
  board.indexed(() => {
    for (const id of idsBetween(0, 10)) board.setCollapsed(id, true);
  });
  board.commit("first");
  const mark = board.document.mark();
  board.indexed(() => {
    for (const id of idsBetween(5, 20)) board.setCollapsed(id, false);
    for (const id of idsBetween(30, 40)) board.setCollapsed(id, true);
  });
  assertEquals(board.fieldOf("c7", "collapsed"), false);
  assertEquals(board.fieldOf("c35", "collapsed"), true);
  board.revertTo(mark, "reverted");
  assertEquals(board.fieldOf("c7", "collapsed"), true);
  assertEquals(board.fieldOf("c35", "collapsed"), false);
  assertEquals([...board.blocks().values()].filter((block) => block.collapsed).length, 10);
  // The reverted records are gone from a replica too.
  assertEquals(
    [...replicaOf(board).blocks().values()].filter((block) => block.collapsed).length,
    10,
  );
});

Deno.test("board folds: a card removed and put back reads its own flag, whatever a record said before", () => {
  const board = boardOf(3);
  board.setCollapsed("c1", true);
  board.commit();
  board.removeBlock("c1");
  board.commit();
  // An undo of the removal puts the card back as it was, folded.
  board.addBlock({ id: "c1", kind: "note", x: 1, y: 0, w: 320, h: 240, collapsed: true });
  board.commit();
  assertEquals(board.block("c1")?.collapsed, true);
  // A card put back open after a record folded it reads open, on this replica and another.
  board.removeBlock("c1");
  board.commit();
  board.addBlock({ id: "c1", kind: "note", x: 1, y: 0, w: 320, h: 240 });
  board.commit();
  assertEquals(board.block("c1")?.collapsed, false);
  assertEquals(replicaOf(board).block("c1")?.collapsed, false);
});

Deno.test("board folds: two replicas folding and unfolding the same cards at once end the same", () => {
  const first = boardOf(200);
  const second = replicaOf(first);
  first.indexed(() => {
    for (const id of idsBetween(0, 200)) first.setCollapsed(id, true);
  });
  first.commit();
  second.indexed(() => {
    for (let index = 0; index < 200; index++) second.setCollapsed(`c${index}`, index % 2 === 0);
  });
  second.commit();
  sync(first, second);
  assertEquals(first.blocks(), second.blocks());
  // Each card is read as the same one of the two folds on both, and a third replica agrees.
  const third = replicaOf(first);
  assertEquals(third.blocks(), first.blocks());
  const states = [...first.blocks().values()].map((block) => block.collapsed);
  assert(new Set(states).size <= 2);
  // Either record may win, but a card never reads one thing here and another there.
  for (let index = 0; index < 200; index++) {
    assertEquals(first.block(`c${index}`)?.collapsed, second.block(`c${index}`)?.collapsed);
  }
});

Deno.test("board folds: a fold and an unfold of one card at once agree in either order of arrival", () => {
  for (const firstFolds of [true, false]) {
    const first = boardOf(3);
    first.setCollapsed("c1", !firstFolds);
    first.commit();
    const second = replicaOf(first);
    first.setCollapsed("c1", firstFolds);
    first.commit();
    second.setCollapsed("c1", !firstFolds);
    second.commit();
    const early = replicaOf(first);
    const late = replicaOf(second);
    sync(first, second);
    early.document.import(second.document.exportSince(null));
    late.document.import(first.document.exportSince(null));
    const states = [first, second, early, late].map((each) => each.block("c1")?.collapsed);
    assertEquals(new Set(states).size, 1, String(firstFolds));
  }
});

Deno.test("board folds: a fold made after seeing another replica's wins over it", () => {
  const first = boardOf(3);
  const second = replicaOf(first);
  first.setCollapsed("c1", true);
  first.commit();
  sync(first, second);
  assertEquals(second.block("c1")?.collapsed, true);
  second.setCollapsed("c1", false);
  second.commit();
  sync(first, second);
  assertEquals([first.block("c1")?.collapsed, second.block("c1")?.collapsed], [false, false]);
  first.setCollapsed("c1", true);
  first.commit();
  sync(first, second);
  assertEquals([first.block("c1")?.collapsed, second.block("c1")?.collapsed], [true, true]);
});

Deno.test("board folds: 10,000 cards folded by one replica and unfolded in part by another agree", () => {
  const first = boardOf(10_000);
  const second = replicaOf(first);
  first.indexed(() => {
    for (const id of idsBetween(0, 10_000)) first.setCollapsed(id, true);
  });
  first.commit();
  second.indexed(() => {
    for (let index = 0; index < 10_000; index += 3) second.setCollapsed(`c${index}`, false);
  });
  second.commit();
  sync(first, second);
  assertEquals(first.blocks(), second.blocks());
  const states = [...first.blocks().values()].map((block) => block.collapsed);
  assertEquals(states.length, 10_000);
  assert(states.every((state) => typeof state === "boolean"));
});

Deno.test("board folds: folding while another person types keeps the text and both agree", () => {
  const first = boardOf(2);
  first.insertText("c0", 0, "Rent");
  first.commit();
  const second = replicaOf(first);
  first.setCollapsed("c0", true);
  first.commit();
  second.insertText("c0", 4, " = 1200");
  second.commit();
  sync(first, second);
  for (const replica of [first, second]) {
    assertEquals(replica.block("c0")?.text, "Rent = 1200");
    assertEquals(replica.block("c0")?.collapsed, true);
  }
});

Deno.test("board folds: hostile: ids named like inherited properties fold like any other", async () => {
  await expectPrototypeUntouched(() => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    const board = Board.create();
    for (const word of words) {
      board.addBlock({ id: word, kind: "note", x: 0, y: 0, w: 100, h: 100 });
    }
    board.commit();
    board.indexed(() => {
      for (const word of words) board.setCollapsed(word, true);
    });
    board.commit();
    const replica = replicaOf(board);
    for (const word of words) assertEquals(replica.block(word)?.collapsed, true, word);
    assertEquals(replica.fieldOf("not-a-block", "collapsed"), undefined);
  });
});

Deno.test("board folds: a record naming a card that is not there is harmless and a command ignores it", () => {
  const board = boardOf(3);
  loroOf(board.document).getMap(FOLDS_ROOT).set(foldKey(1, "5", 0), {
    collapsed: true,
    ids: "ghost,c1",
  });
  board.commit();
  assertEquals(board.block("ghost"), undefined);
  assertEquals(board.fieldOf("ghost", "collapsed"), undefined);
  assertEquals(board.block("c1")?.collapsed, true);
  assertEquals(board.blocks().size, 3);
});

Deno.test("board folds: what a command kept is read again when another replica's change arrives between commands", () => {
  const board = boardOf(5);
  const other = replicaOf(board);
  // A command, so the board keeps what it read of every card.
  board.indexed(() => {
    for (const id of idsBetween(0, 5)) board.setCollapsed(id, true);
  });
  board.commit();
  sync(board, other);
  // The other replica locks a card and folds another; neither is something the board wrote.
  other.setLocked("c2", true, { kind: "person", name: "Ana" });
  other.setCollapsed("c3", false);
  other.commit();
  board.document.import(other.document.exportSince(null));
  board.indexed(() => {
    assertEquals(board.lockOf("c2")?.locked, true);
    assertEquals(board.isLocked("c2"), true);
    assertEquals(board.fieldOf("c3", "collapsed"), false);
    assertEquals(board.fieldOf("c4", "collapsed"), true);
  });
});

Deno.test("board folds: a lock another replica removed is read again, not kept from before", () => {
  const board = boardOf(3);
  board.setLocked("c1", true, { kind: "person", name: "Ana" });
  board.commit();
  const other = replicaOf(board);
  board.indexed(() => assertEquals(board.lockOf("c1")?.locked, true));
  other.setLocked("c1", false, null);
  other.commit();
  board.document.import(other.document.exportSince(null));
  board.indexed(() => assertEquals(board.lockOf("c1")?.locked, false));
});

Deno.test("board folds: a block another replica added or removed is seen by the next command", () => {
  const board = boardOf(3);
  const other = replicaOf(board);
  board.indexed(() => {
    assertEquals(board.hasBlock("c1"), true);
    assertEquals(board.hasBlock("late"), false);
  });
  other.removeBlock("c1");
  other.addBlock({ id: "late", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  other.commit();
  board.document.import(other.document.exportSince(null));
  board.indexed(() => {
    assertEquals(board.hasBlock("c1"), false);
    assertEquals(board.hasBlock("late"), true);
    assertEquals(board.kindOf("late"), "sticky");
  });
});

Deno.test("board folds: a card folded outside any command is written at once", () => {
  const board = boardOf(3);
  board.setCollapsed("c1", true);
  assertEquals(board.fieldOf("c1", "collapsed"), true);
  board.commit();
  assertEquals(replicaOf(board).block("c1")?.collapsed, true);
});

Deno.test("board folds: the stamp of a fold is the card's last change", () => {
  const board = boardOf(2);
  board.stampChange("c0", { kind: "person", name: "Bo" }, 1_000, false);
  board.commit();
  board.indexed(() => {
    board.noteFoldWriter({ kind: "agent", name: "Scribe" }, 5_000);
    board.setCollapsed("c0", true);
  });
  board.commit();
  assertEquals(board.block("c0")?.edited, { kind: "agent", name: "Scribe", at: 5_000 });
  // A card the fold did not name keeps its own stamp, and a stamp from a clock gone backward
  // does not replace a later one.
  assertEquals(board.block("c1")?.edited, undefined);
  board.indexed(() => {
    board.noteFoldWriter({ kind: "person", name: "Cy" }, 2_000);
    board.setCollapsed("c1", true);
  });
  board.commit();
  assertEquals(board.block("c1")?.edited?.name, "Cy");
  assertThrows(() => board.noteFoldWriter({ kind: "person", name: "" }, -1), BoardError);
});

Deno.test("board folds: a card folded by a record exports whole, marked notoriousCollapsed", () => {
  const board = boardOf(3);
  board.indexed(() => {
    board.setCollapsed("c0", true);
    board.setCollapsed("c2", true);
  });
  board.commit();
  const exported = {
    name: "Board",
    blocks: [...replicaOf(board).blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const nodes: { id: string; height: number; notoriousCollapsed?: boolean }[] = JSON.parse(
    boardToJsonCanvas(exported),
  ).nodes;
  assertEquals(
    nodes.map((node) => [node.id, node.notoriousCollapsed === true, node.height]),
    [["c0", true, 240], ["c1", false, 240], ["c2", true, 240]],
  );
});

Deno.test("board folds: the history reader describes the cards a fold record changed", () => {
  const board = boardOf(6);
  board.indexed(() => {
    for (const id of idsBetween(0, 4)) board.setCollapsed(id, true);
  });
  board.commit("fold four");
  board.indexed(() => {
    for (const id of idsBetween(2, 5)) board.setCollapsed(id, false);
  });
  board.commit("unfold three");
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(100));
  reader.free();
  const folded = changes.find((change) => change.message === "fold four");
  const unfolded = changes.find((change) => change.message === "unfold three");
  assertEquals(
    [...(folded?.blocks ?? [])].map(([id, each]) => [id, each?.collapsed]).sort(),
    [["c0", true], ["c1", true], ["c2", true], ["c3", true]],
  );
  // Only the cards whose fold the change changed are described again.
  assertEquals(
    [...(unfolded?.blocks ?? [])].map(([id, each]) => [id, each?.collapsed]).sort(),
    [["c2", false], ["c3", false]],
  );
});

Deno.test("board folds: a thinned board's history opens at its cut with the folds then, and goes on", () => {
  const board = boardOf(4);
  board.indexed(() => {
    for (const id of idsBetween(0, 3)) board.setCollapsed(id, true);
  });
  board.commit("fold");
  // Cut after the fold, then unfold one card: the root change holds the folds at the cut, and the
  // change after it names only the card it unfolded.
  const cut = versionRecord(loroOf(board.document).oplogVersion());
  board.setCollapsed("c1", false);
  board.commit("unfold one");
  const reader = BoardHistoryReader.open(board.document.exportThinnedSnapshot(cut));
  const root = reader.rootChange();
  const rest = reader.read(10);
  reader.free();
  assertEquals(
    [...(root?.blocks ?? [])].map(([id, each]) => [id, each?.collapsed]).sort(),
    [["c0", true], ["c1", true], ["c2", true], ["c3", false]],
  );
  assertEquals(
    rest.flatMap((change) => [...change.blocks].map(([id, each]) => [id, each?.collapsed])),
    [["c1", false]],
  );
});
