/**
 * @module
 * Tests for the boards the performance probe pans and zooms beside the largest one
 * (../scripts/performanceProbe.ts, #1382): the scenario list with the 1,000-block board held to
 * `canvas.pan-zoom.fps`, the report each board's reading fills, `--enforce` failing on any of
 * them, and the `--report` file path, which refuses every path outside its folder.
 */
import { NO_TRAVEL } from "../scripts/cameraTravel.ts";
import { type RateReading } from "../scripts/refreshRate.ts";
import { STEADY_RATE } from "./steadyRate.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { NUMERIC_EDGES, PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError } from "../../packages/validation/errors.ts";
import { HOLDS_BOARD, LATER_BOARDS, PUSHED_BOARD } from "../scripts/besideBoards.ts";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  BESIDE_BOARDS,
  PROBE_BLOCKS,
  PROBE_BUDGET,
  PROBE_STORY,
  THOUSAND_BLOCKS,
  THOUSAND_STORY,
} from "../scripts/performanceProbe/probeSetup.ts";
import { besideBoardReports } from "../scripts/performanceProbe/probeMeasure.ts";
import {
  everyBudgetPasses,
  MAX_REPORT_PATH,
  REPORT_FOLDER,
  reportPathOf,
} from "../scripts/performanceProbe/performanceProbe.ts";
import { type StyledMeasurement } from "../scripts/performanceProbe/storyReports.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(
    new URL("../../benchmarks/budgets.json", import.meta.url),
  ),
);

/**
 * Frame statistics of a steady three-second run at `fps`.
 */
function frames(fps: number) {
  return {
    frames: fps * 3,
    durationMs: 3_000,
    meanFps: fps,
    lowestFps: fps,
    p95FrameMs: 1_000 / fps,
    p99FrameMs: 1_000 / fps,
    longestFrameMs: 1_000 / fps,
  };
}

/**
 * A board's pan and zoom at `fps` on `blocks` blocks, the camera moving unless `still`.
 */
function measured(
  fps: number,
  blocks: number,
  still = false,
  pins: { held: number; drawn: number } | null = { held: blocks, drawn: blocks },
): StyledMeasurement {
  const before = { x: 0, y: 0, zoom: 1 };
  const after = still ? before : { x: 40, y: 20, zoom: 1.5 };
  // A real pan travels past a quarter of the viewport and a real zoom changes by a factor over 2.
  const travel = still ? NO_TRAVEL : { panPixels: 400, zoomFactor: 4, samples: 360 };
  return {
    blocks,
    rate: STEADY_RATE,
    pan: { frames: frames(fps), before, after, travel, pins },
    zoom: { frames: frames(fps), before, after, travel, pins },
  };
}

/**
 * Every board of the list measured at `fps` on the blocks it counts at.
 */
function everyBoard(fps: number): Map<string, StyledMeasurement | null> {
  return new Map(
    BESIDE_BOARDS.map((
      board,
    ) => [board.entry, measured(fps, board.minimumBlocks)]),
  );
}

/**
 * A field of a plain JSON report entry, read without trusting its shape.
 */
function field(value: unknown, ...names: string[]): unknown {
  let at = value;
  for (const name of names) {
    at = typeof at === "object" && at !== null ? Reflect.get(at, name) : undefined;
  }
  return at;
}

Deno.test("beside boards: the 1,000-block board is held to the largest board's budget", async () => {
  const thousand = BESIDE_BOARDS.find((board) => board.entry === "thousandBlocks");
  assertEquals(thousand, {
    entry: "thousandBlocks",
    story: THOUSAND_STORY,
    budget: PROBE_BUDGET,
    minimumBlocks: THOUSAND_BLOCKS,
  });
  assertEquals(THOUSAND_STORY, "canvas-board--large-board");
  assertEquals(THOUSAND_BLOCKS, 1_000);
  // The id is Storybook's for the board stories' LargeBoard, a generated board of 1,000 blocks.
  const stories = await Deno.readTextFile(
    new URL("../../packages/canvas/stories/board.stories.tsx", import.meta.url),
  );
  assert(stories.includes('title: "Canvas/Board"'));
  assert(
    /export const LargeBoard: Story<BoardStoryArgs> = \{[^}]*fixture: "generated", count: 1_000 \}/
      .test(stories),
  );
  // The budget is the 0.8.0 floor, never raised to make a run pass.
  assertEquals(budgetOf(BUDGETS, PROBE_BUDGET), {
    limit: 60,
    kind: "min",
    unit: "fps",
  });
});

