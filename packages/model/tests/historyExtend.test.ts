/**
 * Taking a read history up again (`BoardHistoryReader.extend`, ADR-0143): a reader given the
 * board's history as it is later goes on with only the new changes, which read exactly as a
 * fresh reader reads them; a history that did not only grow (a change synced in before ones
 * already read, a thinned board, another board) is answered false and the reader is left as it
 * was; bytes that are not a board's history throw as `open` does.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  CrdtError,
  type HistoryChange,
  SchemaError,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const note = (id: string, text = "") => ({
  id,
  kind: "note" as const,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  text,
});

/**
 * Every change a fresh reader reads from `bytes`.
 */
function readAll(bytes: Uint8Array): HistoryChange[] {
  const reader = BoardHistoryReader.open(bytes);
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(1_000));
  reader.free();
  return changes;
}

/**
 * Every change `reader` has left to read.
 */
function readRest(reader: BoardHistoryReader): HistoryChange[] {
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(1_000));
  return changes;
}

/**
 * `board` thinned to keep its history only after its first `kept` changes.
 */
function thinnedAfter(board: Board, kept: number): Uint8Array {
  const version: Record<string, number> = {};
  for (const change of readAll(board.document.exportSnapshot()).slice(0, kept)) {
    version[change.peer] = Math.max(version[change.peer] ?? 0, change.counter + change.length);
  }
  return board.document.exportThinnedSnapshot(version);
}

/**
 * A board with `count` notes, each added as its own change.
 */
function boardOf(count: number): Board {
  const board = Board.create();
  for (let index = 0; index < count; index++) {
    board.addBlock(note(`n${index}`, `text ${index}`));
    board.commit(`add ${index}`);
  }
  return board;
}

Deno.test("history extend: a grown history reads on with only the new changes", () => {
  const board = boardOf(3);
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const first = readRest(reader);
  assertEquals(reader.position, first.length);
  board.moveBlock("n0", 40, 50);
  board.commit("move n0");
  board.insertText("n1", 0, "more ");
  board.addConnector("c1", "n1", "n2", "then");
  board.commit("type and join");
  const bytes = board.document.exportSnapshot();
  assert(reader.extend(bytes));
  assertEquals(reader.total, first.length + 2);
  const rest = readRest(reader);
  assertEquals(rest, readAll(bytes).slice(first.length), "as a fresh reader reads them");
  assertEquals(rest.map((change) => change.message), ["move n0", "type and join"]);
  reader.free();
});

Deno.test("history extend: a reader part way through goes on from where it stopped", () => {
  const board = boardOf(6);
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const head = reader.read(3);
  board.removeBlock("n2");
  board.commit("remove n2");
  const bytes = board.document.exportSnapshot();
  assert(reader.extend(bytes));
  assertEquals(reader.position, 3);
  assertEquals([...head, ...readRest(reader)], readAll(bytes));
  reader.free();
});

Deno.test("history extend: the same history again leaves nothing new to read", () => {
  const board = boardOf(2);
  const bytes = board.document.exportSnapshot();
  const reader = BoardHistoryReader.open(bytes);
  readRest(reader);
  assert(reader.extend(bytes));
  assert(reader.done);
  assertEquals(reader.read(10), []);
  reader.free();
});

Deno.test("history extend: a change synced in before ones already read is answered false", () => {
  // A second device forks early and makes one change while the first makes many; its change
  // sorts before the first device's later ones once merged.
  const first = boardOf(1);
  const document = CrdtDocument.create();
  document.import(first.document.exportSnapshot());
  const second = Board.open(document);
  second.addBlock(note("late"));
  second.commit("from the other device");
  for (let index = 0; index < 5; index++) {
    first.moveBlock("n0", index, index);
    first.commit(`move ${index}`);
  }
  const reader = BoardHistoryReader.open(first.document.exportSnapshot());
  const before = readRest(reader);
  first.document.import(second.document.exportSince(null));
  assertEquals(reader.extend(first.document.exportSnapshot()), false);
  // The reader is as it was: still done, at the same place.
  assertEquals([reader.done, reader.position, reader.total], [true, before.length, before.length]);
  reader.free();
});

Deno.test("hostile: another board, a thinned one, broken bytes and a freed reader", () => {
  const board = boardOf(3);
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  readRest(reader);
  assertEquals(reader.extend(boardOf(5).document.exportSnapshot()), false, "another board");
  assertEquals(reader.extend(thinnedAfter(board, 2)), false, "a thinned board");
  assertThrows(() => reader.extend(new Uint8Array([1, 2, 3])), CrdtError);
  assertThrows(() => reader.extend(new Uint8Array(0)), CrdtError);
  const notBoard = CrdtDocument.create();
  loroOf(notBoard).getMap("meta").set("kind", "tree");
  assertThrows(() => reader.extend(notBoard.exportSnapshot()), SchemaError);
  assert(reader.done, "still usable after each refusal");
  reader.free();
  assertThrows(() => reader.extend(board.document.exportSnapshot()), Error, "freed");
});

Deno.test("history extend: a thinned reader is never taken up again", () => {
  const board = boardOf(4);
  const reader = BoardHistoryReader.open(thinnedAfter(board, 2));
  readRest(reader);
  board.addBlock(note("after"));
  board.commit("after the cut");
  assertEquals(reader.extend(board.document.exportSnapshot()), false);
  reader.free();
});
