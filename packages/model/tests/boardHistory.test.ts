import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  Board,
  BoardHistoryReader,
  CrdtDocument,
  CrdtError,
  type HistoryChange,
  SchemaError,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const FACE = String.fromCodePoint(0x1f600);
const CYRILLIC_A = String.fromCodePoint(0x430);

function readAll(board: Board, slice = 1_000): HistoryChange[] {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const changes: HistoryChange[] = [];
  while (!reader.done) changes.push(...reader.read(slice));
  reader.free();
  return changes;
}

const note = (id: string, text = "") => ({
  id,
  kind: "note" as const,
  x: 0,
  y: 0,
  w: 10,
  h: 10,
  text,
});

Deno.test("history reader: each change in order, with what it touched", () => {
  // Five edits after the board's creation, each its own change.
  const board = Board.create();
  board.addBlock(note("a", "one"));
  board.commit("add a");
  board.moveBlock("a", 5, 6);
  board.commit("move a");
  board.insertText("a", 3, " two");
  board.commit("type in a");
  board.addBlock(note("b"));
  board.addConnector("c1", "a", "b", "then");
  board.commit("add b");
  board.removeBlock("a");
  board.commit("remove a");

  const changes = readAll(board);
  assertEquals(changes.map((change) => change.message), [
    "board.created",
    "add a",
    "move a",
    "type in a",
    "add b",
    "remove a",
  ]);
  assertEquals(changes[0]?.blocks.size, 0);
  assertEquals(changes[1]?.blocks.get("a")?.x, 0);
  assertEquals(changes[1]?.texts.get("a"), "one");
  assertEquals(changes[2]?.blocks.get("a")?.x, 5);
  assertEquals(changes[2]?.texts.has("a"), false, "a move does not copy the text");
  assertEquals(changes[3]?.texts.get("a"), "one two");
  assertEquals(changes[4]?.connectors.get("c1")?.label, "then");
  assertEquals(changes[5]?.blocks.get("a"), null);
  assertEquals(changes[5]?.connectors.get("c1"), null, "removing a block removes its connector");
  assert(changes.every((change) => change.time > 0), "times are recorded");
});

Deno.test("history reader: reads in slices give the same changes as one read", () => {
  const board = Board.create();
  for (let i = 0; i < 30; i++) {
    board.addBlock(note(`n${i}`, `text ${i}`));
    board.commit(`add ${i}`);
  }
  assertEquals(readAll(board, 7), readAll(board));
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  assertEquals(reader.total, 31);
  assertEquals(reader.read(0), []);
  assertEquals(reader.read(5).length, 5);
  reader.free();
  reader.free();
  assertThrows(() => reader.read(1), Error, "freed");
});

Deno.test("history reader: text with surrogate pairs and edge text reads back exactly", () => {
  const board = Board.create();
  board.addBlock(note("t", `a${FACE}b`));
  board.commit("add");
  board.insertText("t", 1, `${CYRILLIC_A}dmin <script>`);
  board.commit("insert");
  board.deleteText("t", 0, 1);
  board.commit("delete");
  for (const edge of TEXT_EDGES.slice(0, 13)) {
    board.insertText("t", 0, edge);
    board.commit("edge");
  }
  const changes = readAll(board);
  const texts = changes.flatMap((change) => [...change.texts.values()]);
  assertEquals(texts.at(-1), board.block("t")?.text);
  assertEquals(texts[1], `a${CYRILLIC_A}dmin <script>${FACE}b`);
});

Deno.test("history reader: concurrent writers merge to the board's own final state", () => {
  // Two writers edit one block apart and merge now and then, as synced devices do.
  const first = Board.create();
  first.addBlock(note("shared", "base"));
  first.commit("base");
  const secondDocument = CrdtDocument.create();
  secondDocument.import(first.document.exportSnapshot());
  const second = Board.open(secondDocument);
  for (let i = 0; i < 20; i++) {
    first.moveBlock("shared", i, i);
    first.commit(`first ${i}`);
    second.insertText("shared", 0, `${i}`);
    second.commit(`second ${i}`);
    if (i % 5 === 0) {
      first.document.import(second.document.exportSince(null));
      second.document.import(first.document.exportSince(null));
    }
  }
  first.document.import(second.document.exportSince(null));
  const changes = readAll(first);
  let last: HistoryChange["blocks"] extends ReadonlyMap<string, infer T> ? T : never = null;
  let text = "";
  for (const change of changes) {
    last = change.blocks.get("shared") ?? last;
    text = change.texts.get("shared") ?? text;
  }
  const expected = first.block("shared");
  assertEquals(last?.x, expected?.x);
  assertEquals(text, expected?.text);
});

Deno.test("history reader: blocks of an unknown kind and odd ids read as absent", () => {
  const board = Board.create();
  const loro = loroOf(board.document);
  const blocks = loro.getMap("blocks");
  for (const word of [...PROTOTYPE_WORDS, "has space", "x".repeat(65)]) {
    blocks.set(word, "not a map");
  }
  board.commit("hostile");
  const changes = readAll(board);
  const touched = changes[1]?.blocks;
  assert(touched !== undefined);
  for (const [id, value] of touched) {
    assert(/^[A-Za-z0-9_-]{1,64}$/.test(id));
    assertEquals(value, null);
  }
  assertEquals(touched.has("has space"), false);
});

Deno.test("history reader: refuses bytes that are not a board's history", () => {
  assertThrows(() => BoardHistoryReader.open(new Uint8Array([1, 2, 3])), CrdtError);
  assertThrows(() => BoardHistoryReader.open(new Uint8Array(0)), CrdtError);
  const notBoard = CrdtDocument.create();
  loroOf(notBoard).getMap("meta").set("kind", "tree");
  assertThrows(() => BoardHistoryReader.open(notBoard.exportSnapshot()), SchemaError);
  const newer = Board.create();
  loroOf(newer.document).getMap("meta").set("schema", 999);
  newer.commit();
  assertThrows(() => BoardHistoryReader.open(newer.document.exportSnapshot()), SchemaError);
});

Deno.test("history reader: a style change touches its block, and each change has the style then", () => {
  const board = Board.create();
  board.addBlock(note("a"));
  board.commit("add a");
  board.setStyle("a", { fill: "pink" });
  board.commit("style a");
  board.setStyle("a", { border: "blue", fill: null });
  board.commit("style a again");
  const changes = readAll(board).slice(-3);
  assertEquals(changes.map((change) => change.blocks.get("a")?.style), [
    {},
    { fill: "pink" },
    { border: "blue" },
  ]);
  // A style change leaves the text alone, so it is not sent again.
  assertEquals(changes[1]?.texts.size, 0);
});

Deno.test("history reader: each change names its writer and its operations, without gaps", () => {
  const board = Board.create(CrdtDocument.create());
  board.addBlock(note("a", "one"));
  board.commit("first");
  board.moveBlock("a", 5, 5);
  board.commit("second");
  const changes = readAll(board);
  const peer = changes[0]?.peer ?? "";
  assert(/^[0-9]+$/.test(peer), `peer ${peer} is a decimal id`);
  // One writer's changes follow on: each starts where the one before it ended.
  let next = 0;
  for (const change of changes) {
    assertEquals(change.peer, peer);
    assertEquals(change.counter, next);
    assert(change.length > 0);
    next = change.counter + change.length;
  }
  const version = loroOf(board.document).oplogVersion().toJSON();
  assertEquals([...version].map(([writer, count]) => [String(writer), count]), [[peer, next]]);
});
