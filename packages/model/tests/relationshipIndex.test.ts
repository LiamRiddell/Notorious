/**
 * @module
 * The relationship index (#1270): built from a board, kept up to date from the CRDT's diff of
 * each change, and always the same as one built from the board whole; aliases given once and
 * never to another block, kept through removals and through a rebuild; frames that go take their
 * blocks to the top, connectors whose block goes hide and come back with it. Hostile boards: ids
 * named like inherited properties, a block of an unknown kind, a connector to a point.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  boardChangesSince,
  boardVersion,
  type CrdtVersion,
  MAX_REMOVED_ENTRIES,
  RelationshipIndex,
  type RelationshipSource,
  versionNumber,
} from "@notorious/model";
import type { BlockView } from "@notorious/protocol";
import { aliasesOf, built, frame, shapeOf, sticky } from "./relationshipKit.ts";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * Reads what changed on `board` since `index` last read it into `index`, as the keeper does.
 */
function catchUp(index: RelationshipIndex, board: Board): boolean {
  const crdt = boardVersion(board.document);
  const changes = present(boardChangesSince(board.document, index.crdt), "changes");
  return index.apply(board, changes, versionNumber(crdt), crdt);
}

/**
 * A frame `f` holding stickies `a` and `b`, a sticky `c` outside, and connectors a to b and c
 * to a.
 */
function sample(): Board {
  const board = Board.create();
  frame(board, "f", "Partners");
  sticky(board, "a", "Ask partner contract", 0, "f");
  sticky(board, "b", "Sync conflicts", 200, "f");
  sticky(board, "c", "Order cache warmup", 400);
  board.addConnector("ab", "a", "b");
  board.addConnector("ca", "c", "a", "if no");
  board.commit("sample");
  return board;
}

Deno.test("relationship index: a build holds every block, connector and frame", () => {
  const index = built(sample());
  assertEquals(index.storedBlocks, 4);
  assertEquals(index.storedConnectors, 2);
  assertEquals(present(index.block("a")).parent, "f");
  assertEquals(present(index.block("c")).label, "Order cache warmup");
  assertEquals([...index.childrenOf("f")].sort(), ["a", "b"]);
  assertEquals(present(index.connector("ca")).label, "if no");
  assertEquals(index.graph.incomers("a"), ["c"]);
  assertEquals(index.graph.outgoers("a"), ["b"]);
  // Every alias is distinct, blocks and connectors alike.
  const aliases = [...aliasesOf(index).values()];
  assertEquals(new Set(aliases).size, aliases.length);
  assertEquals(index.answersSince, index.version);
});

Deno.test("relationship index: edits are read from the diff and match a build", () => {
  const board = sample();
  const index = built(board);
  const before = aliasesOf(index);
  board.setTitle("f", "Partners and vendors");
  board.insertText("c", 0, "Now: ");
  board.setParent("b", null);
  board.addConnector("bc", "b", "c");
  board.removeConnector("ab");
  board.moveBlock("a", 50, 60);
  board.commit("edits");
  assert(catchUp(index, board));
  assertEquals(shapeOf(index), shapeOf(built(board)));
  assertEquals(present(index.block("c")).label, "Now: Order cache warmup");
  assertEquals(present(index.block("b")).parent, null);
  // What stayed keeps its alias; the removed connector is remembered as removed.
  for (const id of ["a", "b", "c", "f"]) {
    assertEquals(present(index.block(id)).alias, before.get(id));
  }
  const removed = index.removedSince(0).map((entry) => entry.id);
  assertEquals(removed, ["ab"]);
  // Nothing changed reads nothing and says so.
  assertEquals(catchUp(index, board), false);
});

Deno.test("relationship index: stamps say what changed after a version", () => {
  const board = sample();
  const index = built(board);
  const start = index.version;
  board.moveBlock("c", 999, 999);
  board.commit("move");
  catchUp(index, board);
  const moved = present(index.block("c"));
  // A move changes the place only, not the label or frame.
  assertEquals(moved.changed, start);
  assert(moved.moved > start);
  board.setTitle("a", "Ask again");
  board.commit("title");
  catchUp(index, board);
  assert(present(index.block("a")).changed > moved.moved);
  assertEquals(present(index.block("b")).changed, start);
});

Deno.test("relationship index: a frame removed sends its blocks to the top", () => {
  const board = sample();
  const index = built(board);
  board.removeBlock("f");
  board.commit("remove frame");
  catchUp(index, board);
  assertEquals(present(index.block("a")).parent, null);
  assertEquals(present(index.block("b")).parent, null);
  assertEquals(index.block("f"), undefined);
  assertEquals(shapeOf(index), shapeOf(built(board)));
});

