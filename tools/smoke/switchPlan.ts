/**
 * @module
 * The plan of the board switch run on the built app (#1443, docs/architecture/core.md, Targets):
 * the two boards of 1,000 blocks it switches between, how many switches it makes and reads, and
 * how a reading is held to `app.switch.1k-blocks`. Each board is a JSON Canvas file the run
 * imports: 25 frames, each holding 13 cards across and 3 down, notes, stickies and shapes in turn,
 * with a connector between every other pair of neighbors on a row, so the page draws a board of
 * every common kind rather than one kind repeated. The reading is the time from the person's
 * press on the board's name to the first frame the page drew with that board's blocks, at the
 * 95th percentile.
 *
 * ```mermaid
 * flowchart LR
 *   Canvas[two 1,000-block JSON Canvas files] --> Import[imported, both loaded]
 *   Import --> Warm[WARM_SWITCHES, not read] --> Read[MEASURED_SWITCHES, read]
 *   Read --> P95[switchReading: p95] --> Budget[switchProblems: app.switch.1k-blocks]
 * ```
 */
import { missedBudgets } from "../../benchmarks/budgetCheck.ts";
import { GRID_COLORS } from "./picturePlan.ts";

/**
 * The budget a switch is held to.
 */
export const SWITCH_BUDGET = "app.switch.1k-blocks";

/**
 * The blocks on each board switched between.
 */
export const SWITCH_BLOCKS = 1_000;

/**
 * The names of the two boards, which are also the names of the files they are imported from.
 */
export const SWITCH_BOARDS = Object.freeze(["Switch one", "Switch two"] as const);

/**
 * The switches made before any is read, so each board has been drawn once by the page and its
 * scene's shaders and the core's view of it are warm, as they are for a board the person came from.
 */
export const WARM_SWITCHES = 2;

/**
 * The switches read.
 */
export const MEASURED_SWITCHES = 40;

/**
 * The fewest switches a reading is held to the budget on (the issue's "at least 20").
 */
export const MIN_MEASURED = 20;

/**
 * Frames across and down the board.
 */
export const FRAME_GRID = 5;

/**
 * Cards across each frame.
 */
export const FRAME_COLUMNS = 13;

/**
 * Cards down each frame.
 */
export const FRAME_ROWS = 3;

/**
 * Each card's width, in board units.
 */
export const CARD_WIDTH = 180;

/**
 * Each card's height, in board units.
 */
export const CARD_HEIGHT = 120;

/**
 * The room each card takes across its frame, its gap included.
 */
export const CELL_WIDTH = 220;

/**
 * The room each card takes down its frame, its gap included.
 */
export const CELL_HEIGHT = 160;

/**
 * The margin inside a frame round its cards.
 */
export const FRAME_MARGIN = 40;

/**
 * The gap between two frames.
 */
export const FRAME_GAP = 200;

/**
 * The kinds a frame's cards take in turn.
 */
export const CARD_KINDS = Object.freeze(["note", "sticky", "shape"] as const);

/**
 * One of `CARD_KINDS`.
 */
export type CardKind = (typeof CARD_KINDS)[number];

/**
 * A frame's width.
 */
export const FRAME_WIDTH = FRAME_COLUMNS * CELL_WIDTH + 2 * FRAME_MARGIN;

/**
 * A frame's height.
 */
export const FRAME_HEIGHT = FRAME_ROWS * CELL_HEIGHT + 2 * FRAME_MARGIN;

/**
 * The kind of the `index`th card of a board.
 */
export function cardKind(index: number): CardKind {
  return CARD_KINDS[((index % CARD_KINDS.length) + CARD_KINDS.length) % CARD_KINDS.length] ??
    "note";
}

/**
 * Each kind's card text, from the card's number on the board and the board's: a note's title and
 * two points, and a sticky's and a shape's word and number.
 */
const CARD_TEXTS: Readonly<Record<CardKind, (index: number, board: number) => string>> = {
  note: (index, board) =>
    `# Note ${index + 1} of board ${board + 1}\n- first point\n- second point`,
  sticky: (index) => `Sticky ${index + 1}`,
  shape: (index) => `Shape ${index + 1}`,
};

/**
 * Which kinds' cards are given a fill of `GRID_COLORS`: the stickies, so the board shows colors.
 */
const CARD_FILLED: Readonly<Record<CardKind, boolean>> = {
  note: false,
  sticky: true,
  shape: false,
};

/**
 * The JSON Canvas node of one card: its kind under `notorious`, its text, and a fill for a sticky.
 */
function cardNode(board: number, frame: number, cell: number, origin: { x: number; y: number }) {
  const index = frame * FRAME_COLUMNS * FRAME_ROWS + cell;
  const kind = cardKind(index);
  const column = cell % FRAME_COLUMNS;
  const row = Math.floor(cell / FRAME_COLUMNS);
  const fill = GRID_COLORS[index % GRID_COLORS.length] ?? "yellow";
  return {
    id: `card-${index}`,
    type: "text",
    text: CARD_TEXTS[kind](index, board),
    x: origin.x + FRAME_MARGIN + column * CELL_WIDTH,
    y: origin.y + FRAME_MARGIN + row * CELL_HEIGHT,
    width: CARD_WIDTH,
    height: CARD_HEIGHT,
    notorious: CARD_FILLED[kind] ? { kind, style: { fill } } : { kind },
  };
}

/**
 * The connectors of one frame: every other card to its right-hand neighbor on the same row, about
 * one connector for two blocks, as the probe's mixed boards have.
 */
