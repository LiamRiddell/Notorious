/**
 * @module
 * A drawing's points as they travel (#167, ADR-0106): x, y and pressure for each of 1 to 10,000
 * points, carried on `add` and in a read, the `stroke` kind and the `pen` style field; anything
 * else refused before it reaches a board.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import { check } from "@notorious/validation";
import {
  BLOCK_KINDS,
  BLOCK_STYLE,
  COLLABORATION_PROTOCOL_VERSION,
  MAX_STROKE_OFFSET,
  MAX_STROKE_POINTS,
  parseClientMessage,
  PEN_TOOLS,
  STROKE_POINT_SIZE,
  STROKE_POINTS,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether a raw command adding a drawing holding `points` is accepted.
 */
function accepted(points: unknown): boolean {
  return parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [{
      action: "add",
      block: { id: "d1", kind: "stroke", x: 0, y: 0, w: 40, h: 40, points },
    }],
    note: null,
  }).ok;
}

Deno.test("stroke points: x, y and pressure for each of 1 to 10,000 points", () => {
  assertEquals(STROKE_POINT_SIZE, 3);
  for (
    const points of [
      [0, 0, 0.5],
      [1.25, -3.5, 1, 20, 40, 0.2],
      new Array(MAX_STROKE_POINTS * 3).fill(1),
      [MAX_STROKE_OFFSET, -MAX_STROKE_OFFSET, 0],
    ]
  ) {
    assert(check(STROKE_POINTS, points).ok, String(points.length));
    assert(accepted(points), String(points.length));
  }
  assert(BLOCK_KINDS.includes("stroke"));
  assertEquals(PEN_TOOLS, ["pen", "highlighter"]);
  assert(check(BLOCK_STYLE, { pen: "highlighter", borderWidth: 16 }).ok);
  assert(!check(BLOCK_STYLE, { pen: "marker" }).ok);
  assert(COLLABORATION_PROTOCOL_VERSION >= 13);
});

Deno.test("hostile: points that are not a drawing's are refused before any board reads them", async () => {
  const refused: unknown[] = [
    [],
    [1, 2],
    [1, 2, 3, 4],
    new Array(MAX_STROKE_POINTS * 3 + 3).fill(1),
    [MAX_STROKE_OFFSET * 10, 0, 0.5],
    ["1", 2, 0.5],
    [Number.NaN, 0, 0.5],
    [Infinity, 0, 0.5],
    [[1, 2, 0.5]],
    "0,0,0.5",
    { length: 3, 0: 1, 1: 2, 2: 0.5 },
    ...VALUE_EDGES.filter((value) => typeof value !== "bigint" && !Array.isArray(value)),
  ];
  await expectPrototypeUntouched(() => {
    for (const points of refused) {
      const what = Object.prototype.toString.call(points);
      assert(!check(STROKE_POINTS, points).ok, what);
      assert(!accepted(points), what);
    }
    for (const word of PROTOTYPE_WORDS) {
      assert(!accepted({ [word]: [1, 2, 0.5] }), word);
    }
    assert(!accepted(JSON.parse('{"__proto__": [1, 2, 0.5]}')));
  });
  // A huge list is refused by its size before its numbers are read.
  const started = performance.now();
  assert(!check(STROKE_POINTS, new Array(5_000_000).fill(1)).ok);
  assertFasterThan(performance.now() - started, 1_000, "the time limit");
});
