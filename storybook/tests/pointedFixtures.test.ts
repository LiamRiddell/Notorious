/**
 * @module
 * The generated board with pointed blocks (#1723): every fiftieth block is a table that points at
 * its dataset with a well-formed asset id, none has results, the rest are as generated, and a
 * count that is hostile still makes a whole board.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import { CONTENT_ASSET_PATTERN } from "@notorious/protocol/contentPointer";
import { generatedBoard, MAX_GENERATED_BLOCKS } from "../harness/fixtures/baseBoards.ts";
import { POINTED_EVERY, pointedGeneratedBoard } from "../harness/pointedFixtures.ts";

Deno.test("pointed fixtures: 10,000 blocks hold 200 tables that each point at a dataset", () => {
  const board = pointedGeneratedBoard(MAX_GENERATED_BLOCKS);
  const pointed = board.blocks.filter((block) => block.content !== undefined);
  assertEquals(board.blocks.length, MAX_GENERATED_BLOCKS);
  assertEquals(pointed.length, MAX_GENERATED_BLOCKS / POINTED_EVERY);
  assert(
    pointed.every((block) => block.kind === "table" && block.w === 320 && block.h === 240),
  );
  const assets = pointed.map((block) => block.content?.asset ?? "");
  assert(
    assets.every((asset) => CONTENT_ASSET_PATTERN.test(asset)),
    "each asset is an id",
  );
  assertEquals(
    new Set(assets).size,
    assets.length,
    "each points at its own document",
  );
});

Deno.test("pointed fixtures: a pointed table keeps its place and the board keeps its other blocks", () => {
  const plain = generatedBoard(500);
  const board = pointedGeneratedBoard(500);
  board.blocks.forEach((block, index) => {
    const before = plain.blocks[index];
    assertEquals([block.id, block.x, block.y], [
      before?.id,
      before?.x,
      before?.y,
    ]);
    if (block.content === undefined) assertEquals(block, before);
  });
  const ids = new Set(board.blocks.map((block) => block.id));
  assert(board.results.every((result) => ids.has(result.block)));
  const pointedIds = new Set(
    board.blocks.filter((block) => block.content !== undefined).map((block) => block.id),
  );
  assert(
    board.results.every((result) => !pointedIds.has(result.block)),
    "no results for tables",
  );
});

Deno.test("pointed fixtures: a count that is hostile still makes a whole board", () => {
  for (const value of [...NUMERIC_EDGES, ...VALUE_EDGES]) {
    const board = pointedGeneratedBoard(value);
    assert(
      board.blocks.length >= 0 && board.blocks.length <= MAX_GENERATED_BLOCKS,
    );
  }
  assertEquals(pointedGeneratedBoard(0).blocks, []);
});