function frameEdges(frame: number) {
  const first = frame * FRAME_COLUMNS * FRAME_ROWS;
  const edges = [];
  for (let row = 0; row < FRAME_ROWS; row++) {
    for (let column = 0; column + 1 < FRAME_COLUMNS; column += 2) {
      const from = first + row * FRAME_COLUMNS + column;
      edges.push({ id: `edge-${from}`, fromNode: `card-${from}`, toNode: `card-${from + 1}` });
    }
  }
  return edges;
}

/**
 * The JSON Canvas file of the `board`th board switched between (0 or 1): `FRAME_GRID` by
 * `FRAME_GRID` frames, each a group node holding its cards, `SWITCH_BLOCKS` blocks in all.
 */
export function switchCanvas(board: number): string {
  const nodes = [];
  const edges = [];
  for (let frame = 0; frame < FRAME_GRID * FRAME_GRID; frame++) {
    const origin = {
      x: (frame % FRAME_GRID) * (FRAME_WIDTH + FRAME_GAP),
      y: Math.floor(frame / FRAME_GRID) * (FRAME_HEIGHT + FRAME_GAP),
    };
    nodes.push({
      id: `frame-${frame}`,
      type: "group",
      label: `Frame ${frame + 1}`,
      ...origin,
      width: FRAME_WIDTH,
      height: FRAME_HEIGHT,
    });
    for (let cell = 0; cell < FRAME_COLUMNS * FRAME_ROWS; cell++) {
      nodes.push(cardNode(board, frame, cell, origin));
    }
    edges.push(...frameEdges(frame));
  }
  return JSON.stringify({ nodes, edges });
}

/**
 * Where one switch's time went, each in milliseconds from the press, or null for a step the page
 * did not mark after it.
 */
export interface SwitchSteps {
  /**
   * The board screen made its controller (`notorious.board.open.begin`).
   */
  readonly begin: number | null;
  /**
   * The scene was ready.
   */
  readonly scene: number | null;
  /**
   * The board's snapshot reached the page.
   */
  readonly snapshot: number | null;
  /**
   * The first blocks were put on the scene.
   */
  readonly firstBlocks: number | null;
}

/**
 * One switch, read.
 */
export interface SwitchTiming extends SwitchSteps {
  /**
   * From the press to the first frame drawn with the board's blocks: what the budget holds.
   */
  readonly firstFrame: number;
  /**
   * From the press to every block on the board, or null when it was not reached in time.
   */
  readonly loaded: number | null;
}

/**
 * The whole run's reading.
 */
export interface SwitchReading {
  readonly switches: number;
  readonly p95Ms: number;
  readonly medianMs: number;
  readonly minMs: number;
  readonly maxMs: number;
  /**
   * The 95th percentile of each step, for where the time goes.
   */
  readonly stepsP95Ms: Readonly<Record<keyof SwitchSteps | "loaded", number | null>>;
  readonly timings: readonly SwitchTiming[];
}

/**
 * The value at `share` of the numbers by the nearest rank, or NaN for none.
 */
export function nearestRank(values: readonly number[], share: number): number {
  const sorted = values.filter(Number.isFinite).toSorted((left, right) => left - right);
  if (sorted.length === 0) return Number.NaN;
  const bounded = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 1));
  const rank = Math.max(1, Math.ceil(bounded * sorted.length));
  return sorted[rank - 1] ?? Number.NaN;
}

/**
 * A time rounded to a tenth of a millisecond, or null for none.
 */
function rounded(value: number): number | null {
  return Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
}

/**
 * The 95th percentile of one step over the switches that marked it.
 */
function stepP95(timings: readonly SwitchTiming[], step: keyof SwitchSteps | "loaded") {
  const values = timings.map((timing) => timing[step]).filter((value) => value !== null);
  return rounded(nearestRank(values, 0.95));
}

/**
 * The reading of the switches read: their 95th percentile, median and range, and each step's
 * 95th percentile.
 */
export function switchReading(timings: readonly SwitchTiming[]): SwitchReading {
  const times = timings.map((timing) => timing.firstFrame);
  return {
    switches: timings.length,
    p95Ms: rounded(nearestRank(times, 0.95)) ?? Number.NaN,
    medianMs: rounded(nearestRank(times, 0.5)) ?? Number.NaN,
    minMs: rounded(nearestRank(times, 0)) ?? Number.NaN,
    maxMs: rounded(nearestRank(times, 1)) ?? Number.NaN,
    stepsP95Ms: {
      begin: stepP95(timings, "begin"),
      scene: stepP95(timings, "scene"),
      snapshot: stepP95(timings, "snapshot"),
      firstBlocks: stepP95(timings, "firstBlocks"),
      loaded: stepP95(timings, "loaded"),
    },
    timings,
  };
}

/**
 * What is wrong with a reading against the budgets file: the budget missed or nothing measured,
 * and fewer switches read than `MIN_MEASURED`.
 */
export function switchProblems(budgets: unknown, reading: SwitchReading): string[] {
  const problems = missedBudgets(budgets, [{
    id: SWITCH_BUDGET,
    value: reading.p95Ms,
    unmeasured: `${SWITCH_BUDGET}: no switch was measured`,
  }]);
  if (reading.switches < MIN_MEASURED) {
    problems.push(
      `${SWITCH_BUDGET}: ${reading.switches} switches were read, fewer than ${MIN_MEASURED}`,
    );
  }
  return problems;
}
