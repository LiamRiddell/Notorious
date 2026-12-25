import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  Board,
  boardChangesSince,
  boardVersion,
  changesSincePoint,
  CrdtDocument,
  type PlacedOperation,
  type SincePoint,
} from "../module.ts";
import { blockDefinition } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import { everyKind } from "./kindSamples.ts";

type Read = Exclude<SincePoint, string>;

/**
 * A board of three notes joined by one line, and its point.
 */
function sampleBoard(): Board {
  const board = Board.create();
  for (const [index, id] of ["a", "b", "c"].entries()) addNote(board, id, index * 300);
  board.addConnector("l", "a", "b", "leads to");
  board.commit("sample");
  return board;
}

function addNote(board: Board, id: string, x = 0): void {
  board.addBlock({ id, kind: "note", x, y: 0, w: 200, h: 100, text: `text of ${id}` });
}

/**
 * The same board on another device, writing as another peer.
 */
function deviceOf(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSnapshot());
  return Board.open(document);
}

/**
 * Gives `to` every change of `from`.
 */
function sync(from: Board, to: Board): void {
  to.document.import(from.document.exportSnapshot());
}

/**
 * The reading since `point`, which must be one.
 */
function read(
  board: Board,
  point: readonly string[],
  until: readonly string[] | null = null,
): Read {
  const answer = changesSincePoint(board.document, point, until);
  if (typeof answer === "string") throw new TypeError(`answered ${answer}`);
  return answer;
}

/**
 * What a reading did to each item, as `item part` lines, a removal marked with a minus.
 */
function done({ changes }: Read): string[] {
  const text = ({ of, item, part, deleted }: PlacedOperation) =>
    `${of} ${item} ${part}${deleted ? " -" : ""}`;
  return [...new Set(changes.flatMap(({ operations }) => operations.map(text)))].sort();
}

Deno.test("changesSincePoint: a move, a resize, typing, a line and a removal are each placed", () => {
  const board = sampleBoard();
  const point = board.document.frontiers();
  board.moveBlock("a", 40, 50);
  board.commit("move");
  board.insertText("b", 0, "typed ");
  board.commit("type");
  board.removeConnector("l");
  board.addConnector("m", "b", "c", "");
  board.commit("lines");
  board.removeBlock("c");
  board.commit("remove");
  const answer = read(board, point);
  assertEquals(answer.changes.map(({ message }) => message), ["move", "type", "lines", "remove"]);
  assertEquals(answer.changes[0]?.operations, [
    { of: "block", item: "a", part: "place", deleted: false },
  ]);
  assertEquals(answer.changes[1]?.operations, [
    { of: "block", item: "b", part: "other", deleted: false },
  ]);
  assertEquals([...answer.blocks], [["c", { before: true, after: false }]]);
  assertEquals(answer.connectors.get("l"), { before: true, after: false });
  assertEquals(answer.unplaced, 0);
  // The point itself is not since the point.
  assertEquals(read(board, board.document.frontiers()).changes, []);
});

Deno.test("changesSincePoint: an item is there or not at each end, whatever happened between", () => {
  const board = sampleBoard();
  const point = board.document.frontiers();
  addNote(board, "new");
  addNote(board, "brief");
  board.commit("add");
  board.removeBlock("brief");
  board.removeBlock("a");
  board.commit("remove");
  addNote(board, "a");
  board.commit("back");
  const { blocks } = read(board, point);
  assertEquals(blocks.size, 3);
  assertEquals(blocks.get("new"), { before: false, after: true });
  assertEquals(blocks.get("brief"), { before: false, after: false });
  assertEquals(blocks.get("a"), { before: true, after: true });
});

Deno.test("changesSincePoint: a stamp is no operation, and a move with one is only a move", () => {
  const board = sampleBoard();
  const point = board.document.frontiers();
  const stamp = board.stamper({ kind: "agent", name: "Research" }, 1_700_000_000_000);
  stamp("a", false);
  board.commit("stamp only");
  board.moveBlock("b", 5, 5);
  stamp("b", false);
  board.commit("move");
  const answer = read(board, point);
  assertEquals(answer.changes.map(({ operations }) => operations.length), [0, 1]);
  assertEquals(done(answer), ["block b place"]);
});

