/**
 * @module
 * `board.block.layout` (#551) planned against a board: the units laid out along their connectors,
 * a frame moving with what it holds and a connector to a block inside it counting as the frame's,
 * a free end joining nothing, nothing sent when every unit is in place, and the refusals: fewer
 * than two blocks, a block that is not there, a layout past the board's edge, a direction or an
 * engine that is none, and prototype words. Spread by forces (#552) too: a connector pulled to its
 * length, a frame moving with what it holds, and a direction refused. Planned from a real board
 * and from the input an agent sends alike. As a radial tree or a circle (#1265): no direction, sides
 * taken, a frame moving with what it holds, the schema's names and hostile ids. A grid and a
 * packing (#1266) too: columns nearest a square or as given, largest first from the corner, a frame
 * moving with what it holds, and a direction, sides, columns for any engine but the grid and
 * columns that are no whole count refused.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, ITEM_GAP, LINK_GAP, MAX_COORDINATE, RANK_GAP } from "@notorious/model";
import type { BoardOperation, ConnectorAnchor } from "@notorious/protocol";
import { CommandError, createRegistry, type FitBlock, InputError } from "@notorious/commands";
import {
  ARRANGING_COMMANDS,
  boardLayoutSource,
  type LayoutSource,
  planLayout,
} from "@notorious/plugin-arranging/commands";

/**
 * A source over plain blocks and connectors, children found by parent.
 */
function source(
  blocks: readonly FitBlock[],
  connectors: readonly {
    id?: string;
    from: string | { x: number; y: number };
    to: string;
    fromAnchor?: ConnectorAnchor;
    toAnchor?: ConnectorAnchor;
  }[] = [],
): LayoutSource {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return {
    block: (id) => byId.get(id),
    childrenOf: (id) => blocks.flatMap((block) => block.parent === id ? [block.id] : []),
    connectorsAmong: (ids) =>
      connectors.filter((connector) =>
        [connector.from, connector.to].every((end) => typeof end !== "string" || ids.has(end))
      ),
  };
}

/**
 * A sticky 100 by 50 at x, y.
 */
function sticky(id: string, x: number, y: number, parent: string | null = null): FitBlock {
  return { id, kind: "sticky", x, y, w: 100, h: 50, parent };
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

/**
 * The code a plan is refused with.
 */
function code(plan: () => unknown): string {
  try {
    plan();
  } catch (error) {
    if (error instanceof CommandError) return error.reason;
    throw error;
  }
  return "planned";
}

const STEP = 100 + RANK_GAP;

Deno.test("layout: blocks are laid out along their connectors, left to right", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 200), sticky("c", 400, 400)];
  const plan = planLayout(
    ["a", "b", "c"],
    { direction: "right" },
    source(blocks, [
      { from: "a", to: "b" },
      { from: "b", to: "c" },
    ]),
  );
  assertEquals(places(plan), { b: [STEP, 0], c: [2 * STEP, 0] });
});

Deno.test("layout: blocks already in place send nothing", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", STEP, 0)];
  assertEquals(
    planLayout(["a", "b"], { direction: "right" }, source(blocks, [{ from: "a", to: "b" }])),
    [],
  );
});

Deno.test("layout: a frame moves with what it holds, and a line to its child is the frame's", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 0, y: 500, w: 100, h: 50, parent: null },
    sticky("kid", 10, 510, "f"),
    sticky("start", 0, 0),
  ];
  // start feeds the frame's child, so the frame goes in the second rank with the child in it.
  const plan = planLayout(
    ["start", "f", "kid"],
    { direction: "right" },
    source(blocks, [
      { from: "start", to: "kid" },
    ]),
  );
  assertEquals(places(plan), { f: [STEP, 0], kid: [STEP + 10, 10] });
});