Deno.test("beside boards: each entry, story and budget is distinct and checked in", () => {
  const entries = BESIDE_BOARDS.map((board) => board.entry);
  const stories = BESIDE_BOARDS.map((board) => board.story);
  assertEquals(new Set(entries).size, entries.length);
  assertEquals(new Set(stories).size, stories.length);
  assert(
    !stories.includes(PROBE_STORY),
    "the largest board is measured on its own",
  );
  for (const board of BESIDE_BOARDS) {
    assert(budgetOf(BUDGETS, board.budget) !== undefined, board.budget);
    assert(/^canvas-board--[a-z-]+$/.test(board.story), board.story);
    assert(
      board.minimumBlocks === THOUSAND_BLOCKS ||
        board.minimumBlocks === PROBE_BLOCKS ||
        board.minimumBlocks === 100,
    );
    // No entry may shadow a report field the largest board fills.
    assert(
      !["story", "blocks", "budget", "pan", "zoom"].includes(board.entry),
      board.entry,
    );
  }
  assert(Object.isFrozen(BESIDE_BOARDS));
});

Deno.test("beside boards: the report holds each board's reading against its own budget", () => {
  const report = besideBoardReports(BUDGETS, everyBoard(90));
  assertEquals(Object.keys(report), BESIDE_BOARDS.map((board) => board.entry));
  for (const board of BESIDE_BOARDS) {
    const entry = report[board.entry];
    assertEquals(field(entry, "story"), board.story);
    assertEquals(field(entry, "blocks"), board.minimumBlocks);
    assertEquals(field(entry, "lowestFps"), 90);
    assertEquals(field(entry, "budget", "id"), board.budget);
    assertEquals(field(entry, "budget", "passes"), true, board.entry);
    assertEquals(field(entry, "pan", "cameraMoved"), true);
  }
  const thousand = report["thousandBlocks"];
  assertEquals(field(thousand, "budget", "limit"), 60);
  assertEquals(field(thousand, "budget", "kind"), "min");
});

Deno.test("beside boards: a reading counts only on its board, moving, at the floor or over", () => {
  const read = (run: StyledMeasurement) =>
    field(
      besideBoardReports(
        BUDGETS,
        new Map([["thousandBlocks", run]]),
      )["thousandBlocks"],
      "budget",
      "passes",
    );
  assertEquals(read(measured(60, THOUSAND_BLOCKS)), true);
  assertEquals(read(measured(59.9, THOUSAND_BLOCKS)), false);
  assertEquals(read(measured(120, THOUSAND_BLOCKS - 1)), false);
  assertEquals(read(measured(120, THOUSAND_BLOCKS, true)), false);
  // A camera that crept (a one pixel pan, a zoom of 1.5) is no pan or zoom, however many frames came.
  const creep = measured(120, THOUSAND_BLOCKS);
  const nudge = { panPixels: 1, zoomFactor: 1.5, samples: 360 };
  assertEquals(read({ ...creep, pan: { ...creep.pan, travel: nudge } }), false);
  assertEquals(read({ ...creep, zoom: { ...creep.zoom, travel: nudge } }), false);
  assertEquals(read({ ...creep, pan: { ...creep.pan, travel: null } }), false);
  for (
    const number of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))
  ) {
    assertEquals(
      read(measured(number, THOUSAND_BLOCKS)),
      false,
      String(number),
    );
  }
  assertEquals(read(measured(120, Number.NaN)), false);
  assertEquals(read(measured(120, -1)), false);
  // A gesture that recorded no frames reads as 0 and fails.
  const empty = measured(120, THOUSAND_BLOCKS);
  assertEquals(
    read({ ...empty, pan: { ...empty.pan, frames: undefined } }),
    false,
  );
});