Deno.test("changesSincePoint: text typed in a block removed after is still that block's", () => {
  const board = sampleBoard();
  const point = board.document.frontiers();
  board.insertText("a", 0, "last words ");
  board.commit("type");
  board.removeBlock("a");
  board.commit("remove");
  const answer = read(deviceOf(board), point);
  assertEquals(answer.changes[0]?.operations, [
    { of: "block", item: "a", part: "other", deleted: false },
  ]);
  assertEquals(answer.unplaced, 0);
});

Deno.test("changesSincePoint: a change made before the point on another device is read once it arrives", () => {
  const board = sampleBoard();
  const offline = deviceOf(board);
  offline.moveBlock("c", 900, 900);
  offline.commit("offline");
  for (let index = 0; index < 20; index++) {
    board.moveBlock("a", index, index);
    board.commit(`here ${index}`);
  }
  const point = board.document.frontiers();
  sync(offline, board);
  assertEquals(done(read(board, point)), ["block c place"]);
});

Deno.test("changesSincePoint: a late removal that lost to a newer write leaves the block there", () => {
  const board = sampleBoard();
  const offline = deviceOf(board);
  offline.removeBlock("a");
  offline.commit("offline removal");
  board.removeBlock("a");
  board.commit("remove");
  addNote(board, "a");
  board.commit("undo");
  const point = board.document.frontiers();
  sync(offline, board);
  assert(board.block("a") !== undefined, "the newer write won");
  assertEquals(read(board, point).blocks.get("a"), { before: true, after: true });
  // The same answer for a later page, after the board took the block away.
  const until = board.document.frontiers();
  board.removeBlock("a");
  board.commit("remove again");
  assertEquals(read(board, point, until).blocks.get("a"), { before: true, after: true });
  assertEquals(read(board, point).blocks.get("a"), { before: true, after: false });
});

Deno.test("changesSincePoint: a removal by a device that never saw the block put back is not missed", () => {
  const board = sampleBoard();
  board.removeBlock("a");
  board.commit("remove");
  const other = deviceOf(board);
  addNote(board, "a");
  board.commit("undo here");
  const point = board.document.frontiers();
  addNote(other, "a");
  other.commit("undo there");
  other.removeBlock("a");
  other.commit("remove there");
  sync(other, board);
  assertEquals(board.block("a"), undefined);
  assertEquals(read(board, point).blocks.get("a"), { before: true, after: false });
});

Deno.test("changesSincePoint: a removal of a block already gone at the point changes nothing", () => {
  const board = sampleBoard();
  const other = deviceOf(board);
  board.removeBlock("a");
  board.commit("remove here");
  const point = board.document.frontiers();
  other.removeBlock("a");
  other.commit("remove there");
  sync(other, board);
  assertEquals(read(board, point).blocks.get("a"), { before: false, after: false });
});

Deno.test("changesSincePoint: a reading stops at the end it is given", () => {
  const board = sampleBoard();
  const point = board.document.frontiers();
  board.moveBlock("a", 1, 1);
  board.commit("first");
  const until = board.document.frontiers();
  board.moveBlock("b", 2, 2);
  board.commit("second");
  assertEquals(done(read(board, point, until)), ["block a place"]);
  assertEquals(done(read(board, until)), ["block b place"]);
  // An end from before the point is not an end of the same reading.
  assertEquals(changesSincePoint(board.document, until, point), "unknown");
});

