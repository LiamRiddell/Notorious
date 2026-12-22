/**
 * @module
 * The flip rules (#163, ADR-0218), without the CRDT: places mirrored across the center line of the
 * box around the units, a kind that flips turning its flag over and its angle negative, a lone
 * block staying put, a lone sticky changing nothing, frames carrying what they hold, locked blocks
 * left out, connector ends and bends mirrored, and hostile and large inputs.
 */
// The shape is the shapes plugin's kind (ADR-0385), joined here as a stand-in.
import "./shapeStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ConnectorAnchor,
  type FlipBlock,
  type FlipConnector,
  type FlipPlan,
  type FlipSource,
  mirroredAnchor,
  planFlip,
} from "../blocks.ts";

/**
 * A plain source over `blocks` and `connectors`.
 */
function sourceOf(
  blocks: readonly FlipBlock[],
  connectors: readonly FlipConnector[] = [],
): FlipSource {
  const byId = new Map(blocks.map((block) => [block.id, block]));
  const children = new Map<string, string[]>();
  for (const each of blocks) {
    if (each.parent !== null) {
      children.set(each.parent, [...(children.get(each.parent) ?? []), each.id]);
    }
  }
  return {
    block: (id) => byId.get(id),
    childrenOf: (id) => children.get(id) ?? [],
    connectors: () => connectors,
  };
}

/**
 * A block of `kind` at `x`, `y`, `w` by `h`, on the board.
 */
function block(
  id: string,
  kind: string,
  x: number,
  y = 0,
  w = 100,
  h = 100,
  extra: Partial<FlipBlock> = {},
): FlipBlock {
  return { id, kind, x, y, w, h, parent: null, ...extra };
}

/**
 * The blocks `plan` leaves, each with what it changes applied.
 */
function applied(blocks: readonly FlipBlock[], plan: FlipPlan): FlipBlock[] {
  return blocks.map((each) => {
    const change = plan.blocks.find((changed) => changed.id === each.id);
    if (change === undefined) return each;
    const { id: _id, ...fields } = change;
    return { ...each, ...fields };
  });
}

Deno.test("planFlip: two blocks at x 0 and 200, each 100 wide, swap on a horizontal flip", () => {
  const blocks = [block("a", "shape", 0), block("b", "shape", 200)];
  const plan = planFlip(["a", "b"], "horizontal", sourceOf(blocks));
  const after = applied(blocks, plan);
  assertEquals(after.map((each) => each.x), [200, 0]);
  assertEquals(after.map((each) => each.y), [0, 0], "a horizontal flip keeps y");
  assertEquals(after.map((each) => each.flipX), [true, true]);
  assertEquals(after.map((each) => each.flipY), [undefined, undefined]);
  // Flipped again, everything is as it was, the flags false again.
  const back = applied(after, planFlip(["a", "b"], "horizontal", sourceOf(after)));
  assertEquals(back.map((each) => [each.x, each.y, each.flipX === true]), [
    [0, 0, false],
    [200, 0, false],
  ]);
});

Deno.test("planFlip: a vertical flip mirrors y and the flipY flag, on blocks of different sizes", () => {
  const blocks = [block("a", "shape", 0, 0, 100, 50), block("b", "shape", 0, 150, 100, 150)];
  const after = applied(blocks, planFlip(["a", "b"], "vertical", sourceOf(blocks)));
  // The box runs from 0 to 300: a ends at 300, b starts at 0.
  assertEquals(after.map((each) => each.y), [250, 0]);
  assertEquals(after.map((each) => each.flipY), [true, true]);
});

Deno.test("planFlip: a lone shape stays where it is and flips; a lone sticky changes nothing", () => {
  const shape = [block("a", "shape", 10.1, 20.3, 33.3, 7.7)];
  const plan = planFlip(["a"], "horizontal", sourceOf(shape));
  assertEquals(plan.blocks, [{ id: "a", flipX: true }], "no move, so no rounding creeps in");
  const sticky = [block("s", "sticky", 10, 20)];
  assertEquals(planFlip(["s"], "horizontal", sourceOf(sticky)), {
    blocks: [],
    ends: [],
    lines: [],
  });
  assertEquals(planFlip(["s"], "vertical", sourceOf(sticky)).blocks, []);
});

