/**
 * @module
 * Tests of `fitPlanOf` (#3281, ADR-0087), what Fit height to content does with some blocks: a
 * note fitted at its card's measured height with its box kept (a frame's member as well), and each
 * thing left alone counted under its real reason: locked, held by someone else, folded, a card
 * never drawn, a read only board. Ids that are no block, prototype names included, are no
 * candidates.
 */
import { assertEquals } from "@std/assert";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { fitPlanOf, type FitSource } from "../src/fitPlan.ts";

/**
 * A block of `kind` at 10,20, 300 wide and 400 high, with `fields` over it.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 10,
    y: 20,
    w: 300,
    h: 400,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A scene over `blocks` whose cards measured `heights`, with the ids locked or held named.
 */
function source(
  blocks: readonly SceneBlock[],
  heights: Readonly<Record<string, number>>,
  options: { locked?: string; held?: string; readOnly?: boolean } = {},
): FitSource {
  const byId = new Map(blocks.map((each) => [each.id, each]));
  return {
    block: (id) => byId.get(id),
    locked: (id) => id === options.locked,
    lockedBy: (id) => id === options.held ? "Ana" : undefined,
    readOnly: options.readOnly === true,
    contentHeight: (id) => Object.hasOwn(heights, id) ? heights[id] : undefined,
  };
}

const NOTES = [
  block("n1", "note"),
  block("n2", "note", { x: 400 }),
  block("inner", "note", { parent: "frame" }),
  block("frame", "frame"),
];

Deno.test("fit plan: notes are stored at their measured heights, their boxes kept, a frame's member too", () => {
  const plan = fitPlanOf(source(NOTES, { n1: 123.4, n2: 250, inner: 90 }), [
    "n1",
    "n2",
    "inner",
    "frame",
  ]);
  assertEquals(plan.changes, [
    { id: "n1", x: 10, y: 20, w: 300, h: 123 },
    { id: "n2", x: 400, y: 20, w: 300, h: 250 },
    { id: "inner", x: 10, y: 20, w: 300, h: 90 },
  ]);
  assertEquals([plan.locked, plan.held, plan.folded, plan.unmeasured, plan.readOnly], [
    0,
    0,
    0,
    0,
    false,
  ]);
});

Deno.test("fit plan: locked, held, folded and never drawn are each counted for their own reason", () => {
  const blocks = [
    block("a", "note"),
    block("b", "note"),
    block("c", "note", { collapsed: true }),
    block("d", "note"),
    block("e", "note"),
  ];
  const plan = fitPlanOf(
    source(blocks, { a: 100, b: 100, c: 100, e: 100 }, { locked: "a", held: "b" }),
    ["a", "b", "c", "d", "e"],
  );
  assertEquals(plan.changes.map((change) => change.id), ["e"]);
  assertEquals([plan.locked, plan.held, plan.folded, plan.unmeasured], [1, 1, 1, 1]);
});

Deno.test("fit plan: nothing is fitted on a read only board, and the plan says so", () => {
  const plan = fitPlanOf(source(NOTES, { n1: 100 }, { readOnly: true }), ["n1"]);
  assertEquals(plan.changes, []);
  assertEquals(plan.readOnly, true);
});

Deno.test("fit plan: a kind with its own height, ids that are no block and prototype names are no candidates", () => {
  const plan = fitPlanOf(source(NOTES, { n1: 100, frame: 100 }), [
    "frame",
    "missing",
    "",
    "__proto__",
    "constructor",
    "toString",
    "hasOwnProperty",
  ]);
  assertEquals(plan.changes, []);
  assertEquals([plan.locked, plan.held, plan.folded, plan.unmeasured], [0, 0, 0, 0]);
});

Deno.test("fit plan: ten thousand ids cost one pass and fit the notes among them", () => {
  const ids = Array.from({ length: 10_000 }, (_, at) => `id${at}`);
  const plan = fitPlanOf(source(NOTES, { n1: 100 }), ["n1", ...ids]);
  assertEquals(plan.changes.map((change) => change.id), ["n1"]);
});
