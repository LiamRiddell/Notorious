/**
 * @module
 * Lining blocks up (#89): `board.block.align` on each edge and middle, `board.block.distribute`
 * keeping the ends and making the gaps equal (middles evenly apart when they overlap), and
 * `board.block.tidy` laying units out in reading order as a grid; frames moving with what they
 * hold and a child named with its frame not moved on its own; nothing sent when nothing moves;
 * and the refusals: too few blocks, a block that is not there, a box past the board's edge,
 * duplicate ids and prototype words. 10,000 blocks plan in a few milliseconds.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board, MAX_COORDINATE } from "@notorious/model";
import type { BoardOperation } from "@notorious/protocol";
import {
  boardFitSource,
  CommandError,
  createRegistry,
  type FitBlock,
  type FitSource,
  InputError,
} from "@notorious/commands";
import {
  ARRANGING_COMMANDS,
  planAlign,
  planDistribute,
  planTidy,
  tidyColumns,
} from "@notorious/plugin-arranging/commands";

/**
 * A source over plain blocks, children found by parent.
 */
function source(blocks: readonly FitBlock[]): FitSource {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return {
    block: (id) => byId.get(id),
    childrenOf: (id) => blocks.flatMap((block) => block.parent === id ? [block.id] : []),
  };
}

/**
 * A sticky 50 by 50 at x, y.
 */
function sticky(id: string, x: number, y: number, w = 50, h = 50, parent: string | null = null) {
  return { id, kind: "sticky", x, y, w, h, parent };
}

/**
 * Where each move puts each block, by id.
 */
function places(operations: readonly BoardOperation[]): Record<string, [number, number]> {
  const out: Record<string, [number, number]> = {};
  for (const operation of operations) {
    if (operation.action === "move") out[operation.id] = [operation.x, operation.y];
  }
  return out;
}

const THREE = [sticky("s1", 10, 0), sticky("s2", 50, 100), sticky("s3", 90, 40, 50, 80)];

Deno.test("align: each edge and middle of the box around them", () => {
  const ids = ["s1", "s2", "s3"];
  assertEquals(places(planAlign(ids, "left", source(THREE))), { s2: [10, 100], s3: [10, 40] });
  assertEquals(places(planAlign(ids, "right", source(THREE))), { s1: [90, 0], s2: [90, 100] });
  assertEquals(places(planAlign(ids, "center", source(THREE))), { s1: [50, 0], s3: [50, 40] });
  assertEquals(places(planAlign(ids, "top", source(THREE))), { s2: [50, 0], s3: [90, 0] });
  assertEquals(places(planAlign(ids, "bottom", source(THREE))), { s1: [10, 100], s3: [90, 70] });
  // The box runs 0 to 150 down: middles at 75.
  assertEquals(places(planAlign(ids, "middle", source(THREE))), {
    s1: [10, 50],
    s2: [50, 50],
    s3: [90, 35],
  });
});

Deno.test("align: blocks already lined up send nothing", () => {
  const lined = [sticky("s1", 10, 0), sticky("s2", 10, 100)];
  assertEquals(planAlign(["s1", "s2"], "left", source(lined)), []);
});

Deno.test("align: a frame moves with what it holds; a child named with its frame stays with it", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 100, y: 0, w: 300, h: 300, parent: null },
    sticky("in", 120, 20, 50, 50, "f"),
    sticky("deep", 130, 30, 10, 10, "in"),
    sticky("s", 0, 400),
  ];
  const moves = places(planAlign(["f", "in", "s"], "left", source(blocks)));
  assertEquals(moves, { f: [0, 0], in: [20, 20], deep: [30, 30] });
});

Deno.test("distribute: the ends stay and the gaps are equal", () => {
  const row = [sticky("s1", 0, 0), sticky("s2", 30, 0), sticky("s3", 200, 0)];
  assertEquals(places(planDistribute(["s3", "s1", "s2"], "horizontal", source(row))), {
    s2: [100, 0],
  });
  // Down, with blocks of different heights: 0 to 300, heights 50, 100 and 50, gaps of 50.
  const column = [sticky("s1", 0, 0), sticky("s2", 0, 60, 50, 100), sticky("s3", 0, 250)];
  assertEquals(places(planDistribute(["s1", "s2", "s3"], "vertical", source(column))), {
    s2: [0, 100],
  });
});

Deno.test("distribute: overlapping blocks get their middles evenly apart", () => {
  const piled = [sticky("s1", 0, 0, 100), sticky("s2", 10, 0, 100), sticky("s3", 40, 0, 100)];
  // Middles 50 and 90 at the ends: the middle one's middle at 70.
  assertEquals(places(planDistribute(["s1", "s2", "s3"], "horizontal", source(piled))), {
    s2: [20, 0],
  });
});