Deno.test("layout: a connector with a free end joins nothing", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 100)];
  const plan = planLayout(
    ["a", "b"],
    { direction: "right" },
    source(blocks, [
      { from: { x: 900, y: 900 }, to: "a" },
      { from: { x: 0, y: 0 }, to: "b" },
    ]),
  );
  // Two groups no flow joins, one under the other: b is where it was.
  assertEquals(places(plan), { b: [0, 130] });
});

Deno.test("layout: refusals: too few blocks, a block not there, past the board's edge", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 100)];
  assertEquals(code(() => planLayout(["a"], { direction: "right" }, source(blocks))), "invalid");
  assertEquals(
    code(() => planLayout(["a", "nowhere"], { direction: "right" }, source(blocks))),
    "missing",
  );
  // A frame named with its child is one unit: one block is too few.
  const framed = [{ ...sticky("f", 0, 0), kind: "frame" }, sticky("k", 0, 0, "f")];
  assertEquals(
    code(() => planLayout(["f", "k"], { direction: "right" }, source(framed))),
    "invalid",
  );
  const edge = [sticky("far", MAX_COORDINATE - 100, 0), sticky("next", MAX_COORDINATE - 100, 100)];
  const plan = () =>
    planLayout(
      ["far", "next"],
      { direction: "right" },
      source(edge, [{ from: "far", to: "next" }]),
    );
  assertEquals(code(plan), "invalid");
});

Deno.test("layout: hostile: prototype words as block ids", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word, at) => sticky(word, 0, at * 60));
    const connectors = PROTOTYPE_WORDS.slice(1).map((word, at) => ({
      from: PROTOTYPE_WORDS[at] ?? "",
      to: word,
    }));
    const plan = places(
      planLayout(PROTOTYPE_WORDS, { direction: "right" }, source(blocks, connectors)),
    );
    assertEquals(plan["constructor"], [STEP, 0]);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(
        code(() => planLayout(["a", word], { direction: "right" }, source([sticky("a", 0, 0)]))),
        "missing",
      );
    }
  });
});

Deno.test("layout: the schema refuses a direction or engine that is none, duplicates, too few", () => {
  const layout = createRegistry([ARRANGING_COMMANDS]).get("board.block.layout");
  assert(layout?.kind === "edit");
  // Read as given, with or without an engine; then each bad input is refused by name.
  assertEquals(layout.input.read({ ids: ["a", "b"] }, "input"), { ids: ["a", "b"] });
  assertEquals(layout.input.read({ ids: ["a", "b"], engine: "force" }, "input"), {
    ids: ["a", "b"],
    engine: "force",
  });
  for (
    const input of [
      { ids: ["a", "b"], direction: "Right" },
      { ids: ["a", "b"], direction: "__proto__" },
      { ids: ["a", "b"], direction: "diagonal" },
      { ids: ["a", "a"] },
      { ids: ["a"] },
      { ids: ["a", "b"], engine: "dagre" },
      { ids: ["a", "b"], engine: "Force" },
      { ids: ["a", "b"], engine: "constructor" },
    ]
  ) {
    assertThrows(
      () => layout.input.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
});

Deno.test("layout: plans from a real board through the command, down", () => {
  const board = Board.create();
  board.addBlock({ id: "r", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "x", kind: "sticky", x: 900, y: 900, w: 200, h: 200 });
  board.addBlock({ id: "y", kind: "sticky", x: 300, y: 900, w: 200, h: 200 });
  board.addConnector("c1", "r", "x");
  board.addConnector("c2", "r", "y");
  board.addConnector("c3", "y", { x: 5000, y: 5000 });
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  const input = layout.input.read({ ids: ["r", "x", "y"], direction: "down" }, "input");
  const plan = layout.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
  assertEquals(plan, planLayout(["r", "x", "y"], { direction: "down" }, boardLayoutSource(board)));
  // y was further left, so it comes first under r, which sits over their middle.
  assertEquals(places(plan), { r: [120, 0], x: [240, 200 + RANK_GAP], y: [0, 200 + RANK_GAP] });
});

Deno.test("layout: force spreads joined blocks to their connector's length, frames with them", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 3000, y: 0, w: 100, h: 50, parent: null },
    sticky("kid", 3010, 10, "f"),
    sticky("start", 0, 0),
  ];
  // start joins the frame's child, so the frame is pulled toward start and its child moves with it.
  const plan = places(
    planLayout(
      ["start", "f", "kid"],
      { engine: "force" },
      source(blocks, [{ from: "start", to: "kid" }]),
    ),
  );
  const frame = plan["f"];
  const child = plan["kid"];
  assert(frame !== undefined && child !== undefined);
  assertEquals([child[0] - frame[0], child[1] - frame[1]], [10, 10]);
  const start = plan["start"] ?? [0, 0];
  const length = Math.hypot(100, 50) + LINK_GAP;
  const between = Math.hypot(frame[0] - start[0], frame[1] - start[1]);
  assert(Math.abs(between - length) < 2, `${between} apart`);
});

