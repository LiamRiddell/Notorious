import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { generateBoard, seededRandom } from "../module.ts";

Deno.test("generate: makes the asked number of blocks, with frames, stickies and connectors", () => {
  const board = generateBoard({ blocks: 500, seed: 7 });
  const blocks = [...board.blocks().values()];
  assertEquals(blocks.length, 500);
  const kinds = new Map<string, number>();
  for (const block of blocks) kinds.set(block.kind, (kinds.get(block.kind) ?? 0) + 1);
  assert((kinds.get("note") ?? 0) > 300);
  assert((kinds.get("frame") ?? 0) > 20);
  assert((kinds.get("sticky") ?? 0) > 20);
  assert(blocks.some((block) => block.parent !== null), "some blocks sit in frames");
  assertEquals(board.connectors().size, 100);
});

Deno.test("generate: the same seed gives the same board", () => {
  assertEquals(
    generateBoard({ blocks: 50, seed: 2 }).blocks(),
    generateBoard({ blocks: 50, seed: 2 }).blocks(),
  );
});

Deno.test("generate: edge sizes", () => {
  assertEquals(generateBoard({ blocks: 0 }).blockCount, 0);
  assertEquals(generateBoard({ blocks: 1 }).connectors().size, 0);
  for (const blocks of [-1, 0.5, Number.NaN, 200_001, Number.POSITIVE_INFINITY]) {
    const error = assertThrows(() => generateBoard({ blocks }), ArgumentOutOfRangeError);
    assertEquals(error.code, "argument.out-of-range");
    assertEquals(error.context["limit"], 200_000);
  }
});

Deno.test("generate: the random numbers are in [0, 1) and repeat for a seed", () => {
  const first = seededRandom(42);
  const second = seededRandom(42);
  for (let i = 0; i < 1000; i++) {
    const value = first();
    assert(value >= 0 && value < 1);
    assertEquals(value, second());
  }
  assert(seededRandom(1)() !== seededRandom(2)());
});

Deno.test("generate: a tiny board still joins two different blocks", () => {
  // With two blocks, a connector that picks the same block for both ends moves to the other.
  for (let seed = 1; seed <= 20; seed++) {
    const board = generateBoard({ blocks: 10, seed });
    for (const connector of board.connectors().values()) {
      assert(connector.from !== connector.to, `seed ${seed}`);
    }
  }
});