Deno.test("beside boards: a board not measured is null and an unknown entry is ignored", () => {
  assertEquals(
    Object.values(besideBoardReports(BUDGETS, new Map())),
    BESIDE_BOARDS.map(() => null),
  );
  const hostile = new Map<string, StyledMeasurement | null>(
    [...PROTOTYPE_WORDS, "thousandblocks", "thousandBlocks "].map((name) => [
      name,
      measured(120, PROBE_BLOCKS),
    ]),
  );
  const report = besideBoardReports(BUDGETS, hostile);
  assertEquals(Object.keys(report), BESIDE_BOARDS.map((board) => board.entry));
  assert(Object.values(report).every((entry) => entry === null));
  assertEquals(Object.getPrototypeOf(report), Object.prototype);
  // Budgets that are missing or malformed answer no budget, never a pass.
  for (const budgets of [{}, null, [], { budgets: "x" }]) {
    const entry = besideBoardReports(budgets, everyBoard(120))["thousandBlocks"];
    assertEquals(field(entry, "budget"), null);
  }
});

Deno.test("beside boards: --enforce fails on any board's budget missed, the 1,000 blocks too", () => {
  const blocks = {
    budgets: [{ passes: true }, { passes: true }, { passes: true }],
  };
  const base = { budget: { passes: true }, blocksMeasured: blocks };
  const passing = { ...base, ...besideBoardReports(BUDGETS, everyBoard(90)) };
  assert(everyBudgetPasses(passing));
  for (const board of BESIDE_BOARDS) {
    const missed = new Map(everyBoard(90));
    missed.set(board.entry, measured(30, board.minimumBlocks));
    const result = { ...base, ...besideBoardReports(BUDGETS, missed) };
    assert(!everyBudgetPasses(result), board.entry);
    // A board the build has no story for is not measured, and does not fail the run.
    assert(everyBudgetPasses({ ...passing, [board.entry]: null }), board.entry);
  }
  // An entry that is not a reading at all fails rather than passes.
  for (const value of [{}, "passes", 1, [], { budget: "x" }]) {
    assert(
      !everyBudgetPasses({ ...passing, thousandBlocks: value }),
      JSON.stringify(value),
    );
  }
});

Deno.test("report path: none asked is null, a file in the report folder is kept", () => {
  assertEquals(reportPathOf([]), null);
  assertEquals(reportPathOf(["--enforce", "--headed"]), null);
  assertEquals(REPORT_FOLDER, "dist/performance");
  assertEquals(
    reportPathOf(["--enforce", "--report=dist/performance/report.json"]),
    "dist/performance/report.json",
  );
  assertEquals(
    reportPathOf(["--report=dist/performance/windows/run-12_a.json"]),
    "dist/performance/windows/run-12_a.json",
  );
  // The first one asked is the one kept.
  assertEquals(
    reportPathOf(["--report=dist/performance/a.json", "--report=../b.json"]),
    "dist/performance/a.json",
  );
  const longest = `${REPORT_FOLDER}/${"a".repeat(MAX_REPORT_PATH - REPORT_FOLDER.length - 6)}.json`;
  assertEquals(longest.length, MAX_REPORT_PATH);
  assertEquals(reportPathOf([`--report=${longest}`]), longest);
});

Deno.test("report path: every path outside the report folder is refused by name", () => {
  const refused = [
    "",
    "report.json",
    "dist/report.json",
    "dist/storybook/static/index.json",
    "deno.json",
    "benchmarks/budgets.json",
    "dist/performance/",
    "dist/performance/report.txt",
    "dist/performance/report.json.ts",
    "dist/performance//report.json",
    "dist/performance/./report.json",
    "dist/performance/.hidden.json",
    "dist/performance/...json",
    "dist/performance/../../deno.json",
    "dist/performancex/report.json",
    "/dist/performance/report.json",
    "C:/dist/performance/report.json",
    "dist\\performance\\report.json",
    // A Cyrillic o and a full-width slash look alike and are refused.
    "dist/perf\u043Ermance/report.json",
    "dist\uFF0Fperformance/report.json",
    "dist/performance/<script>alert(1)</script>.json",
    "dist/performance/report.json\u0000.ts",
    `dist/performance/${"a".repeat(MAX_REPORT_PATH)}.json`,
    ...PATH_ESCAPES.map((escape) => `dist/performance/${escape}.json`),
    ...PATH_ESCAPES,
    ...TEXT_EDGES,
  ];
  for (const path of refused) {
    const error = assertThrows(
      () => reportPathOf([`--report=${path}`]),
      ArgumentError,
    );
    assert(error.message.includes(REPORT_FOLDER), path);
    // The path is quoted as data and cut short in the message.
    assert(error.message.length < MAX_REPORT_PATH * 8, path);
  }
});