Deno.test("changesSincePoint: a point the board does not hold is unknown, never an empty answer", async () => {
  const board = sampleBoard();
  const ahead = deviceOf(board);
  ahead.moveBlock("a", 1, 1);
  ahead.commit("ahead");
  const [head = ""] = board.document.frontiers();
  const [counter = "", peer = ""] = head.split("@");
  const strange = [
    ...ahead.document.frontiers(),
    ...sampleBoard().document.frontiers(),
    `${Number(counter) + 1}@${peer}`,
    `9999999999@${peer}`,
    "0@18446744073709551615",
    "0@99999999999999999999",
    "",
    "@",
    ...PROTOTYPE_WORDS,
  ];
  await expectPrototypeUntouched(() => {
    for (const point of strange) {
      assertEquals(changesSincePoint(board.document, [point], null), "unknown", point);
      assertEquals(changesSincePoint(board.document, [head], [point]), "unknown", point);
    }
  });
});

Deno.test("changesSincePoint: on a thinned board, a point below its cut is older and one after reads", () => {
  const board = sampleBoard();
  const early = board.document.frontiers();
  board.removeBlock("a");
  board.commit("remove");
  const cut = boardVersion(board.document);
  const atCut = board.document.frontiers();
  board.moveBlock("b", 7, 7);
  board.insertText("c", 0, "after ");
  board.commit("after");
  const document = CrdtDocument.create();
  document.import(board.document.exportThinnedSnapshot(cut));
  const thinned = Board.open(document);
  assertEquals(changesSincePoint(document, early, null), "older");
  assertEquals(done(read(thinned, atCut)), ["block b place", "block c other"]);
});

Deno.test("changesSincePoint: on a thinned board, an edit whose block can't be named is counted", () => {
  const board = sampleBoard();
  const atCut = board.document.frontiers();
  const cut = boardVersion(board.document);
  board.insertText("a", 0, "typed ");
  board.commit("type");
  board.removeBlock("a");
  board.commit("remove");
  const document = CrdtDocument.create();
  document.import(board.document.exportThinnedSnapshot(cut));
  const answer = read(Board.open(document), atCut);
  assertEquals(answer.unplaced, 1);
  assertEquals(answer.blocks.get("a"), { before: true, after: false });
});

Deno.test("changesSincePoint: 10,001 changed places are all read, and the refresh reader's limit stays", () => {
  const board = Board.create();
  const count = 10_001;
  for (let index = 0; index < count; index++) {
    board.addBlock({ id: `n${index}`, kind: "note", x: index, y: 0, w: 20, h: 10, text: "" });
  }
  board.commit("blocks");
  const point = board.document.frontiers();
  const version = boardVersion(board.document);
  const stamp = board.stamper({ kind: "agent", name: "Research" }, 1_700_000_000_000);
  for (let index = 0; index < count; index++) {
    board.moveBlock(`n${index}`, index, 50);
    stamp(`n${index}`, false);
  }
  board.commit("move all");
  const answer = read(board, point);
  assertEquals(answer.changes.reduce((sum, { operations }) => sum + operations.length, 0), count);
  assertEquals(done(answer).length, count);
  assertEquals(boardChangesSince(board.document, version), null);
});

Deno.test("changesSincePoint: a block named after an inherited property is only an id", async () => {
  await expectPrototypeUntouched(() => {
    const board = sampleBoard();
    const point = board.document.frontiers();
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const id of ids) addNote(board, id);
    board.commit("hostile");
    const answer = read(board, point);
    for (const id of ids) {
      assertEquals(present(answer.blocks.get(id)), { before: false, after: true }, id);
    }
  });
});

Deno.test("changesSincePoint: no kind of block keeps a field of its own under a stamp's name", () => {
  // The reader leaves out writes under these keys, so a kind's own field there would be hidden.
  const board = Board.create();
  for (const { created: _created, z: _z, parent: _parent, ...block } of everyKind()) {
    board.addBlock(block);
  }
  board.commit("one of every kind");
  const blocks = loroOf(board.document).getMap("blocks");
  for (const { id, kind } of everyKind()) {
    const stored = blocks.get(id);
    assert(stored instanceof LoroMap, kind);
    const stamps = stored.keys().filter((key) => ["created", "edited", "author"].includes(key));
    assertEquals(stamps, [], kind);
    if (kind !== "sticky") assert(blockDefinition(kind)?.fields.author !== true, kind);
  }
});
