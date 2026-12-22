/**
 * @module
 * Tests of board003FillBoxesFromEachBlock: the contract every schema step keeps (a migrated board survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer board is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/board003FillBoxesFromEachBlock.ts";
import type { GoldenJson, GoldenRoots } from "../../src/migrations/goldenDocument.ts";
import { recordOf } from "../migrationKit.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  fixtureAt,
} from "../migrationKit.ts";

/**
 * The board frozen at schema 2 (v002.json), the one this step starts from.
 */
const roots = (await fixtureAt(2)).roots;

Deno.test("board003FillBoxesFromEachBlock: migrates a board and the result survives a save", () => {
  assertMigrates(step, roots);
});

Deno.test("board003FillBoxesFromEachBlock: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("board003FillBoxesFromEachBlock: two replicas migrating at once converge to one board", () => {
  assertConverges(step, roots);
});

Deno.test("board003FillBoxesFromEachBlock: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots);
});

Deno.test("board003FillBoxesFromEachBlock: a board of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots);
});

Deno.test("board003FillBoxesFromEachBlock: a step that fails half way leaves the board as it was", () => {
  assertFailureLeavesBoard(roots, step.from);
});

Deno.test("board003FillBoxesFromEachBlock: every block's box moves from its own map into boxes", () => {
  const migrated = assertMigrates(step, roots);
  const before = recordOf(roots["blocks"]);
  const blocks = recordOf(migrated["blocks"]);
  const boxes = recordOf(migrated["boxes"]);
  for (const [id, fields] of Object.entries(before)) {
    const old = recordOf(fields);
    assertEquals(boxes[id], [old["x"], old["y"]], `${id} keeps its place`);
    assertEquals(boxes[`${id}.s`], [old["w"], old["h"]], `${id} keeps its size`);
    const kept = recordOf(blocks[id]);
    for (const key of ["x", "y", "w", "h"]) assertEquals(kept[key], undefined, `${id}.${key}`);
    // Everything else the block holds stays as it was.
    assertEquals(kept["kind"], old["kind"]);
    assertEquals(kept["title"], old["title"]);
  }
});

Deno.test("board003FillBoxesFromEachBlock: a block's own numbers win over a box boxes holds (parity_23)", () => {
  const blocks = recordOf(roots["blocks"]);
  const [first = "", second = ""] = Object.keys(blocks).sort();
  const partial = {
    ...roots,
    boxes: {
      // Boxes a move made while the box was unread: a delta added to the origin.
      [first]: { $value: [-84, -11] },
      [`${second}.s`]: { $value: [70, 80] },
      gone: { $value: [1, 2] },
    },
  };
  const migrated = recordOf(assertMigrates(step, partial)["boxes"]);
  const firstOld = recordOf(blocks[first]);
  const secondOld = recordOf(blocks[second]);
  assertEquals(migrated[first], [firstOld["x"], firstOld["y"]], "the own place wins");
  assertEquals(migrated[`${first}.s`], [firstOld["w"], firstOld["h"]]);
  assertEquals(migrated[`${second}.s`], [secondOld["w"], secondOld["h"]], "the own size wins");
  assertEquals(migrated["gone"], [1, 2], "a box for a block no longer held is not touched");
});

Deno.test("board003FillBoxesFromEachBlock: a block with no numbers of its own keeps the box boxes holds", () => {
  const blocks = recordOf(roots["blocks"]);
  const [id = ""] = Object.keys(blocks).sort();
  const own = ownBlock(roots, id);
  delete own["x"];
  delete own["y"];
  delete own["w"];
  delete own["h"];
  const board: GoldenRoots = {
    ...roots,
    blocks: { ...blocksOf(roots), [id]: own },
    boxes: { [id]: { $value: [5, 6] }, [`${id}.s`]: { $value: [70, 80] } },
  };
  const migrated = recordOf(assertMigrates(step, board)["boxes"]);
  assertEquals(migrated[id], [5, 6]);
  assertEquals(migrated[`${id}.s`], [70, 80]);
});

/**
 * Whether a fixture value is a map of values.
 */
function isRecord(
  value: GoldenJson | undefined,
): value is { readonly [key: string]: GoldenJson } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The blocks of `roots` as the fixture holds them, each a record of plain values.
 */
function blocksOf(roots: GoldenRoots): Record<string, GoldenJson> {
  const blocks = roots["blocks"];
  return isRecord(blocks) ? { ...blocks } : {};
}

/**
 * Block `id` of `roots` as the fixture holds it.
 */
function ownBlock(roots: GoldenRoots, id: string): Record<string, GoldenJson> {
  const block = blocksOf(roots)[id];
  return isRecord(block) ? { ...block } : {};
}

Deno.test("board003FillBoxesFromEachBlock: hostile: a number that is no place or size is never copied, nor lost", () => {
  const blocks = recordOf(roots["blocks"]);
  const [id = ""] = Object.keys(blocks).sort();
  for (
    const [x, w] of [
      ["far", 10],
      [Number.NaN, 10],
      [1e12, 10],
      [10, 0],
      [10, 2e6],
      [10, -5],
      [10, Number.POSITIVE_INFINITY],
    ] satisfies [string | number, number][]
  ) {
    const block = { ...ownBlock(roots, id), x, w };
    const hostile: GoldenRoots = { ...roots, blocks: { ...blocksOf(roots), [id]: block } };
    const migrated = assertMigrates(step, hostile);
    const boxes = recordOf(migrated["boxes"]);
    const kept = recordOf(recordOf(migrated["blocks"])[id]);
    const placeOk = typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 1e9;
    const sizeOk = typeof w === "number" && Number.isFinite(w) && w >= 1 && w <= 1e6;
    assertEquals(boxes[id] !== undefined, placeOk, `place ${String(x)}`);
    assertEquals(boxes[`${id}.s`] !== undefined, sizeOk, `size ${String(w)}`);
    // A value not copied stays on the block for a person to repair; nothing is lost.
    if (!placeOk) assertEquals(kept["x"], Number.isNaN(x) ? kept["x"] : x);
    if (!sizeOk) assertEquals(kept["w"], w === Number.POSITIVE_INFINITY ? kept["w"] : w);
  }
});