Deno.test("layout: a force layout takes no direction, and still refuses what layers refuse", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 100)];
  const force = { engine: "force" } as const;
  assertEquals(
    code(() => planLayout(["a", "b"], { engine: "force", direction: "down" }, source(blocks))),
    "invalid",
  );
  assertEquals(code(() => planLayout(["a"], force, source(blocks))), "invalid");
  assertEquals(code(() => planLayout(["a", "nowhere"], force, source(blocks))), "missing");
});

Deno.test("layout: force plans from a real board through the command", () => {
  const board = Board.create();
  board.addBlock({ id: "r", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "x", kind: "sticky", x: 10, y: 10, w: 200, h: 200 });
  board.addBlock({ id: "y", kind: "sticky", x: 4000, y: 0, w: 200, h: 200 });
  board.addConnector("c1", "r", "y");
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  const input = layout.input.read({ ids: ["r", "x", "y"], engine: "force" }, "input");
  const plan = layout.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
  assertEquals(plan, planLayout(["r", "x", "y"], { engine: "force" }, boardLayoutSource(board)));
  // r and y meet near their connector's length between them, and x is set apart from r.
  const moved = places(plan);
  const root = moved["r"] ?? [0, 0];
  const target = moved["y"] ?? [4000, 0];
  const between = Math.hypot(target[0] - root[0], target[1] - root[1]);
  assert(between < 2 * Math.hypot(200, 200), `r and y ${between} apart`);
  assert("x" in moved);
});

/**
 * The reconnect edits of a plan as `connector:end` to anchor.
 */
function anchorsOf(operations: readonly BoardOperation[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const operation of operations) {
    if (operation.action === "reconnect") {
      out[`${operation.id}:${operation.end}`] = operation.anchor;
    }
  }
  return out;
}

Deno.test("layout sides: a flow to the right joins right sides to left sides", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 300)];
  const plan = planLayout(
    ["a", "b"],
    { sides: true },
    source(blocks, [{ id: "c1", from: "a", to: "b", fromAnchor: "auto", toAnchor: "auto" }]),
  );
  assertEquals(anchorsOf(plan), { "c1:from": "right", "c1:to": "left" });
});

Deno.test("layout sides: ends on one side are spread, and an anchor already right is not resent", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 300), sticky("c", 0, 600)];
  const plan = planLayout(
    ["a", "b", "c"],
    { sides: true },
    source(blocks, [
      { id: "c1", from: "a", to: "b", fromAnchor: "right", toAnchor: "auto" },
      { id: "c2", from: "a", to: "c", fromAnchor: "auto", toAnchor: "auto" },
    ]),
  );
  const anchors = anchorsOf(plan);
  assertEquals(anchors["c1:from"], { x: 1, y: 1 / 3 });
  assertEquals(anchors["c2:from"], { x: 1, y: 2 / 3 });
  assertEquals(anchors["c1:to"], "left");
  const again = planLayout(
    ["a", "b"],
    { sides: true },
    source(blocks.slice(0, 2), [
      { id: "c1", from: "a", to: "b", fromAnchor: "right", toAnchor: "left" },
    ]),
  );
  assertEquals(anchorsOf(again), {});
});