Deno.test("planFlip: a mixed selection mirrors every place and flips only the kinds that flip", () => {
  const blocks = [block("s", "sticky", 0), block("a", "shape", 200), block("t", "textBlock", 400)];
  const after = applied(blocks, planFlip(["s", "a", "t"], "horizontal", sourceOf(blocks)));
  assertEquals(after.map((each) => each.x), [400, 200, 0]);
  assertEquals(after.map((each) => each.flipX), [undefined, true, undefined]);
  // Two stickies swap, nothing flipped.
  const stickies = [block("s", "sticky", 0), block("r", "sticky", 300)];
  const swapped = applied(stickies, planFlip(["s", "r"], "horizontal", sourceOf(stickies)));
  assertEquals(swapped.map((each) => [each.x, each.flipX]), [[300, undefined], [0, undefined]]);
});

Deno.test("planFlip: a turned shape's angle becomes its negative; a turned text block keeps its own", () => {
  const blocks = [
    block("a", "shape", 0, 0, 100, 100, { rotation: 30 }),
    block("h", "shape", 0, 0, 100, 100, { rotation: 180 }),
    block("t", "textBlock", 300, 0, 100, 40, { rotation: 45 }),
  ];
  const plan = planFlip(["a", "h", "t"], "vertical", sourceOf(blocks));
  const after = applied(blocks, plan);
  assertEquals(after.map((each) => each.rotation), [-30, 180, 45]);
  // 180 is its own negative, so no turn is sent for it.
  assertEquals(plan.blocks.find((each) => each.id === "h")?.rotation, undefined);
});

Deno.test("planFlip: the box is the turned blocks' upright box, so a second flip puts them back", () => {
  const blocks = [
    block("a", "shape", 0, 0, 100, 100, { rotation: 45 }),
    block("b", "shape", 400, 0, 100, 100),
  ];
  const once = applied(blocks, planFlip(["a", "b"], "horizontal", sourceOf(blocks)));
  const twice = applied(once, planFlip(["a", "b"], "horizontal", sourceOf(once)));
  for (const [at, each] of twice.entries()) {
    assert(Math.abs(each.x - (blocks[at]?.x ?? 0)) < 1e-9, each.id);
    assertEquals(each.rotation, blocks[at]?.rotation, each.id);
  }
});

Deno.test("planFlip: a frame carries what it holds, and a named child moves once, with its frame", () => {
  const blocks = [
    block("f", "frame", 0, 0, 400, 200),
    block("c", "shape", 0, 0, 100, 100, { parent: "f" }),
    block("o", "sticky", 600, 0, 100, 100),
  ];
  const plan = planFlip(["f", "c", "o"], "horizontal", sourceOf(blocks));
  const after = applied(blocks, plan);
  // The box runs from 0 to 700: the frame lands at 300, its child at 600, the sticky at 0.
  assertEquals(after.map((each) => each.x), [300, 600, 0]);
  assertEquals(plan.blocks.filter((each) => each.id === "c").length, 1);
  // A lone frame stays and mirrors what it holds inside it.
  const alone = applied(blocks, planFlip(["f"], "horizontal", sourceOf(blocks)));
  assertEquals(alone.map((each) => each.x), [0, 300, 600]);
});

Deno.test("planFlip: a block locked in place is left out, and so is what it holds", () => {
  const blocks = [
    block("a", "shape", 0),
    block("l", "shape", 200, 0, 100, 100, { locked: true }),
    block("b", "shape", 400),
  ];
  const plan = planFlip(["a", "l", "b"], "horizontal", sourceOf(blocks));
  assertEquals(plan.blocks.map((each) => each.id), ["a", "b"]);
  // A frame that holds a locked block moves without it.
  const framed = [
    block("f", "frame", 0, 0, 400, 200),
    block("k", "shape", 0, 0, 100, 100, { parent: "f", locked: true }),
    block("m", "shape", 300, 0, 100, 100, { parent: "f" }),
  ];
  const inside = planFlip(["f"], "horizontal", sourceOf(framed));
  // The frame is its own center line, so only what it holds that may move does.
  assertEquals(inside.blocks.map((each) => each.id), ["m"]);
  // Only locked blocks named flip to nothing.
  assertEquals(planFlip(["l"], "horizontal", sourceOf(blocks)).blocks, []);
});

