/// <reference lib="dom" />
/**
 * @module
 * Tests for the level of detail half of the performance probe (../scripts/scenarioProbe.ts) and
 * the mixed board it runs on (../harness/mixedBoard.ts, #159).
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import { SHAPE } from "@notorious/plugin-shapes/model";
import {
  MIXED_FRAME_CHILDREN,
  MIXED_FRAME_CONNECTORS,
  MIXED_FRAMES,
  mixedGeneratedBoard,
  mixedKind,
  mixedNoteLines,
} from "../harness/mixedBoard.ts";
import {
  finiteNumbers,
  median,
  mostAdded,
  percentile,
  scenarioBudgets,
  type ScenarioReading,
  scenarioReading,
  SCENARIOS,
  scenarioScript,
} from "../scripts/scenarioProbe.ts";
import { scenariosPass } from "../scripts/performanceProbe/performanceProbe.ts";

Deno.test("mixed board: 10,000 blocks as the issue lists them, and 5,000 connectors", () => {
  const board = mixedGeneratedBoard(10_000);
  const count = (kind: string) => board.blocks.filter((block) => block.kind === kind).length;
  assertEquals(board.blocks.length, 10_000);
  assertEquals(count("frame"), MIXED_FRAMES);
  assertEquals(count("sticky"), 6_000);
  assertEquals(count("note"), 3_000);
  assertEquals(count(SHAPE.kind), 900);
  assertEquals(board.connectors.length, MIXED_FRAMES * MIXED_FRAME_CONNECTORS);
  const ids = new Set(board.blocks.map((block) => block.id));
  assertEquals(ids.size, board.blocks.length);
  for (const connector of board.connectors) {
    const ends = [connector.from, connector.to];
    assert(
      ends.every((end) => typeof end === "string" && ids.has(end)),
      connector.id,
    );
  }
  // Every block but the frames sits in a frame, inside it.
  const frames = new Map(
    board.blocks.filter((block) => block.kind === "frame").map((
      frame,
    ) => [frame.id, frame]),
  );
  for (const block of board.blocks) {
    if (block.kind === "frame") continue;
    const frame = frames.get(block.parent ?? "");
    assert(frame !== undefined, block.id);
    assert(
      block.x >= frame.x && block.x + block.w <= frame.x + frame.w,
      block.id,
    );
    assert(
      block.y >= frame.y && block.y + block.h <= frame.y + frame.h,
      block.id,
    );
  }
});

Deno.test("mixed board: notes hold 5 to 30 lines and a frame's children follow the pattern", () => {
  const lines = Array.from(
    { length: 3_000 },
    (_, serial) => mixedNoteLines(serial),
  );
  assertEquals(Math.min(...lines), 5);
  assertEquals(Math.max(...lines), 30);
  const kinds = Array.from(
    { length: MIXED_FRAME_CHILDREN },
    (_, index) => mixedKind(index),
  );
  assertEquals(kinds.filter((kind) => kind === "shape").length, 9);
  assertEquals(kinds.filter((kind) => kind === "note").length, 30);
  assertEquals(kinds.filter((kind) => kind === "sticky").length, 60);
  for (const value of NUMERIC_EDGES) {
    const made = mixedNoteLines(value);
    assert(made >= 5 && made <= 30, String(value));
  }
});

Deno.test("mixed board: any count from nothing to the most is honored, nonsense as none", () => {
  for (const count of [0, 1, 2, 99, 100, 101, 4_321]) {
    assertEquals(
      mixedGeneratedBoard(count).blocks.length,
      count,
      String(count),
    );
  }
  for (const value of NUMERIC_EDGES) {
    const blocks = mixedGeneratedBoard(value).blocks.length;
    assert(blocks >= 0 && blocks <= 10_000, `${value}: ${blocks}`);
  }
});

Deno.test("scenario reading: lists from the page are read without trusting them", () => {
  assertEquals(
    finiteNumbers([1, "2", Number.NaN, null, 3, Number.POSITIVE_INFINITY]),
    [1, 3],
  );
  assertEquals(mostAdded([0, 4, 4, 10, 2, 3]), 6);
  assertEquals(mostAdded([5]), 0);
  assertEquals(mostAdded([]), 0);
  assertEquals(median([]), 0);
  assertEquals(median([3, 1, 2]), 2);
  assertEquals(median([4, 1, 2, 3]), 2.5);
  for (const value of VALUE_EDGES) {
    const reading = scenarioReading("A", value);
    assertEquals(reading.frames, undefined);
    assertEquals(reading.cameraMoved, false);
    assertEquals(reading.longTasks.count, 0);
  }
});

/**
 * A recording of a steady run at `fps` with one long task, `drawCalls` a frame and `cards`.
 */
function recording(fps: number, drawCalls: number, cards: readonly number[]) {
  const times = Array.from(
    { length: fps * 3 + 1 },
    (_, index) => index * (1_000 / fps),
  );
  return {
    times,
    drawCalls: times.map(() => drawCalls),
    cards,
    longTasks: [12],
    cameraMoved: true,
  };
}