Deno.test("layout sides: off by default, and refused for a force layout", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 300)];
  const connectors = [{ id: "c1", from: "a", to: "b" }];
  assertEquals(anchorsOf(planLayout(["a", "b"], {}, source(blocks, connectors))), {});
  assertEquals(
    code(() =>
      planLayout(["a", "b"], { engine: "force", sides: true }, source(blocks, connectors))
    ),
    "invalid",
  );
});

Deno.test("layout sides: a free end, a connector with no id and a frame's child keep their anchors", () => {
  const blocks = [
    sticky("a", 0, 0),
    { id: "f", kind: "frame", x: 0, y: 500, w: 200, h: 100, parent: null },
    sticky("kid", 10, 510, "f"),
  ];
  const plan = planLayout(
    ["a", "f", "kid"],
    { sides: true },
    source(blocks, [
      { id: "free", from: { x: 5, y: 5 }, to: "a" },
      { from: "a", to: "f" },
      { id: "inside", from: "a", to: "kid" },
    ]),
  );
  assertEquals(anchorsOf(plan), {});
});

Deno.test("layout sides: hostile ids and a connector given twice never crash or change the prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const blocks = [sticky(word, 0, 0), sticky("b", 0, 300)];
      const plan = planLayout(
        [word, "b"],
        { sides: true },
        source(blocks, [
          { id: "c1", from: word, to: "b" },
          { id: "c2", from: word, to: "b" },
        ]),
      );
      assertEquals(anchorsOf(plan)["c1:from"], anchorsOf(plan)["c2:from"]);
    }
  });
});

Deno.test("layout sides: a real board takes the sides through the command", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 50 });
  board.addBlock({ id: "b", kind: "sticky", x: 0, y: 400, w: 100, h: 50 });
  board.addConnector("c1", "a", "b");
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  const input = layout.input.read({ ids: ["a", "b"], sides: true }, "input");
  const plan = layout.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
  assertEquals(anchorsOf(plan), { "c1:from": "right", "c1:to": "left" });
  assertThrows(() => layout.input.read({ ids: ["a", "b"], sides: "yes" }, "input"), InputError);
});

Deno.test("layout tree: a tree runs down unless told, its root over its children", () => {
  const blocks = [sticky("r", 0, 0), sticky("a", 500, 500), sticky("b", 0, 500)];
  const connectors = [{ from: "r", to: "a" }, { from: "r", to: "b" }];
  const plan = places(planLayout(["r", "a", "b"], { engine: "tree" }, source(blocks, connectors)));
  // b stood further left, so it comes first; r sits over the middle of the two.
  assertEquals(plan, { r: [70, 0], a: [140, 50 + RANK_GAP], b: [0, 50 + RANK_GAP] });
  const right = places(
    planLayout(["r", "a", "b"], { engine: "tree", direction: "right" }, source(blocks, connectors)),
  );
  assertEquals(right["a"]?.[0], STEP);
});

Deno.test("layout tree: a frame moves with what it holds, and a line to its child is the frame's", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 900, y: 900, w: 100, h: 50, parent: null },
    sticky("kid", 910, 910, "f"),
    sticky("root", 0, 0),
  ];
  const plan = places(
    planLayout(
      ["root", "f", "kid"],
      { engine: "tree" },
      source(blocks, [{ from: "root", to: "kid" }]),
    ),
  );
  // The frame is root's child a level down, and its child moves with it.
  assertEquals(plan["f"], [0, 50 + RANK_GAP]);
  assertEquals(plan["kid"], [10, 60 + RANK_GAP]);
});