Deno.test("planFlip: ends on mirrored blocks take the mirrored anchor, and bends between them mirror", () => {
  const blocks = [block("a", "shape", 0), block("b", "shape", 200), block("s", "sticky", 600)];
  const connectors: FlipConnector[] = [
    {
      id: "ab",
      from: "a",
      to: "b",
      fromAnchor: "right",
      toAnchor: "left",
      waypoints: [
        { x: 150, y: 50 },
      ],
    },
    { id: "as", from: "a", to: "s", fromAnchor: { x: 0.25, y: 0.5 }, toAnchor: "top" },
    { id: "fr", from: { x: 1000, y: 1000 }, to: "b", fromAnchor: "auto", toAnchor: "auto" },
  ];
  const plan = planFlip(["a", "b"], "horizontal", sourceOf(blocks, connectors));
  assertEquals(plan.ends, [
    { connector: "ab", end: "from", block: "a", anchor: "left" },
    { connector: "ab", end: "to", block: "b", anchor: "right" },
    { connector: "as", end: "from", block: "a", anchor: { x: 0.75, y: 0.5 } },
  ]);
  // The box runs from 0 to 300, so a bend at 150 stays and one at 100 would go to 200.
  assertEquals(plan.lines, [{ connector: "ab", points: [{ x: 150, y: 50 }] }]);
  // A lone shape mirrors its own ends too.
  const alone = planFlip(["a"], "vertical", sourceOf(blocks, connectors));
  assertEquals(alone.ends, []);
  const topped: FlipConnector[] = [{
    id: "c",
    from: "a",
    to: "s",
    fromAnchor: "top",
    toAnchor: "top",
  }];
  assertEquals(planFlip(["a"], "vertical", sourceOf(blocks, topped)).ends, [
    { connector: "c", end: "from", block: "a", anchor: "bottom" },
  ]);
  // A lone sticky's ends stay.
  assertEquals(planFlip(["s"], "vertical", sourceOf(blocks, topped)).ends, []);
});

Deno.test("mirroredAnchor: sides swap across the axis, points mirror their fraction, auto stays", () => {
  const cases: Array<[ConnectorAnchor, ConnectorAnchor, ConnectorAnchor]> = [
    ["left", "right", "left"],
    ["right", "left", "right"],
    ["top", "top", "bottom"],
    ["bottom", "bottom", "top"],
    ["auto", "auto", "auto"],
    [{ x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 0 }],
    [{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }],
  ];
  for (const [anchor, horizontal, vertical] of cases) {
    assertEquals(mirroredAnchor(anchor, "horizontal"), horizontal, JSON.stringify(anchor));
    assertEquals(mirroredAnchor(anchor, "vertical"), vertical, JSON.stringify(anchor));
  }
  const edge = mirroredAnchor({ x: 1, y: 0 }, "horizontal");
  assert(typeof edge !== "string" && !Object.is(edge.x, -0), "never minus zero");
});

Deno.test("hostile: ids not on the board, repeated, or named like prototype members flip nothing", () => {
  const blocks = [block("a", "shape", 0), block("b", "shape", 200)];
  const words = [...PROTOTYPE_WORDS, "gone", ""];
  assertEquals(planFlip(words, "horizontal", sourceOf(blocks)).blocks, []);
  // Repeated ids count once: a and a is a lone shape.
  assertEquals(planFlip(["a", "a"], "horizontal", sourceOf(blocks)).blocks, [
    { id: "a", flipX: true },
  ]);
  assertEquals(Object.hasOwn(Object.prototype, "flipX"), false);
  // A frame whose parents loop is walked once.
  const looped = [
    block("f", "frame", 0, 0, 100, 100, { parent: "g" }),
    block("g", "frame", 200, 0, 100, 100, { parent: "f" }),
  ];
  assertEquals(planFlip(["f", "g"], "horizontal", sourceOf(looped)).blocks.length, 0);
});

Deno.test("planFlip: 10,000 shapes flip as one plan, quickly", () => {
  const blocks = Array.from({ length: 10_000 }, (_, at) => block(`b${at}`, "shape", at * 120));
  const started = performance.now();
  const plan = planFlip(blocks.map((each) => each.id), "horizontal", sourceOf(blocks));
  const took = performance.now() - started;
  assertEquals(plan.blocks.length, 10_000);
  assertEquals(plan.blocks[0]?.x, 9_999 * 120);
  assertFasterThan(took, 2_000, `took ${took} ms`);
});
