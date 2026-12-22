import { assert, assertEquals, assertMatch, assertNotEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { BOARD_SIZES, generateRelationshipBoard } from "../relationshipBoards.ts";
import {
  analyze,
  cycleThrough,
  inside,
  shortestPath,
  withinTwoSteps,
} from "../relationshipAnalysis.ts";
import { type LinkDirection, readGraph, type RelationshipGraph } from "../relationshipGraph.ts";
import { relationshipQuestions } from "../relationshipQuestions.ts";
import { ArgumentOutOfRangeError, NotFoundError } from "@notorious/validation/errors";

/**
 * A graph of stickies made by hand: `blocks` as `[id, parent]` and `links` as
 * `[from, to, direction]`.
 */
function graphOf(
  blocks: readonly (readonly [string, string | null])[],
  links: readonly (readonly [string, string, LinkDirection?])[],
  frames: readonly string[] = [],
): RelationshipGraph {
  return {
    board: "01K0000000000000000000BRD0",
    seq: 1,
    blocks: blocks.map(([id, parent]) => ({
      id,
      kind: frames.includes(id) ? "frame" : "sticky",
      label: `Label ${id}`,
      parent,
    })),
    links: links.map(([from, to, direction], index) => ({
      id: `link${index}`,
      from,
      to,
      direction: direction ?? "forward",
      dashed: false,
      label: "",
    })),
    freeEnds: 0,
  };
}

Deno.test("relationship boards: each size holds exactly that many blocks, the same every time", () => {
  for (const size of [2, 100, 1_000]) {
    const board = generateRelationshipBoard(size);
    assertEquals(board.reply.blocks.length, size);
    assertEquals(
      JSON.stringify(generateRelationshipBoard(size).answer),
      JSON.stringify(board.answer),
    );
  }
  assertNotEquals(
    JSON.stringify(generateRelationshipBoard(100, 7).answer),
    JSON.stringify(generateRelationshipBoard(100).answer),
  );
  assertEquals(BOARD_SIZES, [100, 1_000, 10_000]);
});

Deno.test("relationship boards: real ids, unique labels, frames, cycles, hubs and loners", () => {
  const board = generateRelationshipBoard(1_000);
  const graph = readGraph(board.reply);
  for (const block of board.reply.blocks) assertMatch(block.id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  for (const connector of board.reply.connectors) {
    assertMatch(connector.id, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  }
  assertMatch(board.reply.board, /^[0-9A-HJKMNP-TV-Z]{26}$/);
  assertEquals(new Set(graph.blocks.map((block) => block.label)).size, graph.blocks.length);
  const words = graph.blocks.map((block) => block.label.split(" ").length);
  assert(Math.min(...words) >= 1 && Math.max(...words) <= 12);
  const frames = graph.blocks.filter((block) => block.kind === "frame");
  assert(frames.length >= 20);
  assert(frames.some((frame) => frame.parent !== null), "a frame inside a frame");
  // Some notes carry long bodies that only the JSON holds.
  assert(board.reply.blocks.some((block) => block.text.length > 400));
  const analysis = analyze(graph);
  assert(graph.blocks.some((block) => cycleThrough(analysis, block.id).size >= 3));
  assert(Math.max(...analysis.touches.values()) >= 8, "a hub");
  const loners = graph.blocks.filter((block) =>
    block.kind !== "frame" && !analysis.touches.has(block.id)
  );
  assert(loners.length >= 20);
  for (const look of ["forward", "both", "none"] as const) {
    assert(graph.links.some((link) => link.direction === look), look);
  }
  assert(graph.links.some((link) => link.dashed));
  assert(graph.links.some((link) => link.label !== ""));
  assertEquals(graph.freeEnds, 0);
});

Deno.test("relationship boards: a size out of range or not whole is refused", () => {
  for (const size of [...NUMERIC_EDGES, 1, 100_001, 2.5]) {
    if (Number.isInteger(size) && size >= 2 && size <= 100_000) continue;
    assertThrows(() => generateRelationshipBoard(size), ArgumentOutOfRangeError);
  }
});

Deno.test("relationship analysis: steps, cycles, paths and frames are worked out exactly", () => {
  const graph = graphOf(
    [["frame", null], ["inner", "frame"], ["a", "frame"], ["b", "inner"], ["c", null], [
      "d",
      null,
    ], ["e", null]],
    [["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"], ["d", "a"], ["e", "d", "none"], [
      "c",
      "e",
      "both",
    ]],
    ["frame", "inner"],
  );
  const analysis = analyze(graph);
  assertEquals([...withinTwoSteps(analysis, "a")].sort(), ["b", "c", "d", "e"]);
  assertEquals([...cycleThrough(analysis, "a")].sort(), ["a", "b", "c", "d", "e"]);
  // Two shortest paths lead from a to d, one through b and one through c.
  assertEquals(shortestPath(analysis, "a", "d").count, 2);
  assertEquals(shortestPath(analysis, "a", "d").path.length, 3);
  assertEquals(shortestPath(analysis, "a", "a"), { path: [], count: 0 });
  assertEquals(shortestPath(analysis, "a", "missing"), { path: [], count: 0 });
  assertEquals([...inside(analysis, "frame")].sort(), ["a", "b", "inner"]);
  assertEquals(analysis.touches.get("e"), 2);
  // A plain line leads nowhere, so e reaches d only through nothing it points at.
  assertEquals([...(analysis.next.get("e") ?? [])], ["c"]);
});

Deno.test("relationship analysis: a block with no arrows reaches nothing and is in no cycle", () => {
  const analysis = analyze(graphOf([["a", null], ["b", null]], [["a", "b", "none"]]));
  assertEquals(withinTwoSteps(analysis, "a").size, 0);
  assertEquals(cycleThrough(analysis, "a").size, 0);
  assertEquals(shortestPath(analysis, "a", "b").count, 0);
});

Deno.test("relationship analysis: parents that loop leave the blocks at the top, never a hang", () => {
  const analysis = analyze(graphOf([["a", "b"], ["b", "a"], ["c", "a"]], [], ["a", "b"]));
  assertEquals([...inside(analysis, "a")], ["c"]);
  assertEquals(inside(analysis, "b").size, 0);
});

Deno.test("relationship questions: twelve questions name blocks by label and never hold an answer", () => {
  const graph = readGraph(generateRelationshipBoard(1_000).reply);
  const answered = relationshipQuestions(graph);
  // Every name in quotes is a real label, and asking twice asks the same.
  assertEquals(answered.map((entry) => entry.id), [
    "q1",
    "q2",
    "q3",
    "q4",
    "q5",
    "q6",
    "q7",
    "q8",
    "q9",
    "q10",
    "q11",
    "q12",
  ]);
  const labels = new Set(graph.blocks.map((block) => block.label));
  for (const { question, answer } of answered) {
    const named = [...question.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? "");
    for (const label of named) assert(labels.has(label), label);
    assert(!question.includes(answer), question);
    assert(!/\b01[0-9A-Z]{24}\b/.test(question), "no block id in a question");
  }
  assertEquals(JSON.stringify(relationshipQuestions(graph)), JSON.stringify(answered));
});

Deno.test("relationship questions: a board without what a question needs is refused by name", () => {
  const graph = graphOf([["a", null], ["b", null]], [["a", "b"]]);
  assertThrows(() => relationshipQuestions(graph), NotFoundError, "the board has no");
});