Deno.test("scenario budgets: each budget takes its worst scenario", () => {
  const budgets = {
    budgets: [
      { id: "canvas.pan-zoom.fps", limit: 60, kind: "min", unit: "fps" },
      { id: "canvas.lod.p99-frame", limit: 16.7, kind: "max", unit: "ms" },
      { id: "canvas.lod.long-task", limit: 50, kind: "max", unit: "ms" },
      {
        id: "canvas.lod.far-draw-calls",
        limit: 50,
        kind: "max",
        unit: "count",
      },
      {
        id: "canvas.lod.cards-per-frame",
        limit: 6,
        kind: "max",
        unit: "count",
      },
      {
        id: "canvas.selection.p95-frame",
        limit: 16.7,
        kind: "max",
        unit: "ms",
      },
      { id: "canvas.selection.hover", limit: 1, kind: "max", unit: "ms" },
    ],
  };
  const good: ScenarioReading[] = SCENARIOS.map((scenario) =>
    scenarioReading(
      scenario,
      scenario === "E"
        ? { ...recording(120, 2, [0, 4, 8]), hoverMs: [0.3], selected: 10_000 }
        : recording(120, 2, [0, 4, 8]),
    )
  );
  const verdicts = scenarioBudgets(budgets, good);
  assert(
    verdicts.every((verdict) => verdict["passes"] === true),
    JSON.stringify(verdicts),
  );
  assert(scenariosPass({ budgets: verdicts }));
  // One scenario too slow, with too many draw calls in A, or too many cards a frame.
  const slow = [
    ...good.slice(0, 3),
    scenarioReading("D", recording(30, 2, [0])),
  ];
  const fps = scenarioBudgets(budgets, slow).find((verdict) =>
    verdict["id"] === "canvas.pan-zoom.fps"
  );
  assertEquals(fps?.["passes"], false);
  const draws = [
    scenarioReading("A", recording(120, 400, [0])),
    ...good.slice(1),
  ];
  const calls = scenarioBudgets(budgets, draws).find((verdict) =>
    verdict["id"] === "canvas.lod.far-draw-calls"
  );
  assertEquals(calls?.["reading"], 400);
  assertEquals(calls?.["passes"], false);
  const burst = [
    ...good.slice(0, 1),
    scenarioReading("B", recording(120, 2, [0, 9])),
    ...good.slice(2),
  ];
  assertEquals(
    scenarioBudgets(budgets, burst).find((verdict) =>
      verdict["id"] === "canvas.lod.cards-per-frame"
    )?.["passes"],
    false,
  );
  // A scenario missing, or one whose camera never moved, passes nothing it is under.
  assert(
    scenarioBudgets(budgets, good.slice(1)).filter((verdict) =>
      !String(verdict["id"]).startsWith("canvas.selection")
    ).every((verdict) => verdict["passes"] === false),
  );
  const still = good.map((reading) => ({ ...reading, cameraMoved: false }));
  assert(
    scenarioBudgets(budgets, still).every((verdict) => verdict["passes"] === false),
  );
  // No budgets file, no pass.
  assert(
    scenarioBudgets(null, good).every((verdict) => verdict["passes"] === false),
  );
  assert(!scenariosPass({ budgets: [] }));
  assert(!scenariosPass("nonsense"));
  assert(scenariosPass(null), "not measured is not failed");
});

Deno.test("scenario budgets: everything selected is held to its own frame and hover budgets (#1105)", () => {
  const budgets = {
    budgets: [
      {
        id: "canvas.selection.p95-frame",
        limit: 16.7,
        kind: "max",
        unit: "ms",
      },
      { id: "canvas.selection.hover", limit: 1, kind: "max", unit: "ms" },
    ],
  };
  const run = (fps: number, hover: number[], selected: number) =>
    scenarioReading("E", {
      ...recording(fps, 2, [0]),
      hoverMs: hover,
      selected,
    });
  const verdict = (reading: ScenarioReading, id: string) =>
    scenarioBudgets(budgets, [reading]).find((entry) => entry["id"] === id);
  const good = run(120, [0.2, 0.4, 0.5], 10_000);
  assertEquals(verdict(good, "canvas.selection.p95-frame")?.["passes"], true);
  assertEquals(verdict(good, "canvas.selection.hover")?.["passes"], true);
  // Slow frames or a slow move fail; so does a run that did not select the board or moved nothing.
  assertEquals(
    verdict(run(30, [0.2], 10_000), "canvas.selection.p95-frame")?.["passes"],
    false,
  );
  assertEquals(
    verdict(run(120, [0.2, 3], 10_000), "canvas.selection.hover")?.["passes"],
    false,
  );
  assertEquals(
    verdict(run(120, [0.2], 12), "canvas.selection.p95-frame")?.["passes"],
    false,
  );
  assertEquals(
    verdict(run(120, [], 10_000), "canvas.selection.hover")?.["passes"],
    false,
  );
  assertEquals(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.95), 10);
  assertEquals(percentile([], 0.95), 0);
  assertEquals(percentile([5], 0.5), 5);
  // The level of detail budgets do not read scenario E.
  const lod = scenarioBudgets(
    {
      budgets: [{
        id: "canvas.lod.p99-frame",
        limit: 16.7,
        kind: "max",
        unit: "ms",
      }],
    },
    (["A", "B", "C", "D"] as const).map((scenario) =>
      scenarioReading(scenario, recording(120, 2, [0]))
    ),
  );
  assertEquals(
    lod.find((entry) => entry["id"] === "canvas.lod.p99-frame")?.["passes"],
    true,
  );
});

Deno.test("scenario script: each scenario's script names it and nothing from outside", () => {
  for (const scenario of SCENARIOS) {
    const script = scenarioScript(scenario, 1_000);
    assert(script.includes(`const scenario = "${scenario}"`));
    assert(script.includes("const duration = 1000"));
  }
});