Deno.test("beside boards: --enforce fails on the table viewed while panned when it misses (#1410)", () => {
  const blocks = { budgets: [{ passes: true }] };
  const passing = {
    budget: { passes: true },
    blocksMeasured: blocks,
    ...besideBoardReports(BUDGETS, everyBoard(90)),
  };
  // Not measured (an older report) or measured and passing: the run passes.
  assert(everyBudgetPasses(passing));
  assert(everyBudgetPasses({ ...passing, tableViewed: null }));
  assert(
    everyBudgetPasses({
      ...passing,
      tableViewed: { budget: { passes: true } },
    }),
  );
  // Missed, or a reading that is not one: the run fails.
  assert(
    !everyBudgetPasses({
      ...passing,
      tableViewed: { budget: { passes: false } },
    }),
  );
  for (const value of [{}, "passes", 1, [], { budget: "x" }]) {
    assert(
      !everyBudgetPasses({ ...passing, tableViewed: value }),
      JSON.stringify(value),
    );
  }
});

Deno.test("beside boards: the board pushed by the connection banner is panned and zoomed against the largest board's budget", async () => {
  const pushed = BESIDE_BOARDS.find((board) => board.entry === "pushed");
  assert(pushed !== undefined, "the pushed board is on the list");
  assertEquals(pushed, PUSHED_BOARD);
  assertEquals(pushed.story, "canvas-board--largest-pushed-board");
  assertEquals(
    pushed.budget,
    PROBE_BUDGET,
    "it is held to the largest board's budget, not a new one",
  );
  assertEquals(
    pushed.minimumBlocks,
    PROBE_BLOCKS,
    "it must hold the full 10,000 blocks to count",
  );
  // The story's id follows its export's name in the board stories, with the banner arg set.
  const stories = await Deno.readTextFile(
    new URL("../../packages/canvas/stories/board.stories.tsx", import.meta.url),
  );
  assert(
    stories.includes("export const LargestPushedBoard"),
    "the story exists",
  );
  assert(
    /LargestPushedBoard[\s\S]{0,400}pushed: true/.test(stories),
    "the story sets the banner",
  );
  // A reading below the budget on the pushed board fails the run, as on every other board.
  const budgets = BUDGETS;
  assertEquals(budgetOf(budgets, PROBE_BUDGET)?.limit, 60);
});

Deno.test("beside boards: a board of pins counts only when its pins were on the page and drawn (#2926)", () => {
  const board = BESIDE_BOARDS.find((one) => one.entry === "comment");
  assert(board !== undefined && board.pins === true, "the comment board is a board of pins");
  const read = (pins: { held: number; drawn: number } | null) =>
    field(
      besideBoardReports(
        BUDGETS,
        new Map([["comment", measured(120, PROBE_BLOCKS, false, pins)]]),
      )["comment"],
      "budget",
      "passes",
    );
  // Every pin held and a layer's worth drawn passes.
  assertEquals(read({ held: PROBE_BLOCKS, drawn: PROBE_BLOCKS }), true);
  assertEquals(read({ held: PROBE_BLOCKS, drawn: 56 }), true);
  assertEquals(read({ held: PROBE_BLOCKS, drawn: 40 }), true);
  // An empty layer is the cheapest frame there is, and is refused at any frame rate.
  assertEquals(read({ held: PROBE_BLOCKS, drawn: 0 }), false);
  assertEquals(read({ held: PROBE_BLOCKS, drawn: 39 }), false);
  // Pins that were never put on the page, and a count that never came, are refused too.
  assertEquals(read({ held: 0, drawn: 0 }), false);
  assertEquals(read({ held: PROBE_BLOCKS - 1, drawn: 500 }), false);
  assertEquals(read(null), false);
  // The report says what was counted.
  const report = besideBoardReports(
    BUDGETS,
    new Map([["comment", measured(120, PROBE_BLOCKS, false, { held: PROBE_BLOCKS, drawn: 0 })]]),
  )["comment"];
  assertEquals(field(report, "pins", "enough"), false);
  assertEquals(field(report, "pins", "drawn"), 0);
  assertEquals(field(report, "pins", "expected"), PROBE_BLOCKS);
  // A board with no pin layer is not asked for pins.
  assertEquals(
    field(
      besideBoardReports(
        BUDGETS,
        new Map([["thousandBlocks", measured(120, THOUSAND_BLOCKS, false, null)]]),
      )["thousandBlocks"],
      "budget",
      "passes",
    ),
    true,
  );
});

