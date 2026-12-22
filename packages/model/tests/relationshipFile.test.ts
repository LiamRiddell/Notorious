/**
 * @module
 * A board's saved relationship index (#1270): it reads back as it was written, and anything that
 * is not a whole file of this format for this board and board schema reads as none, so the index
 * is built again: another format, schema or board, a header or entries that do not read, entries
 * whose length or hash differ from the header's, an id or alias held twice, bytes that are not
 * UTF-8, a file cut short and one past the size limit. The keeper loads a good file, catches it up
 * and builds again, keeping aliases, from one that does not match the board.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, VALUE_EDGES } from "#test-kit";
import {
  BOARD_SCHEMA,
  decodeRelationships,
  encodeRelationships,
  fnvHash,
  MAX_RELATIONSHIP_FILE_BYTES,
  RelationshipKeeper,
} from "@notorious/model";
import { Board } from "@notorious/model";
import { aliasesOf, built, frame, shapeOf, sticky } from "./relationshipKit.ts";

const BOARD = "01JB8Q00000000000000000FWX";
const OTHER = "01JB8Q00000000000000000FWY";

/**
 * A small board with a frame, two stickies and a connector between them.
 */
function sample(): Board {
  const board = Board.create();
  frame(board, "f", "Partners");
  sticky(board, "a", "Ask", 0, "f");
  sticky(board, "b", "Build", 100);
  board.addConnector("ab", "a", "b", "then");
  board.commit("sample");
  return board;
}

/**
 * The bytes of a file whose two lines are `header` and `entries`, hashed as written.
 */
function fileOf(header: Record<string, unknown>, entries: string): Uint8Array {
  const body = new TextEncoder().encode(entries);
  const head = { ...header, length: body.length, hash: fnvHash(body) };
  return new TextEncoder().encode(`${JSON.stringify(head)}\n${entries}`);
}

/**
 * The two lines of a good file of `board`, as text.
 */
function linesOf(board: Board): { header: Record<string, unknown>; entries: string } {
  const text = new TextDecoder().decode(
    encodeRelationships(built(board, BOARD).state(), BOARD_SCHEMA),
  );
  const at = text.indexOf("\n");
  const header: unknown = JSON.parse(text.slice(0, at));
  assert(typeof header === "object" && header !== null);
  return { header: Object.fromEntries(Object.entries(header)), entries: text.slice(at + 1) };
}

Deno.test("relationship file: what is written reads back as it was", () => {
  const index = built(sample(), BOARD);
  const bytes = encodeRelationships(index.state(), BOARD_SCHEMA);
  assertEquals(decodeRelationships(bytes, BOARD, BOARD_SCHEMA), index.state());
});

Deno.test("relationship file: labels of the longest characters read back", () => {
  // A label is cut at 120 characters, and a character past the first plane is two code units.
  const board = sample();
  board.setTitle("a", "𐍈".repeat(200));
  board.addConnector("ba", "b", "a", "𝔸".repeat(200));
  board.commit("wide");
  const index = built(board, BOARD);
  assertEquals([...present(index.block("a")).label].length, 120);
  const bytes = encodeRelationships(index.state(), BOARD_SCHEMA);
  assertEquals(decodeRelationships(bytes, BOARD, BOARD_SCHEMA), index.state());
});

Deno.test("relationship file: another board, schema or format reads as none", () => {
  const bytes = encodeRelationships(built(sample(), BOARD).state(), BOARD_SCHEMA);
  assertEquals(decodeRelationships(bytes, OTHER, BOARD_SCHEMA), null);
  assertEquals(decodeRelationships(bytes, BOARD, BOARD_SCHEMA + 1), null);
  const { header, entries } = linesOf(sample());
  assertEquals(
    decodeRelationships(fileOf({ ...header, format: 2 }, entries), BOARD, BOARD_SCHEMA),
    null,
  );
  assert(decodeRelationships(fileOf(header, entries), BOARD, BOARD_SCHEMA) !== null);
});

