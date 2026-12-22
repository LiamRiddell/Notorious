/**
 * @module
 * Tests for the selection reading of the boards of one kind each (../scripts/kindSelection.ts,
 * #1819): each board has its own budget row in the budgets file at the mixed board's limit, a name
 * that is not a board stops the run, and a reading counts only when the selection held the board,
 * the camera moved and the display's rate held.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { budgetOf } from "../scripts/frameStatistics.ts";
import {
  boardsNamed,
  SELECTED_AT_LEAST,
  SELECTION_BOARDS,
  selectionBudget,
  selectionReport,
} from "../scripts/kindSelection.ts";
import { KIND_BOARDS } from "../scripts/kindBoards.ts";
import { type RateReading } from "../scripts/refreshRate.ts";
import { scenarioReading } from "../scripts/scenarioProbe.ts";

/**
 * The budgets the probe reads, as checked in.
 */
const BUDGETS: unknown = JSON.parse(
  await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
);

const STEADY: RateReading = {
  startHz: 57,
  endHz: 57,
  startRenderer: "ANGLE",
  endRenderer: "ANGLE",
};
const [FIRST] = SELECTION_BOARDS;
const BOARD = FIRST ?? { entry: "", story: "", budget: "", minimumSelected: 0 };

/**
 * A scenario's recording with `frameMs` between frames, `selected` blocks selected and the camera
 * moved or not.
 */
function recording(frameMs: number, selected: number, cameraMoved = true): unknown {
  const times = Array.from({ length: 200 }, (_, at) => at * frameMs);
  return {
    times,
    drawCalls: times.map(() => 4),
    cards: times.map(() => 0),
    longTasks: [],
    cameraMoved,
    hoverMs: [0.1, 0.2],
    selected,
  };
}

/**
 * What a report's part named `part` holds, an object or null.
 */
function partOf(report: Record<string, unknown>, part: string): object | null {
  const found = report[part];
  return typeof found === "object" && found !== null ? found : null;
}

Deno.test("kind selection: twelve boards of the alpha, each once, each with a row at 16.7 ms", () => {
  assertEquals(SELECTION_BOARDS.map((board) => board.entry), [
    "text",
    "note",
    "frame",
    "stickies",
    "boardLink",
    "image",
    "drawing",
    "comment",
    "group",
    "shape",
    "linkCard",
    "alpha",
  ]);
  assertEquals(new Set(SELECTION_BOARDS.map((board) => board.budget)).size, 12);
  assertEquals(new Set(SELECTION_BOARDS.map((board) => board.story)).size, 12);
  for (const board of SELECTION_BOARDS) {
    const budget = budgetOf(BUDGETS, board.budget);
    assertEquals(budget?.limit, 16.7, board.budget);
    assertEquals(budget?.kind, "max", board.budget);
    assertEquals(budget?.unit, "ms", board.budget);
    assertEquals(board.minimumSelected, SELECTED_AT_LEAST);
  }
  assertEquals(selectionBudget("board-link"), "canvas.selection.board-link.p95-frame");
  // The boards of the kinds are the same stories the pan and zoom reads, except the stickies'.
  const stories = new Set(KIND_BOARDS.map((board) => board.story));
  for (const board of SELECTION_BOARDS.filter((one) => one.entry !== "stickies")) {
    assert(stories.has(board.story), board.story);
  }
});

Deno.test("kind selection: the diagram and mind map boards, held for the alpha, have no row", () => {
  for (const held of ["diagram", "mindMap", "mind-map"]) {
    assertEquals(boardsNamed(held), null, held);
  }
  for (const id of ["canvas.selection.diagram.p95-frame", "canvas.selection.mind-map.p95-frame"]) {
    assertEquals(budgetOf(BUDGETS, id), undefined, id);
  }
});

Deno.test("kind selection: a board named twice is read once, in the order first named", () => {
  assertEquals(boardsNamed("text,text")?.map((board) => board.entry), ["text"]);
  assertEquals(boardsNamed("note,text,note,text")?.map((board) => board.entry), ["note", "text"]);
  // A repeated wrong name still names nothing.
  assertEquals(boardsNamed("text,text,wrong"), null);
});

Deno.test("kind selection: boards are named one or several, and a wrong name names nothing", () => {
  assertEquals(boardsNamed("text,note")?.map((board) => board.entry), ["text", "note"]);
  assertEquals(boardsNamed("frame")?.length, 1);
  for (
    const wrong of ["", ",", "text,", ",text", "Text", "text note", "text;note", ...PROTOTYPE_WORDS]
  ) {
    assertEquals(boardsNamed(wrong), null, JSON.stringify(wrong));
  }
  assertEquals(boardsNamed("x".repeat(100_000)), null);
});

Deno.test("kind selection: a frame time under the limit with the whole board selected passes", () => {
  const report = selectionReport(
    BUDGETS,
    BOARD,
    scenarioReading("E", recording(8, 10_000)),
    STEADY,
  );
  assertEquals(report["counts"], true);
  assertEquals(report["p95FrameMs"], 8);
  assertEquals(report["selected"], 10_000);
  assertEquals(Reflect.get(partOf(report, "budget") ?? {}, "passes"), true);
  assertEquals(Reflect.get(partOf(report, "rate") ?? {}, "startHz"), 57);
  // One frame of the display at 57 Hz is 17.5 ms, which is longer than the budget's 16.7.
  assertEquals(report["displayFrameMs"], 17.5);
  const unknown = selectionReport(
    BUDGETS,
    BOARD,
    scenarioReading("E", recording(8, 10_000)),
    { ...STEADY, startHz: null },
  );
  assertEquals(unknown["displayFrameMs"], null);
});

Deno.test("kind selection: a frame time over the limit is a miss that is still reported", () => {
  const report = selectionReport(
    BUDGETS,
    BOARD,
    scenarioReading("E", recording(40, 10_000)),
    STEADY,
  );
  assertEquals(report["counts"], true);
  assertEquals(report["p95FrameMs"], 40);
  assertEquals(Reflect.get(partOf(report, "budget") ?? {}, "passes"), false);
});

Deno.test("kind selection: a reading that measured nothing passes nothing, however fast", () => {
  const refused = (reading: unknown, rate = STEADY) =>
    Reflect.get(
      partOf(selectionReport(BUDGETS, BOARD, scenarioReading("E", reading), rate), "budget") ?? {},
      "passes",
    );
  // Ctrl+A selected too few, or nothing: the cheapest frame is an empty selection.
  assertEquals(refused(recording(8, SELECTED_AT_LEAST - 1)), false);
  assertEquals(refused(recording(8, 0)), false);
  // The zoom never moved the camera.
  assertEquals(refused(recording(8, 10_000, false)), false);
  // The page answered nothing, or something that is not a recording.
  for (const bad of [null, undefined, 7, "x", [], {}, { times: "x", selected: "all" }]) {
    assertEquals(refused(bad), false, JSON.stringify(bad));
  }
  // The display's rate drifted, or its renderer changed or was not answered.
  assertEquals(refused(recording(8, 10_000), { ...STEADY, endHz: 120 }), false);
  assertEquals(refused(recording(8, 10_000), { ...STEADY, endRenderer: "SwiftShader" }), false);
  assertEquals(
    refused(recording(8, 10_000), { ...STEADY, startRenderer: null, endRenderer: null }),
    false,
  );
});

Deno.test("kind selection: a budget missing from the file reads as null and passes nothing", () => {
  const report = selectionReport(
    { budgets: [] },
    BOARD,
    scenarioReading("E", recording(8, 10_000)),
    STEADY,
  );
  assertEquals(report["budget"], null);
});
