/**
 * @module
 * The selection half of the per-kind boards (#1819, rubric R13): everything of one kind selected
 * (Ctrl+A) on its board of 10,000 blocks while the zoom sweeps from 1% to 400% and back and the
 * pointer moves over the board, the mixed board's scenario E (scenarioProbe.ts) on the board of
 * that kind. Each is held to its own `canvas.selection.<kind>.p95-frame`, the 95th percentile
 * frame, at the limit of the mixed board's `canvas.selection.p95-frame`. A reading counts only
 * when the selection really held the board's blocks, the camera really moved and the display held
 * its rate, so a board where Ctrl+A selected nothing, or where the zoom never moved, is refused
 * and never read as a fast frame. A run that is evidence passes `--enforce`: without it a miss
 * still exits 0 (kindSelectionRun.ts). The diagram and mind map boards have no row here: those
 * kinds are held back for the alpha (ADR-0421). This module holds no import of the probe.
 */
import { budgetOf } from "./frameStatistics.ts";
import { type RateReading, rateReport, rateSteady } from "./refreshRate.ts";
import type { ScenarioReading } from "./scenarioProbe.ts";
import { kindBoardStory } from "./kindBoards.ts";

/**
 * A kind's board for the selection reading: the report entry, the story, the budget and the fewest
 * blocks the selection must hold for the reading to count.
 */
export interface SelectionBoard {
  readonly entry: string;
  readonly story: string;
  readonly budget: string;
  readonly minimumSelected: number;
}

/**
 * The budget a kind's selection reading is held to.
 */
export function selectionBudget(words: string): string {
  return `canvas.selection.${words}.p95-frame`;
}

/**
 * The fewest blocks Ctrl+A must have selected on a board of 10,000 of one kind: nine in ten,
 * the share the mixed board's reading asks.
 */
export const SELECTED_AT_LEAST = 9_000;

/**
 * One board: its entry (the name `--board=` takes), the words its budget is spelled with, and the
 * story, which is the kind's own board unless another is named.
 */
function board(entry: string, words: string, story = kindBoardStory(words)): SelectionBoard {
  return Object.freeze({
    entry,
    story,
    budget: selectionBudget(words),
    minimumSelected: SELECTED_AT_LEAST,
  });
}

/**
 * The boards read for their selection, in the order the run opens them: text, notes, frames,
 * stickies, board links, images, drawings, comments and groups.
 */
export const SELECTION_BOARDS: readonly SelectionBoard[] = Object.freeze([
  board("text", "text"),
  board("note", "note"),
  board("frame", "frame"),
  board("stickies", "sticky", "canvas-board--largest-sticky-board"),
  board("boardLink", "board-link"),
  board("image", "image"),
  board("drawing", "drawing"),
  board("comment", "comment"),
  board("group", "group"),
  board("shape", "shape"),
  board("linkCard", "link-card"),
  board("alpha", "alpha"),
]);

/**
 * The boards a `--board=` value names, a name or several joined by commas, each once in the order
 * first named (`text,text` is one board, not two readings); null when one is not a board of the
 * list, so a typo stops the run before anything is measured.
 */
export function boardsNamed(
  value: string,
  list: readonly SelectionBoard[] = SELECTION_BOARDS,
): readonly SelectionBoard[] | null {
  const chosen: SelectionBoard[] = [];
  for (const name of value.split(",")) {
    const found = list.find((candidate) => candidate.entry === name);
    if (found === undefined) return null;
    if (!chosen.includes(found)) chosen.push(found);
  }
  return chosen;
}

/**
 * A board's selection reading as the report keeps it: what the selection held, the 95th percentile
 * frame and the pointer's cost, the display's rate beside them, and the budget's verdict. The
 * verdict is false unless the reading counts (see the module's words).
 */
export function selectionReport(
  budgets: unknown,
  selection: SelectionBoard,
  reading: ScenarioReading,
  rate: RateReading,
): Record<string, unknown> {
  const budget = budgetOf(budgets, selection.budget);
  const p95FrameMs = reading.frames?.p95FrameMs ?? null;
  const counts = reading.selected >= selection.minimumSelected && reading.cameraMoved &&
    p95FrameMs !== null && rateSteady(rate);
  const passes = budget !== undefined && counts && p95FrameMs <= budget.limit;
  // One frame of the display, beside the reading: a display slower than the budget's frame cannot
  // read under it however little the page does, which the report says and never hides.
  const displayFrameMs = rate.startHz !== null && rate.startHz > 0
    ? Math.round(10_000 / rate.startHz) / 10
    : null;
  return {
    story: selection.story,
    selected: reading.selected,
    minimumSelected: selection.minimumSelected,
    cameraMoved: reading.cameraMoved,
    frames: reading.frames ?? null,
    p95FrameMs,
    hoverP95Ms: reading.hover.p95Ms,
    hoverMoves: reading.hover.moves,
    longestTaskMs: reading.longTasks.longestMs,
    rate: rateReport(rate),
    displayFrameMs,
    counts,
    budget: budget === undefined ? null : { id: selection.budget, ...budget, passes },
  };
}
