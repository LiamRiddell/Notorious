/**
 * @module
 * Tests for the board switch run's plan (#1443): each board imports whole as 1,000 blocks of
 * frames, notes, stickies and shapes, with a connector for every other pair of neighbors, the two
 * boards differ, the reading's percentiles count only finite times, and a reading is held to
 * `app.switch.1k-blocks`: within, over, nothing measured and too few switches read.
 */
// The boards hold frames, stickies and shapes, the plugins' kinds, so their model joins first as
// the app joins it (ADR-0368, ADR-0384).
import "../../../apps/desktop/plugins/modelJoin.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { importJsonCanvas } from "@notorious/model";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { readBudgetsFile } from "../../../benchmarks/budgetCheck.ts";
import {
  CARD_KINDS,
  cardKind,
  FRAME_COLUMNS,
  FRAME_GRID,
  FRAME_ROWS,
  MEASURED_SWITCHES,
  MIN_MEASURED,
  nearestRank,
  SWITCH_BLOCKS,
  SWITCH_BOARDS,
  SWITCH_BUDGET,
  switchCanvas,
  switchProblems,
  switchReading,
  type SwitchTiming,
  WARM_SWITCHES,
} from "../../smoke/switchPlan.ts";

const BUDGETS = await readBudgetsFile();

/**
 * One switch read at `firstFrame` ms, its steps before it.
 */
function timing(firstFrame: number, loaded: number | null = firstFrame + 5): SwitchTiming {
  return { firstFrame, begin: 5, scene: 15, snapshot: 30, firstBlocks: 35, loaded };
}

Deno.test("switch plan: each board imports whole as 1,000 blocks of four kinds", () => {
  for (const board of [0, 1]) {
    const imported = importJsonCanvas(switchCanvas(board));
    assert(imported.ok, `board ${board} imports`);
    assertEquals(imported.blocks.length, SWITCH_BLOCKS);
    const count = (kind: string) => imported.blocks.filter((block) => block.kind === kind).length;
    assertEquals(count("frame"), FRAME_GRID * FRAME_GRID);
    const cards = FRAME_GRID * FRAME_GRID * FRAME_COLUMNS * FRAME_ROWS;
    assertEquals(cards + FRAME_GRID * FRAME_GRID, SWITCH_BLOCKS);
    for (const kind of CARD_KINDS) assertEquals(count(kind), cards / CARD_KINDS.length, kind);
    // Every card sits in a frame, and every other pair of neighbors on a row is joined.
    const cardsInFrames = imported.blocks.filter((block) => block.kind !== "frame");
    assert(cardsInFrames.every((block) => block.parent !== null), "each card is in its frame");
    const joined = FRAME_GRID * FRAME_GRID * FRAME_ROWS * Math.ceil((FRAME_COLUMNS - 1) / 2);
    assertEquals(imported.connectors.length, joined);
  }
});

Deno.test("switch plan: the two boards hold different text and the names differ", () => {
  assert(switchCanvas(0) !== switchCanvas(1));
  assertEquals(new Set(SWITCH_BOARDS).size, SWITCH_BOARDS.length);
  assert(SWITCH_BOARDS.every((name) => /^[A-Za-z ]+$/.test(name)), "a plain file name");
});

Deno.test("switch plan: at least the issue's 20 switches are read after the warm ones", () => {
  assert(MEASURED_SWITCHES >= MIN_MEASURED && MIN_MEASURED >= 20);
  assert(WARM_SWITCHES >= SWITCH_BOARDS.length, "each board is drawn once before a reading");
});

Deno.test("switch plan: a card's kind goes round the kinds, for any number", () => {
  assertEquals([0, 1, 2, 3].map(cardKind), ["note", "sticky", "shape", "note"]);
  for (const edge of [...NUMERIC_EDGES, -1, -4]) assert(CARD_KINDS.includes(cardKind(edge)));
});

Deno.test("switch plan: the nearest rank reads the sorted finite values", () => {
  assertEquals(nearestRank([3, 1, 2], 0.5), 2);
  assertEquals(nearestRank([3, 1, 2], 1), 3);
  assertEquals(nearestRank([3, 1, 2], 0), 1);
  assertEquals(nearestRank(Array.from({ length: 40 }, (_value, i) => i + 1), 0.95), 38);
  assert(Number.isNaN(nearestRank([], 0.95)));
  assertEquals(nearestRank([Number.NaN, 4, Number.POSITIVE_INFINITY], 0.95), 4);
  for (const share of NUMERIC_EDGES) assert(!Number.isNaN(nearestRank([1, 2], share)), `${share}`);
});

Deno.test("switch plan: a reading gives the 95th percentile and each step's", () => {
  const timings = Array.from({ length: 40 }, (_value, i) => timing(50 + i));
  const reading = switchReading(timings);
  assertEquals(reading.switches, 40);
  assertEquals(reading.p95Ms, 87);
  assertEquals(reading.medianMs, 69);
  assertEquals(reading.minMs, 50);
  assertEquals(reading.maxMs, 89);
  assertEquals(reading.stepsP95Ms.snapshot, 30);
  assertEquals(reading.stepsP95Ms.loaded, 92);
  // A step no switch marked reads as none, not as a number.
  const unmarked = switchReading([timing(60, null)]);
  assertEquals(unmarked.stepsP95Ms.loaded, null);
});

Deno.test("switch plan: a reading within the budget passes, one over it misses", () => {
  const within = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(60)));
  assertEquals(switchProblems(BUDGETS, within), []);
  const over = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(150)));
  const problems = switchProblems(BUDGETS, over);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", `${SWITCH_BUDGET}: 150 ms against 100 ms`);
});

Deno.test("switch plan: the budget is 100 ms, from the core page", () => {
  const exactly = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(100)));
  assertEquals(switchProblems(BUDGETS, exactly), [], "the limit itself holds");
  const just = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(100.1)));
  assertEquals(switchProblems(BUDGETS, just).length, 1);
});

Deno.test("switch plan: too few switches, or none, is a problem whatever the times", () => {
  const few = switchReading(Array.from({ length: MIN_MEASURED - 1 }, () => timing(10)));
  const problems = switchProblems(BUDGETS, few);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", `fewer than ${MIN_MEASURED}`);
  const none = switchProblems(BUDGETS, switchReading([]));
  assert(none.some((problem) => problem.includes("no switch was measured")));
  assert(none.some((problem) => problem.includes(`fewer than ${MIN_MEASURED}`)));
});

Deno.test("switch plan: hostile: times that are not numbers never read as within", () => {
  for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    const reading = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(value)));
    assert(switchProblems(BUDGETS, reading).length > 0, String(value));
  }
});

Deno.test("switch plan: hostile: a budgets file without the budget, or not one, says so", () => {
  const reading = switchReading(Array.from({ length: MIN_MEASURED }, () => timing(60)));
  const empty = switchProblems({ version: 1, budgets: [] }, reading);
  assertEquals(empty, [`${SWITCH_BUDGET} has no budget`]);
  for (const word of PROTOTYPE_WORDS) {
    const problems = switchProblems({ version: 1, budgets: [{ id: word }] }, reading);
    assert(problems.length > 0, word);
  }
});