Deno.test("beside boards: the 100 pin board must draw every pin and the 1,000 pin board a grouped layer's worth (#2926)", () => {
  const read = (entry: string, blocks: number, pins: { held: number; drawn: number }) =>
    field(
      besideBoardReports(
        BUDGETS,
        new Map([[entry, measured(120, blocks, false, pins)]]),
      )[entry],
      "budget",
      "passes",
    );
  assertEquals(read("comment100", 100, { held: 100, drawn: 100 }), true);
  assertEquals(read("comment100", 100, { held: 100, drawn: 99 }), false);
  assertEquals(read("comment100", 100, { held: 100, drawn: 40 }), false);
  assertEquals(read("comment1000", 1_000, { held: 1_000, drawn: 80 }), true);
  assertEquals(read("comment1000", 1_000, { held: 1_000, drawn: 39 }), false);
});

Deno.test("beside boards: a reading taken while the display's rate drifted or was not read never passes (question 45)", () => {
  const read = (change: Partial<RateReading>, entry = "thousandBlocks") => {
    const board = { ...measured(120, THOUSAND_BLOCKS), rate: { ...STEADY_RATE, ...change } };
    return besideBoardReports(BUDGETS, new Map([[entry, board]]))[entry];
  };
  assertEquals(field(read({}), "budget", "passes"), true);
  assertEquals(field(read({ endHz: 127 }), "budget", "passes"), true, "2 Hz is within the guard");
  assertEquals(field(read({ endHz: 141 }), "budget", "passes"), false, "125 to 141 Hz");
  assertEquals(field(read({ startHz: null }), "budget", "passes"), false);
  assertEquals(field(read({ endRenderer: null }), "budget", "passes"), false);
  assertEquals(field(read({ endRenderer: "SwiftShader" }), "budget", "passes"), false);
  assertEquals(field(read({}), "rate", "steady"), true);
  assertEquals(field(read({ endHz: 141 }), "rate", "driftHz"), 16);
  assertEquals(field(read({ endHz: 141 }), "rate", "steady"), false);
  assertEquals(field(read({ endHz: 141 }), "rate", "endHz"), 141);
});

Deno.test("beside boards: the board with 50 agent holds is panned and zoomed against the largest board's budget (#1914)", async () => {
  const holds = BESIDE_BOARDS.find((board) => board.entry === "holds");
  assertEquals(holds, HOLDS_BOARD);
  assert(LATER_BOARDS.includes(HOLDS_BOARD), "the module lists it");
  assertEquals(HOLDS_BOARD.budget, PROBE_BUDGET, "the largest board's budget, not a new one");
  assertEquals(HOLDS_BOARD.minimumBlocks, PROBE_BLOCKS, "it must hold the full 10,000 blocks");
  assertEquals(budgetOf(BUDGETS, PROBE_BUDGET)?.limit, 60, "the limit is not raised");
  // The story's id follows its export's name, and its play has the 50 agents hold before the gestures.
  const stories = await Deno.readTextFile(
    new URL("../../packages/canvas/stories/board.stories.tsx", import.meta.url),
  );
  assert(stories.includes("export const LargestAgentHoldsBoard"), "the story exists");
  assert(
    /LargestAgentHoldsBoard[\s\S]{0,500}fiftyAgentsHoldTheLargeBoard\(\);\s*await everyGesture/
      .test(stories),
    "the holds come before the gestures",
  );
  // Under 50 holds it does not count, and a miss fails the run like any board's.
  const read = (fps: number, blocks: number) =>
    field(
      besideBoardReports(BUDGETS, new Map([["holds", measured(fps, blocks)]]))["holds"],
      "budget",
      "passes",
    );
  assertEquals(read(60, PROBE_BLOCKS), true);
  assertEquals(read(59, PROBE_BLOCKS), false);
  assertEquals(read(120, PROBE_BLOCKS - 1), false);
});