Deno.test("layout mind map: takes no direction, takes sides, and refuses what layers refuse", () => {
  const blocks = [sticky("r", 0, 0), sticky("a", 0, 100), sticky("b", 0, 200)];
  const connectors = [{ id: "c1", from: "r", to: "a" }, { id: "c2", from: "r", to: "b" }];
  const map = { engine: "mindMap" } as const;
  assertEquals(
    code(() => planLayout(["r", "a"], { ...map, direction: "down" }, source(blocks))),
    "invalid",
  );
  assertEquals(code(() => planLayout(["r"], map, source(blocks))), "invalid");
  assertEquals(code(() => planLayout(["r", "nowhere"], map, source(blocks))), "missing");
  const plan = planLayout(["r", "a", "b"], { ...map, sides: true }, source(blocks, connectors));
  // a goes right of r and b left, each line leaving r on the side facing its block.
  assertEquals(places(plan), { r: [STEP, 0], a: [2 * STEP, 0], b: [0, 0] });
  assertEquals(anchorsOf(plan), {
    "c1:from": "right",
    "c1:to": "left",
    "c2:from": "left",
    "c2:to": "right",
  });
});

Deno.test("layout tree: the schema takes tree and mindMap, and an agent's plan matches", () => {
  const board = Board.create();
  board.addBlock({ id: "r", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "x", kind: "sticky", x: 900, y: 900, w: 200, h: 200 });
  board.addBlock({ id: "y", kind: "sticky", x: 300, y: 900, w: 200, h: 200 });
  board.addConnector("c1", "r", "x");
  board.addConnector("c2", "r", "y");
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  for (const engine of ["tree", "mindMap"] as const) {
    const input = layout.input.read({ ids: ["r", "x", "y"], engine }, "input");
    const plan = layout.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
    assertEquals(plan, planLayout(["r", "x", "y"], { engine }, boardLayoutSource(board)), engine);
    assertEquals(Object.keys(places(plan)).length > 0, true, engine);
  }
  for (const engine of ["Tree", "mind_map", "mindmap", "Radial", "ring"]) {
    assertThrows(() => layout.input.read({ ids: ["r", "x"], engine }, "input"), InputError);
  }
});

Deno.test("layout tree: hostile: prototype words as ids and a loop never crash", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word, at) => sticky(word, at * 7, at * 3));
    const connectors = PROTOTYPE_WORDS.map((word, at) => ({
      from: word,
      to: PROTOTYPE_WORDS[(at + 1) % PROTOTYPE_WORDS.length] ?? word,
    }));
    for (const engine of ["tree", "mindMap"] as const) {
      const plan = planLayout(PROTOTYPE_WORDS, { engine }, source(blocks, connectors));
      assertEquals(Object.keys(places(plan)).length > 0, true, engine);
    }
  });
});

Deno.test("layout radial and circle: no direction, sides taken, and what layers refuse", () => {
  const blocks = [sticky("r", 0, 0), sticky("a", 600, 0), sticky("b", 0, 600)];
  const connectors = [{ id: "c1", from: "r", to: "a" }, { id: "c2", from: "r", to: "b" }];
  for (const engine of ["radial", "circle"] as const) {
    assertEquals(
      code(() => planLayout(["r", "a"], { engine, direction: "right" }, source(blocks))),
      "invalid",
      engine,
    );
    assertEquals(code(() => planLayout(["r"], { engine }, source(blocks))), "invalid", engine);
    assertEquals(code(() => planLayout(["r", "nowhere"], { engine }, source(blocks))), "missing");
    const plan = planLayout(["r", "a", "b"], { engine, sides: true }, source(blocks, connectors));
    assertEquals(Object.keys(places(plan)).sort(), ["a", "b", "r"], engine);
    // Each connector leaves and arrives on the sides facing the other block, two ends a connector.
    assertEquals(Object.keys(anchorsOf(plan)).length, 4, engine);
  }
});

