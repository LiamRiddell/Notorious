/**
 * @module
 * The 4x export of the 10,000 block board in the performance probe (../scripts/boardExportProbe.ts,
 * #3447): the longest page frame is held to a checked-in budget of 50 ms, and a reading counts only
 * when the whole board was painted, over more than one frame.
 */
import { assert, assertEquals } from "@std/assert";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  BOARD_EXPORT_BUDGET,
  BOARD_EXPORT_MINIMUM_BLOCKS,
  BOARD_EXPORT_STORY,
  boardExportReport,
  exportFrameTimesOf,
  exportScaleOf,
  profileLinesOf,
} from "../scripts/boardExportProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(
    new URL("../../benchmarks/budgets.json", import.meta.url),
  ),
);

/**
 * Whether the report of `reading` passes.
 */
function passes(
  reading: { blocks: number; frames: number; p95: number; max: number },
  budgets: unknown = BUDGETS,
): boolean {
  const checked = boardExportReport(budgets, reading)["budgets"];
  return Array.isArray(checked) && checked[0]?.passes === true;
}

Deno.test("board export probe: the budget is checked in at 50 ms, a maximum", () => {
  assertEquals(BOARD_EXPORT_BUDGET, "export.board.frame");
  assertEquals(budgetOf(BUDGETS, BOARD_EXPORT_BUDGET)?.limit, 50);
  assertEquals(budgetOf(BUDGETS, BOARD_EXPORT_BUDGET)?.kind, "max");
  assertEquals(BOARD_EXPORT_MINIMUM_BLOCKS, 10_000);
  assert(BOARD_EXPORT_STORY.startsWith("canvas-board--"));
});

Deno.test("board export probe: a reading passes only with every block painted over frames and its longest frame within 50 ms", () => {
  assert(passes({ blocks: 10_000, frames: 41, p95: 22, max: 28.9 }));
  assert(
    passes({ blocks: 10_000, frames: 41, p95: 22, max: 50 }),
    "the limit itself holds",
  );
  assert(
    !passes({ blocks: 10_000, frames: 41, p95: 22, max: 50.01 }),
    "a frame past the budget",
  );
  assert(
    !passes({ blocks: 9_999, frames: 41, p95: 22, max: 10 }),
    "a block left out",
  );
  assert(
    !passes({ blocks: 10_000, frames: 1, p95: 22, max: 10 }),
    "one frame is no slice",
  );
});

Deno.test("board export probe: a missing, hostile or unreadable budget list never passes", () => {
  const reading = { blocks: 10_000, frames: 41, p95: 22, max: 10 };
  const hostile: unknown[] = [
    undefined,
    null,
    "budgets",
    [],
    {},
    { budgets: "none" },
    { budgets: [null, { id: BOARD_EXPORT_BUDGET, limit: "50", kind: "max" }] },
    { budgets: [{ id: BOARD_EXPORT_BUDGET, limit: Number.NaN, kind: "max" }] },
    { budgets: [{ id: "__proto__", limit: 50, kind: "max" }] },
  ];
  for (const budgets of hostile) {
    const checked = boardExportReport(budgets, reading)["budgets"];
    assert(Array.isArray(checked) && checked[0]?.passes === false);
  }
});

Deno.test("board export probe: a reading with a frame that is not a number never passes", () => {
  const frame = { blocks: 10_000, frames: 41, p95: 22 };
  assert(!passes({ ...frame, max: Number.NaN }));
  assert(!passes({ ...frame, max: Number.POSITIVE_INFINITY }));
});

Deno.test("board export probe: the report carries the scale and says when the export was scaled down from 4x", () => {
  const reading = { blocks: 10_000, frames: 41, p95: 22, max: 10 };
  const full = boardExportReport(BUDGETS, reading, { scale: 4 });
  assertEquals(full["scale"], 4);
  assertEquals(full["scaledDown"], false);
  const lowered = boardExportReport(BUDGETS, reading, { scale: 1.37 });
  assertEquals(lowered["scale"], 1.37);
  assertEquals(lowered["scaledDown"], true);
  const silent = boardExportReport(BUDGETS, reading);
  assertEquals("scale" in silent, false, "a page that published no scale is not guessed at");
  assertEquals("scaledDown" in silent, false);
});

Deno.test("board export probe: a scale that is not a positive number is never read", () => {
  const hostile: unknown[] = [
    undefined,
    null,
    "4",
    [],
    {},
    { scale: "4" },
    { scale: 0 },
    { scale: -1 },
    { scale: Number.NaN },
    { scale: Number.POSITIVE_INFINITY },
    { scale: null },
  ];
  for (const value of hostile) assertEquals(exportScaleOf(value), null);
  assertEquals(exportScaleOf({ scale: 4 }), { scale: 4, scaledDown: false });
  assertEquals(exportScaleOf({ scale: 3.999 })?.scaledDown, true);
});

Deno.test("board export probe: the frame times are carried with the longest one's index, and hostile ones are refused", () => {
  assertEquals(
    exportFrameTimesOf({ frameTimes: [8, 900, 9], longestFrame: 1 }),
    { longestFrame: 1, frameTimes: [8, 900, 9], paintTimes: [] },
  );
  const hostile: unknown[] = [
    null,
    {},
    { frameTimes: "8", longestFrame: 0 },
    { frameTimes: [8, "9"], longestFrame: 0 },
    { frameTimes: [8, Number.NaN], longestFrame: 0 },
    { frameTimes: [8], longestFrame: 1 },
    { frameTimes: [8], longestFrame: -1 },
    { frameTimes: [8], longestFrame: 0.5 },
    { frameTimes: new Array(10_001).fill(1), longestFrame: 0 },
  ];
  for (const value of hostile) assertEquals(exportFrameTimesOf(value), null);
});

Deno.test("board export probe: a CPU profile reads into lines of self time, and a hostile one into none", () => {
  const profile = {
    nodes: [
      { id: 1, callFrame: { functionName: "paintText", url: "http://x/a.js", lineNumber: 3 } },
      { id: 2, callFrame: { functionName: "", url: "", lineNumber: -1 } },
    ],
    samples: [1, 1, 2],
    timeDeltas: [1000, 2000, 500],
  };
  const lines = profileLinesOf(profile);
  assertEquals(lines.length, 2);
  assert(lines[0]?.includes("paintText a.js:3"));
  const hostile: unknown[] = [null, undefined, 4, "x", {}, { nodes: "x", samples: [1] }, []];
  for (const value of hostile) assertEquals(profileLinesOf(value), []);
});
