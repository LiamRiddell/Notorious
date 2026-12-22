/**
 * @module
 * A block drawn as a placeholder keeps every byte (#1561, ADR-0357). While its plugin is off the
 * page can only move, lock or delete the block, so these are the edits that reach it: a move keeps
 * every field it does not set, unknown ones included; a replica with the plugin on that edits the
 * block while this one only moves it ends with both replicas agreeing and both changes kept; and
 * a hostile field name is kept as data. The model has no plugins, so nothing here names one.
 */
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board holding one frame, `t1`, with a field this build does not know.
 */
function boardWithDiagram(): Board {
  const board = Board.create();
  board.addBlock({ id: "t1", kind: "frame", x: 10, y: 20, w: 480, h: 220, title: "Trip" });
  board.commit("a frame");
  const stored = loroOf(board.document).getMap("blocks").get("t1");
  assert(stored instanceof LoroMap);
  stored.set("diagram.future", "kept");
  board.commit("a later version's field");
  return board;
}

/**
 * What a block's map holds, as plain data.
 */
function storedOf(board: Board, id: string): Record<string, unknown> {
  const stored = loroOf(board.document).getMap("blocks").get(id);
  assert(stored instanceof LoroMap, `${id} is kept`);
  const json: unknown = stored.toJSON();
  assert(typeof json === "object" && json !== null && !Array.isArray(json));
  return Object.fromEntries(Object.entries(json));
}

/**
 * A second replica of `board`'s document.
 */
function replicaOf(board: Board): Board {
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  return Board.open(document);
}

/**
 * Sends each replica's changes to the other.
 */
function exchange(one: Board, other: Board): void {
  const toOther = one.document.exportSince(other.document.version());
  const toOne = other.document.exportSince(one.document.version());
  other.document.import(toOther);
  one.document.import(toOne);
}

Deno.test("a placeholder's move keeps every field it does not set, unknown ones included", () => {
  const board = boardWithDiagram();
  const before = storedOf(board, "t1");
  board.moveBlock("t1", 300, 400);
  board.commit("move the placeholder");
  const after = storedOf(board, "t1");
  // The move writes `boxes` alone (ADR-0414 section 1): the block's own map is as it was.
  assertEquals(after, before);
  assertEquals(loroOf(board.document).getMap("boxes").get("t1"), [300, 400]);
  assertEquals(after["diagram.future"], "kept");
});

Deno.test("a replica with the plugin on edits the block while this one moves it, and both agree", () => {
  const off = boardWithDiagram();
  const on = replicaOf(off);
  on.setTitle("t1", "Trip to Lisbon");
  on.commit("the plugin is on there");
  off.moveBlock("t1", 900, 50);
  off.commit("the placeholder moved here");
  exchange(off, on);
  assertEquals(storedOf(off, "t1"), storedOf(on, "t1"), "both replicas hold the same block");
  assertEquals(off.block("t1")?.title, "Trip to Lisbon");
  assertEquals([on.block("t1")?.x, on.block("t1")?.y], [900, 50]);
  assertEquals(storedOf(on, "t1")["diagram.future"], "kept");
});

Deno.test("hostile field names on a placeholder's block are kept as data through a move", () => {
  const board = boardWithDiagram();
  const stored = loroOf(board.document).getMap("blocks").get("t1");
  assert(stored instanceof LoroMap);
  for (const word of PROTOTYPE_WORDS) stored.set(`x-${word}`, "<script>alert(1)</script>");
  board.commit("hostile fields");
  const before = storedOf(board, "t1");
  board.moveBlock("t1", 1, 2);
  board.commit("move");
  const after = storedOf(board, "t1");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(after[`x-${word}`], "<script>alert(1)</script>", word);
  }
  assertEquals(after, before);
  assertEquals(Object.getPrototypeOf({}), Object.prototype, "no prototype was touched");
});
