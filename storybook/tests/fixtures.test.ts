/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, present, VALUE_EDGES } from "#test-kit";
import { overlaps } from "@notorious/canvas";
import {
  generatedBoard,
  generatedCount,
  generatedId,
  MAX_GENERATED_BLOCKS,
  smallBoard,
} from "../harness/fixtures/baseBoards.ts";

Deno.test("fixtures: the small board is a frame holding its notes and stickies", () => {
  const board = smallBoard();
  const ids = board.blocks.map((block) => block.id);
  assertEquals(new Set(ids).size, ids.length);
  const frame = present(board.blocks.find((block) => block.kind === "frame"));
  assertEquals(frame?.id, "frame-trip");
  for (const block of board.blocks) {
    if (block === frame) continue;
    assertEquals(block.parent, "frame-trip", block.id);
    // Each card lies inside its frame.
    assert(
      block.x >= frame.x && block.x + block.w <= frame.x + frame.w,
      block.id,
    );
    assert(
      block.y >= frame.y && block.y + block.h <= frame.y + frame.h,
      block.id,
    );
  }
  assertEquals(
    board.blocks.filter((block) => block.kind === "sticky").length,
    2,
  );
  for (const connector of board.connectors) {
    for (const end of [connector.from, connector.to]) {
      assert(typeof end !== "string" || ids.includes(end));
    }
  }
  for (const result of board.results) assert(ids.includes(result.block));
});

Deno.test("fixtures: every call makes a new board, so a story cannot change the next one's", () => {
  const first = smallBoard();
  assert(first.blocks !== smallBoard().blocks);
  assertEquals(first, smallBoard());
});

Deno.test("fixtures: a count is a whole number from 0 to the limit, whatever is asked", () => {
  assertEquals(generatedCount(1_000), 1_000);
  assertEquals(generatedCount(12.9), 12);
  assertEquals(generatedCount(MAX_GENERATED_BLOCKS + 1), MAX_GENERATED_BLOCKS);
  for (const value of [...NUMERIC_EDGES, ...VALUE_EDGES]) {
    const count = generatedCount(value);
    assert(
      Number.isInteger(count) && count >= 0 && count <= MAX_GENERATED_BLOCKS,
      typeof value,
    );
  }
  assertEquals(generatedCount(Number.NaN), 0);
  assertEquals(generatedCount(-5), 0);
  assertEquals(generatedCount(Number.POSITIVE_INFINITY), MAX_GENERATED_BLOCKS);
});

Deno.test("fixtures: a generated board has the blocks asked for, apart and named in order", () => {
  const board = generatedBoard(250);
  assertEquals(board.blocks.length, 250);
  assertEquals(new Set(board.blocks.map((block) => block.id)).size, 250);
  assertEquals(board.blocks[0]?.id, "block-00000");
  assertEquals(
    board.blocks.filter((block) => block.kind === "sticky").length,
    50,
  );
  // No two blocks overlap, so a click on one never hits another.
  const blocks = board.blocks;
  for (let i = 0; i < blocks.length; i++) {
    for (let j = i + 1; j < blocks.length; j++) {
      const [one, other] = [present(blocks[i]), present(blocks[j])];
      assert(!overlaps(one, other), `${one.id} and ${other.id}`);
    }
  }
  assertEquals(board.results.length, 200);
});

Deno.test("fixtures: the largest board is the budget's 10,000 blocks, and no more", () => {
  assertEquals(generatedBoard(MAX_GENERATED_BLOCKS).blocks.length, 10_000);
  assertEquals(generatedBoard(1e12).blocks.length, 10_000);
  assertEquals(generatedBoard(Number.NaN).blocks.length, 0);
  assertEquals(generatedBoard("__proto__").blocks.length, 0);
  assertEquals(generatedBoard(0), { blocks: [], connectors: [], results: [] });
});

Deno.test("fixtures: ids are padded and never come from a bad index", () => {
  assertEquals(generatedId(42), "block-00042");
  assertEquals(generatedId(9_999), "block-09999");
  for (
    const value of [
      Number.NaN,
      -1,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
    ]
  ) {
    assertEquals(generatedId(value), "block-00000");
  }
  assertEquals(generatedId(1.7), "block-00001");
});