Deno.test("hostile: a damaged header or entries read as none", () => {
  const good = encodeRelationships(built(sample(), BOARD).state(), BOARD_SCHEMA);
  const { header, entries } = linesOf(sample());
  const damaged = [
    good.subarray(0, good.length - 1),
    new Uint8Array([...good.subarray(0, good.length - 2), 0x7d, 0x7d]),
    new TextEncoder().encode("no newline at all"),
    new Uint8Array([0xff, 0xfe, 0x0a, 0x7b, 0x7d]),
    fileOf({ ...header, version: -1 }, entries),
    fileOf({ ...header, crdt: { "peer-x": 1 } }, entries),
    fileOf({ ...header, extra: true }, entries),
    fileOf(header, entries.replace('"Ask"', '"Ask"x')),
    fileOf(header, entries.replace(/"alias":"[a-z0-9]+"/, '"alias":"end"')),
    fileOf(header, entries.replace(/"alias":"[a-z0-9]+"/, '"alias":"__proto__"')),
    fileOf(header, entries.replace('"kind":"sticky"', '"kind":"<script>"')),
    new Uint8Array(0),
  ];
  for (const [i, bytes] of damaged.entries()) {
    assertEquals(decodeRelationships(bytes, BOARD, BOARD_SCHEMA), null, `case ${i}`);
  }
  // A hash that matches entries that say something else is still the header's to check.
  const length = { ...header, length: 1 };
  const text = new TextEncoder().encode(`${JSON.stringify(length)}\n${entries}`);
  assertEquals(decodeRelationships(text, BOARD, BOARD_SCHEMA), null);
});

Deno.test("hostile: an id or alias held twice reads as none", () => {
  const { header, entries } = linesOf(sample());
  const parsed: unknown = JSON.parse(entries);
  assert(typeof parsed === "object" && parsed !== null);
  const blocks: unknown = Reflect.get(parsed, "blocks");
  assert(Array.isArray(blocks));
  const twice = JSON.stringify({ ...parsed, blocks: [...blocks, blocks[0]] });
  assertEquals(decodeRelationships(fileOf(header, twice), BOARD, BOARD_SCHEMA), null);
  const first: unknown = blocks[0];
  const second: unknown = blocks[1];
  assert(
    typeof first === "object" && first !== null && typeof second === "object" && second !== null,
  );
  const sameAlias = { ...second, alias: Reflect.get(first, "alias") };
  const shared = JSON.stringify({ ...parsed, blocks: [first, sameAlias, ...blocks.slice(2)] });
  assertEquals(decodeRelationships(fileOf(header, shared), BOARD, BOARD_SCHEMA), null);
});

Deno.test("hostile: values of every kind and a file past the limit read as none", () => {
  for (const value of VALUE_EDGES) {
    // A value JSON cannot write (a big integer, a function) is written as its own text.
    const json = typeof value === "bigint" ? `${value}` : JSON.stringify(value) ?? "x";
    const text = new TextEncoder().encode(`${json}\n{}`);
    assertEquals(decodeRelationships(text, BOARD, BOARD_SCHEMA), null);
  }
  const huge = new Uint8Array(MAX_RELATIONSHIP_FILE_BYTES + 1);
  assertEquals(decodeRelationships(huge, BOARD, BOARD_SCHEMA), null);
});

Deno.test("relationship keeper: a saved file loads, caught up with what changed since", () => {
  const board = sample();
  const saved = keeperSave(board);
  sticky(board, "c", "Check", 200);
  board.setTitle("f", "Partners and vendors");
  board.commit("since");
  const keeper = new RelationshipKeeper(BOARD, board, saved);
  const index = keeper.index();
  assertEquals(keeper.origin, "loaded");
  assertEquals(shapeOf(index), shapeOf(built(board, BOARD)));
  assert(keeper.unsaved);
});

/**
 * The bytes a keeper of `board` saves once it has built its index.
 */
function keeperSave(board: Board): Uint8Array {
  const keeper = new RelationshipKeeper(BOARD, board);
  keeper.index();
  return present(keeper.takeSave());
}

Deno.test("relationship keeper: a file that does not match the board is built again", () => {
  const board = sample();
  const saved = keeperSave(board);
  const first = new RelationshipKeeper(BOARD, board, saved);
  const aliases = aliasesOf(first.index());
  // Another board under the same id: the history does not hold the file's version.
  const other = sample();
  const keeper = new RelationshipKeeper(BOARD, other, saved);
  assertEquals(shapeOf(keeper.index()), shapeOf(built(other, BOARD)));
  assertEquals(keeper.origin, "built");
  // Built again from a file that read, every block keeps its alias.
  assertEquals(aliasesOf(keeper.index()), aliases);
  // A file of another board is not read at all.
  const stranger = new RelationshipKeeper(OTHER, board, saved);
  stranger.index();
  assertEquals(stranger.origin, "built");
});

Deno.test("relationship keeper: an index no one read stays unmade, and saves once per change", () => {
  const board = sample();
  const keeper = new RelationshipKeeper(BOARD, board);
  assertEquals(keeper.changed(), false);
  assertEquals(keeper.origin, "none");
  assertEquals(keeper.takeSave(), null);
  keeper.index();
  assert(keeper.takeSave() !== null);
  assertEquals(keeper.takeSave(), null);
  board.setTitle("a", "Asked");
  board.commit("title");
  assert(keeper.changed());
  assert(keeper.takeSave() !== null);
  assertEquals(keeper.changed(), false);
});