Deno.test("relationship index: a removed block's alias is never another block's", () => {
  const board = sample();
  const index = built(board);
  const alias = present(index.block("c")).alias;
  board.removeBlock("c");
  board.commit("remove");
  catchUp(index, board);
  // Its connector went with it.
  assertEquals(index.connector("ca"), undefined);
  sticky(board, "d", "New");
  board.commit("add");
  catchUp(index, board);
  assertNotEquals(present(index.block("d")).alias, alias);
  // The same block put back takes its own alias again.
  sticky(board, "c", "Back");
  board.commit("back");
  catchUp(index, board);
  assertEquals(present(index.block("c")).alias, alias);
});

Deno.test("relationship index: a build in place of another keeps every alias", () => {
  const board = sample();
  const first = built(board);
  board.removeBlock("c");
  sticky(board, "e", "Later");
  board.commit("edits");
  const crdt = boardVersion(board.document);
  const again = RelationshipIndex.build(BOARD, board, versionNumber(crdt), crdt, first);
  for (const id of ["a", "b", "f"]) {
    assertEquals(present(again.block(id)).alias, present(first.block(id)).alias);
  }
  const given = new Set([...aliasesOf(first).values()]);
  assert(!given.has(present(again.block("e")).alias));
  // The block that went is remembered as removed, so a later read can say so.
  assert(again.removedSince(0).some((entry) => entry.id === "c"));
  assertEquals(again.answersSince, again.version);
});

Deno.test("relationship index: a connector to a point is free, and one to a gone block hides", () => {
  const board = sample();
  board.addConnector("loose", "c", { x: 5, y: 5 });
  board.commit("free");
  const index = built(board);
  assertEquals(present(index.connector("loose")).state, "free");
  assertEquals(present(index.connector("loose")).alias, null);
  assertEquals(index.graph.edge("loose"), undefined);
  // A second writer removes c while the first draws to it: the line hides, then shows when c
  // comes back, with no change naming it.
  const other = Board.open(copy(board));
  other.removeBlock("c");
  other.commit("remove");
  board.addConnector("bc", "b", "c");
  board.commit("draw");
  board.document.import(other.document.exportSince(null));
  catchUp(index, board);
  assertEquals(present(index.connector("bc")).state, "hidden");
  assertEquals(shapeOf(index), shapeOf(built(board)));
  sticky(board, "c", "Back");
  board.commit("back");
  catchUp(index, board);
  assertEquals(present(index.connector("bc")).state, "link");
  assertEquals(shapeOf(index), shapeOf(built(board)));
});

/**
 * A document holding what `board` holds, as another device would.
 */
function copy(board: Board) {
  const document = Board.create().document;
  document.import(board.document.exportSnapshot());
  return document;
}

Deno.test("relationship index: the oldest removals are forgotten past the limit", () => {
  // A source of plain maps, so ten thousand blocks come and go without a board's cost.
  const views = new Map<string, BlockView>();
  const count = MAX_REMOVED_ENTRIES + 5;
  for (let i = 0; i < count; i++) views.set(`s${i}`, blockView(`s${i}`));
  const source: RelationshipSource = {
    block: (id) => views.get(id),
    connector: () => undefined,
    blocks: () => views,
    connectors: () => new Map(),
    connectorEnds: () => undefined,
    parentOf: () => null,
    hasBlock: (id) => views.has(id),
    blockIds: () => [...views.keys()],
    connectorIds: () => [],
  };
  const index = RelationshipIndex.build(BOARD, source, 1, { "1": 1 });
  const ids = [...views.keys()];
  views.clear();
  assert(index.apply(source, { blocks: ids, connectors: [] }, 2, { "1": 2 }));
  assertEquals(index.removedSince(0).length, MAX_REMOVED_ENTRIES);
  // The first five taken out are the ones forgotten.
  const remembered = new Set(index.removedSince(0).map((entry) => entry.id));
  assertEquals(ids.filter((id) => !remembered.has(id)).length, 5);
  // A read since a version before what was forgotten is answered whole.
  assertEquals(index.answersSince, 2);
});

/**
 * A sticky as a read gives it.
 */
function blockView(id: string): BlockView {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: id,
    parent: null,
    collapsed: false,
    style: {},
    z: "a0",
    locked: false,
    lockedBy: null,
  };
}

Deno.test("hostile: ids named like inherited properties are ordinary blocks and connectors", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    frame(board, "words", "Frame");
    for (const [i, word] of PROTOTYPE_WORDS.entries()) sticky(board, word, word, i * 200, "words");
    board.addConnector("__proto__", "toString", "valueOf");
    board.commit("words");
    const index = built(board);
    assertEquals(index.storedBlocks, PROTOTYPE_WORDS.length + 1);
    assertEquals(index.graph.outgoers("toString"), ["valueOf"]);
    board.removeBlock("valueOf");
    board.commit("remove");
    const crdt: CrdtVersion = boardVersion(board.document);
    index.apply(
      board,
      present(boardChangesSince(board.document, index.crdt)),
      versionNumber(crdt),
      crdt,
    );
    assertEquals(index.connector("__proto__"), undefined);
    assertEquals(shapeOf(index), shapeOf(built(board)));
  });
});