Deno.test("tidy: nine scattered stickies become a 3 by 3 grid, five in a row one row", () => {
  const scattered = [
    [0, 0],
    [260, 10],
    [500, -5],
    [10, 240],
    [250, 260],
    [520, 230],
    [-10, 500],
    [240, 510],
    [490, 480],
  ].map(([x = 0, y = 0], index) => sticky(`s${index}`, x, y, 100, 100));
  const ids = scattered.map((block) => block.id);
  const grid = places(planTidy(ids, undefined, source(scattered)));
  // Cells 100 square, 24 apart, from the box's top left (-10, -5).
  assertEquals(grid["s0"], [-10, -5]);
  assertEquals(grid["s2"], [-10 + 2 * 124, -5]);
  assertEquals(grid["s8"], [-10 + 2 * 124, -5 + 2 * 124]);
  const row = [0, 150, 300, 450, 600].map((x, index) =>
    sticky(`r${index}`, x, index * 5, 100, 100)
  );
  const laid = places(planTidy(row.map((block) => block.id), undefined, source(row)));
  assertEquals(new Set(Object.values(laid).map(([, y]) => y)).size <= 1, true, "one row");
  assertEquals(tidyColumns(5, { w: 700, h: 120 }, { w: 100, h: 100 }), 5);
  assertEquals(tidyColumns(9, { w: 600, h: 600 }, { w: 100, h: 100 }), 3);
  assertEquals(tidyColumns(4, { w: 100, h: 900 }, { w: 100, h: 100 }), 1, "a column");
  assertEquals(tidyColumns(1, { w: 0, h: 0 }, { w: 0, h: 0 }), 1);
});

Deno.test("tidy: columns given lay out that many", () => {
  const row = [0, 150, 300, 450].map((x, index) => sticky(`r${index}`, x, 0, 100, 100));
  const laid = places(planTidy(row.map((block) => block.id), 2, source(row)));
  assertEquals(laid["r2"], [0, 124]);
  assertEquals(laid["r3"], [124, 124]);
});

Deno.test("hostile: too few blocks, a block that is not there, the board's edge, prototype words", () => {
  const code = (run: () => unknown) => assertThrows(run, CommandError).reason;
  assertEquals(code(() => planAlign(["s1"], "left", source(THREE))), "invalid");
  assertEquals(code(() => planDistribute(["s1", "s2"], "vertical", source(THREE))), "invalid");
  assertEquals(code(() => planAlign(["s1", "gone"], "left", source(THREE))), "missing");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(code(() => planAlign(["s1", word], "left", source(THREE))), "missing", word);
  }
  const edge = [sticky("s1", MAX_COORDINATE - 50, 0), sticky("s2", 0, 0, 50, 50)];
  const deep = [...edge, sticky("kid", 100, 0, 10, 10, "s2")];
  assertEquals(code(() => planAlign(["s1", "s2"], "right", source(deep))), "invalid");
  assertEquals(Object.hasOwn(Object.prototype, "x"), false);
});

Deno.test("hostile: the schema refuses duplicate ids, an edge that is none and a fractional column", () => {
  const registry = createRegistry([ARRANGING_COMMANDS]);
  const align = registry.get("board.block.align");
  const tidy = registry.get("board.block.tidy");
  assert(align?.kind === "edit" && tidy?.kind === "edit");
  for (
    const input of [
      { ids: ["s1", "s1"], edge: "left" },
      { ids: ["s1", "s2"], edge: "Left" },
      { ids: ["s1", "s2"], edge: "__proto__" },
      { ids: ["s1"], edge: "left" },
    ]
  ) {
    assertThrows(
      () => align.input.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
  assertThrows(() => tidy.input.read({ ids: ["s1", "s2"], columns: 1.5 }, "input"), InputError);
  assertThrows(() => tidy.input.read({ ids: ["s1", "s2"], columns: 0 }, "input"), InputError);
});

Deno.test("align: plans from a real board, and 10,000 blocks in a few milliseconds", () => {
  const board = Board.create();
  board.addBlock({ id: "s1", kind: "sticky", x: 10, y: 0, w: 220, h: 200 });
  board.addBlock({ id: "s2", kind: "note", x: 300, y: 50, w: 320, h: 180 });
  board.commit();
  assertEquals(places(planAlign(["s1", "s2"], "top", boardFitSource(board))), { s2: [300, 0] });
  const many = Array.from({ length: 10_000 }, (_, index) => sticky(`m${index}`, index, index * 3));
  const ids = many.map((block) => block.id);
  const fast = source(many);
  const childless: FitSource = { block: fast.block, childrenOf: () => [] };
  const started = performance.now();
  planAlign(ids, "left", childless);
  planDistribute(ids, "vertical", childless);
  const took = performance.now() - started;
  assertFasterThan(took, 100, `10,000 blocks aligned and distributed in ${took} ms`);
});