Deno.test("layout radial and circle: a frame moves with what it holds, its child's line is its", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 900, y: 900, w: 100, h: 50, parent: null },
    sticky("kid", 910, 910, "f"),
    sticky("root", 0, 0),
    sticky("leaf", 300, 0),
  ];
  const connectors = [{ from: "root", to: "kid" }, { from: "root", to: "leaf" }];
  for (const engine of ["radial", "circle"] as const) {
    const plan = places(
      planLayout(["root", "f", "kid", "leaf"], { engine }, source(blocks, connectors)),
    );
    const frame = plan["f"];
    const kid = plan["kid"];
    assert(frame !== undefined && kid !== undefined, engine);
    assertEquals([kid[0] - frame[0], kid[1] - frame[1]], [10, 10], engine);
  }
});

Deno.test("layout radial and circle: the schema takes both, and an agent's plan matches", () => {
  const board = Board.create();
  board.addBlock({ id: "r", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "x", kind: "sticky", x: 900, y: 900, w: 200, h: 200 });
  board.addBlock({ id: "y", kind: "sticky", x: 300, y: 900, w: 200, h: 200 });
  board.addConnector("c1", "r", "x");
  board.addConnector("c2", "r", "y");
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  for (const engine of ["radial", "circle"] as const) {
    const input = layout.input.read({ ids: ["r", "x", "y"], engine }, "input");
    const plan = layout.plan(input, board, { board: "01JB8Q00000000000000000BRD" });
    assertEquals(plan, planLayout(["r", "x", "y"], { engine }, boardLayoutSource(board)), engine);
    assertEquals(Object.keys(places(plan)).length > 0, true, engine);
  }
});

Deno.test("layout radial and circle: hostile: prototype words as ids and a loop never crash", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word, at) => sticky(word, at * 7, at * 3));
    const connectors = PROTOTYPE_WORDS.map((word, at) => ({
      from: word,
      to: PROTOTYPE_WORDS[(at + 1) % PROTOTYPE_WORDS.length] ?? word,
    }));
    for (const engine of ["radial", "circle"] as const) {
      const plan = planLayout(PROTOTYPE_WORDS, { engine }, source(blocks, connectors));
      assertEquals(Object.keys(places(plan)).length, PROTOTYPE_WORDS.length, engine);
    }
  });
});

const GRID_X = 100 + ITEM_GAP;
const GRID_Y = 50 + ITEM_GAP;

Deno.test("layout grid: rows and columns nearest a square, or the columns given", () => {
  const blocks = [
    sticky("fourth", 500, 300),
    sticky("second", 500, 0),
    sticky("third", 0, 300),
    sticky("first", 0, 0),
  ];
  const ids = ["first", "second", "third", "fourth"];
  // The first stays at the corner, so only the others move.
  assertEquals(places(planLayout(ids, { engine: "grid" }, source(blocks))), {
    second: [GRID_X, 0],
    third: [0, GRID_Y],
    fourth: [GRID_X, GRID_Y],
  });
  assertEquals(places(planLayout(ids, { engine: "grid", columns: 4 }, source(blocks))), {
    second: [GRID_X, 0],
    third: [2 * GRID_X, 0],
    fourth: [3 * GRID_X, 0],
  });
  // Laid out already, nothing moves.
  const laid = [sticky("a", 0, 0), sticky("b", GRID_X, 0), sticky("c", 0, GRID_Y)];
  assertEquals(planLayout(["a", "b", "c"], { engine: "grid" }, source(laid)), []);
});

Deno.test("layout pack: largest first from the corner, a frame moving with what it holds", () => {
  const blocks = [
    { id: "f", kind: "frame", x: 0, y: 500, w: 300, h: 300, parent: null },
    sticky("kid", 10, 510, "f"),
    sticky("start", 0, 0),
    sticky("end", 900, 900),
  ];
  const plan = places(planLayout(["start", "f", "kid", "end"], { engine: "pack" }, source(blocks)));
  // The frame is largest, so it takes the corner, and its child moves with it.
  assertEquals(plan["f"], [0, 0]);
  assertEquals(plan["kid"], [10, 10]);
  // Under it the two stickies make the nearest square: 300 wide and 390 high, where beside it
  // they would make 440 by 300.
  assertEquals(plan["start"], [0, 300 + ITEM_GAP]);
  assertEquals(plan["end"], [GRID_X, 300 + ITEM_GAP]);
});

