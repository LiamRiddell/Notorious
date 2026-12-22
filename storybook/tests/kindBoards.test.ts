/**
 * @module
 * Tests for the boards of one kind each (../scripts/kindBoards.ts, #1819): every kind has one
 * entry, story and budget, the budgets are in the budgets file at 60 frames a second, the probe
 * lists them beside the largest board, and a kind whose story is not built yet reads null and
 * fails nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  COMMENT_PIN_BOARDS,
  KIND_BOARD_BLOCKS,
  KIND_BOARD_LIST,
  KIND_BOARD_NAMES,
  KIND_BOARDS,
  kindBoardBudget,
  kindBoardStory,
} from "../scripts/kindBoards.ts";
import { BESIDE_BOARDS } from "../scripts/performanceProbe/probeSetup.ts";
import { besideBoardReports } from "../scripts/performanceProbe/probeMeasure.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

Deno.test("kind boards: thirteen boards, each once, with the id the story and the budget spell", () => {
  assertEquals(KIND_BOARDS.length, 13);
  assertEquals(new Set(KIND_BOARDS.map((board) => board.entry)).size, 13);
  assertEquals(new Set(KIND_BOARDS.map((board) => board.story)).size, 13);
  // The alpha board, every kind at once, is held to the largest board's own budget.
  assertEquals(new Set(KIND_BOARDS.map((board) => board.budget)).size, 13);
  assertEquals(KIND_BOARDS.find((board) => board.entry === "alpha")?.budget, "canvas.pan-zoom.fps");
  assertEquals(kindBoardStory("board-link"), "canvas-board--largest-board-link-board");
  assertEquals(kindBoardBudget("mind-map"), "canvas.pan-zoom.mind-map.fps");
  for (const name of KIND_BOARD_NAMES) {
    assert(/^[a-z][a-zA-Z]*$/.test(name.entry), `${name.entry} is camel case`);
    assert(/^[a-z]+(-[a-z]+)*$/.test(name.words), `${name.words} is kebab case`);
    assertEquals(name.entry.toLowerCase(), name.words.replaceAll("-", ""));
  }
});

Deno.test("kind boards: no entry takes the name of a prototype or another board's entry", () => {
  const taken = new Set(
    BESIDE_BOARDS.filter((board) => !KIND_BOARDS.includes(board)).map((board) => board.entry),
  );
  for (const board of KIND_BOARDS) {
    assert(!taken.has(board.entry), `${board.entry} is another board's entry`);
    assert(!(board.entry in Object.prototype), `${board.entry} is a prototype name`);
  }
});

Deno.test("kind boards: each budget is in the budgets file, a minimum of 60 frames a second", () => {
  for (const board of KIND_BOARDS) {
    const budget = budgetOf(BUDGETS, board.budget);
    assertEquals(budget?.limit, 60, board.budget);
    assertEquals(budget?.kind, "min", board.budget);
    assertEquals(budget?.unit, "fps", board.budget);
    assertEquals(board.minimumBlocks, KIND_BOARD_BLOCKS);
  }
});

Deno.test("kind boards: the probe lists every one beside the largest board", () => {
  for (const board of KIND_BOARDS) assert(BESIDE_BOARDS.includes(board), board.entry);
});

Deno.test("kind boards: a kind with no story built reads null and fails nothing", () => {
  const reports = besideBoardReports(BUDGETS, new Map());
  for (const board of KIND_BOARDS) assertEquals(reports[board.entry], null, board.entry);
});

Deno.test("kind boards: the comment pin layer is read at 1,000 and 100 pins against the comment budget (#2926)", () => {
  assertEquals(COMMENT_PIN_BOARDS.map((board) => board.minimumBlocks), [1_000, 100]);
  for (const board of COMMENT_PIN_BOARDS) {
    assert(BESIDE_BOARDS.includes(board), board.entry);
    assert(KIND_BOARD_LIST.includes(board), board.entry);
    assertEquals(board.budget, kindBoardBudget("comment"));
    assertEquals(board.pins, true, "a board of pins counts only when its pins are drawn");
    assert(!KIND_BOARDS.some((kind) => kind.entry === board.entry || kind.story === board.story));
    assertEquals(budgetOf(BUDGETS, board.budget)?.limit, 60);
  }
  // A reading of 100 pins counts at 100 blocks, and is no reading of the 10,000.
  const reports = besideBoardReports(BUDGETS, new Map());
  for (const board of COMMENT_PIN_BOARDS) assertEquals(reports[board.entry], null, board.entry);
});
