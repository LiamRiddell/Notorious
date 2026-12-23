/**
 * @module
 * Where a board link made with no press point lands (parity pass 6, `freeSpot.ts`): beside the
 * selection or in the middle of the view, and never on top of a block already there. Hostile
 * sizes and blocks that are no size are passed over, and a crowded board still answers at once.
 */
import { assert, assertEquals } from "@std/assert";
import { FREE_GAP, type FreeBox, freeSpot } from "../src/freeSpot.ts";
import { assertFasterThan } from "#test-kit";

const SIZE = { w: 320, h: 220 };

/**
 * The box a block of `SIZE` centered on `at` covers.
 */
function boxAt(at: { readonly x: number; readonly y: number }): FreeBox {
  return { x: at.x - SIZE.w / 2, y: at.y - SIZE.h / 2, w: SIZE.w, h: SIZE.h };
}

/**
 * Whether two boxes meet with the gap kept between them.
 */
function crowds(one: FreeBox, other: FreeBox): boolean {
  return one.x < other.x + other.w + FREE_GAP && other.x < one.x + one.w + FREE_GAP &&
    one.y < other.y + other.h + FREE_GAP && other.y < one.y + one.h + FREE_GAP;
}

Deno.test("free spot: an empty middle of the view is where the card goes", () => {
  assertEquals(freeSpot({ x: 0, y: 0 }, SIZE, []), { x: 0, y: 0 });
  // A block far away is no reason to move.
  assertEquals(freeSpot({ x: 0, y: 0 }, SIZE, [{ x: 5000, y: 5000, w: 100, h: 100 }]), {
    x: 0,
    y: 0,
  });
});

Deno.test("free spot: a card over blocks moves to the nearest spot that covers none", () => {
  const blocks: FreeBox[] = [{ x: -200, y: -150, w: 400, h: 300 }];
  const spot = freeSpot({ x: 0, y: 0 }, SIZE, blocks);
  assert(!blocks.some((block) => crowds(block, boxAt(spot))), JSON.stringify(spot));
  // The nearest: the block is wider than one step, so two steps out (straight down, which goes before up), not further.
  assertEquals(spot, { x: 0, y: 2 * (SIZE.h + FREE_GAP) });
  // A grid of blocks around the middle still finds a free spot, covering none.
  const grid: FreeBox[] = [];
  for (let x = -2; x <= 2; x++) {
    for (let y = -2; y <= 2; y++) grid.push(boxAt({ x: x * 344, y: y * 244 }));
  }
  const free = freeSpot({ x: 0, y: 0 }, SIZE, grid);
  assert(!grid.some((block) => crowds(block, boxAt(free))), JSON.stringify(free));
});

Deno.test("free spot: spots as near on each side go right first, then below, never left first (#4086)", () => {
  // A card on the middle: the spots left, right, above and below are all one ring out. A step
  // across is longer than a step down, so below is nearest, then right before left.
  const middle: FreeBox[] = [boxAt({ x: 0, y: 0 })];
  assertEquals(freeSpot({ x: 0, y: 0 }, SIZE, middle), { x: 0, y: SIZE.h + FREE_GAP });
  const lower: FreeBox[] = [...middle, boxAt({ x: 0, y: SIZE.h + FREE_GAP })];
  const spot = freeSpot({ x: 0, y: 0 }, SIZE, [...lower, boxAt({ x: 0, y: -(SIZE.h + FREE_GAP) })]);
  assertEquals(spot, { x: SIZE.w + FREE_GAP, y: 0 });
});

Deno.test("free spot: hostile sizes and blocks are passed over, and a crowded board answers", () => {
  assertEquals(freeSpot({ x: Number.NaN, y: 0 }, SIZE, []).y, 0);
  assertEquals(freeSpot({ x: 1, y: 2 }, { w: 0, h: 10 }, []), { x: 1, y: 2 });
  assertEquals(freeSpot({ x: 1, y: 2 }, { w: Number.POSITIVE_INFINITY, h: 10 }, []), {
    x: 1,
    y: 2,
  });
  const junk: FreeBox[] = [
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: -5, h: 10 },
    { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 10 },
  ];
  assertEquals(freeSpot({ x: 0, y: 0 }, SIZE, junk), { x: 0, y: 0 });
  // 10,000 blocks everywhere: every spot is taken, so the start stands, found quickly.
  const many: FreeBox[] = [];
  for (let at = 0; at < 10_000; at++) {
    many.push({
      x: (at % 100) * 200 - 10_000,
      y: Math.floor(at / 100) * 200 - 10_000,
      w: 200,
      h: 200,
    });
  }
  const started = performance.now();
  assertEquals(freeSpot({ x: 0, y: 0 }, SIZE, many), { x: 0, y: 0 });
  assertFasterThan(performance.now() - started, 500, "answers within half a second");
});