Deno.test("layout grid and pack: no direction, no sides, and columns only for a grid", () => {
  const blocks = [sticky("a", 0, 0), sticky("b", 0, 100)];
  const ids = ["a", "b"];
  for (const engine of ["grid", "pack"] as const) {
    assertEquals(
      code(() => planLayout(ids, { engine, direction: "down" }, source(blocks))),
      "invalid",
    );
    assertEquals(code(() => planLayout(ids, { engine, sides: true }, source(blocks))), "invalid");
    assertEquals(code(() => planLayout(["a"], { engine }, source(blocks))), "invalid");
    assertEquals(code(() => planLayout(["a", "nowhere"], { engine }, source(blocks))), "missing");
  }
  for (
    const engine of ["layers", "force", "tree", "mindMap", "radial", "circle", "pack"] as const
  ) {
    assertEquals(code(() => planLayout(ids, { engine, columns: 2 }, source(blocks))), "invalid");
  }
  // With no engine the layout is a flow, which takes no columns either.
  assertEquals(code(() => planLayout(ids, { columns: 2 }, source(blocks))), "invalid");
  // A grid past the board's edge is refused, as every layout is.
  const edge = [sticky("far", MAX_COORDINATE - 100, 0), sticky("next", MAX_COORDINATE - 100, 100)];
  assertEquals(
    code(() => planLayout(["far", "next"], { engine: "grid", columns: 2 }, source(edge))),
    "invalid",
  );
});

Deno.test("layout grid and pack: the schema takes them and columns, and an agent's plan matches", () => {
  const board = Board.create();
  board.addBlock({ id: "r", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "x", kind: "sticky", x: 900, y: 900, w: 200, h: 100 });
  board.addBlock({ id: "y", kind: "sticky", x: 300, y: 900, w: 100, h: 200 });
  board.commit();
  const layout = createRegistry([ARRANGING_COMMANDS]).edit("board.block.layout");
  assert(layout !== undefined);
  // Each engine and columns read through the schema plan as the plan itself does.
  const context = { board: "01JB8Q00000000000000000BRD" };
  for (
    const choice of [{ engine: "grid" }, { engine: "grid", columns: 1 }, {
      engine: "pack",
    }] as const
  ) {
    const input = layout.input.read({ ids: ["r", "x", "y"], ...choice }, "input");
    const plan = layout.plan(input, board, context);
    assertEquals(
      plan,
      planLayout(["r", "x", "y"], choice, boardLayoutSource(board)),
      choice.engine,
    );
    assertEquals(Object.keys(places(plan)).length > 0, true, choice.engine);
  }
  // Columns that are no whole count from 1 to the block limit are refused before any plan.
  for (const columns of [0, -1, 2.5, "3", Number.NaN, 20_000]) {
    assertThrows(
      () => layout.input.read({ ids: ["r", "x"], engine: "grid", columns }, "input"),
      InputError,
      undefined,
      String(columns),
    );
  }
  for (const engine of ["Grid", "packed", "masonry", "grid "]) {
    assertThrows(() => layout.input.read({ ids: ["r", "x"], engine }, "input"), InputError);
  }
});

Deno.test("layout grid and pack: hostile: prototype words as ids never crash", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word, at) => sticky(word, at * 7, at * 300));
    for (const engine of ["grid", "pack"] as const) {
      const plan = planLayout(PROTOTYPE_WORDS, { engine }, source(blocks));
      assertEquals(Object.keys(places(plan)).length > 0, true, engine);
    }
  });
});
