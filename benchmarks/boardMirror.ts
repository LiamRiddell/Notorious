/**
 * @module
 * The screen reader mirror benchmark (#3451, rubric R10, ADR-0336). One measurement on a
 * 10,000-block board: what `mirrorOf` (`packages/app/src/boardMirror.ts`) takes to build the
 * mirror, the window of at most 50 blocks round the selected one with their names, places and
 * counts, from every block the scene draws. It is held to `app.board-mirror.build` (2 ms at the
 * 95th percentile). The board is a hundred columns of notes with a frame in every tenth row, so a
 * reading order has frames to count and blocks to place inside them.
 *
 * Run with `deno task benchmark:board-mirror [rounds]`.
 */
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../packages/canvas/src/blockSprite/spriteTypes.ts";
import { type Mirror, MIRROR_LIMIT, mirrorOf } from "../packages/app/src/boardMirror.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const BUDGET_ID = "app.board-mirror.build";

/**
 * How many blocks the board holds, in columns of a square.
 */
const BLOCKS = 10_000;
const COLUMNS = 100;

/**
 * The distance between block starts, in board units.
 */
const SPACING = 300;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 30;

/**
 * One measured run.
 */
export interface BoardMirrorResult {
  readonly blocks: number;
  readonly entries: number;
  readonly rounds: number;
  readonly buildP50Ms: number;
  readonly buildP95Ms: number;
}

/**
 * The block at column `column`, row `row` of the board: a note, or a frame on every tenth row.
 */
function blockAt(column: number, row: number): SceneBlock {
  const framed = row % 10 === 0;
  return {
    id: `b${row * COLUMNS + column}`,
    kind: framed ? "frame" : "note",
    x: column * SPACING,
    y: row * SPACING,
    w: 260,
    h: 220,
    title: `Budget ${row}-${column}`,
    text: framed ? "" : `Line one of ${row}-${column}\nLine two`,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The board's blocks as the scene hands them to the reader.
 */
export function boardOf(count = BLOCKS): SceneBlock[] {
  const blocks: SceneBlock[] = [];
  for (let at = 0; at < count; at++) blocks.push(blockAt(at % COLUMNS, Math.floor(at / COLUMNS)));
  return blocks;
}

/**
 * The times of `rounds` builds, each for a different selected block near the middle of the board,
 * and the entries of the last mirror.
 */
export function measureBuild(
  rounds: number,
  blocks: readonly SceneBlock[] = boardOf(),
): { readonly times: number[]; readonly mirror: Mirror } {
  const times: number[] = [];
  let mirror: Mirror = { entries: [], active: null };
  const middle = Math.floor(blocks.length / 2);
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const selected = blocks[(middle + round * 37) % blocks.length]?.id;
    const started = performance.now();
    mirror = mirrorOf(blocks, selected === undefined ? [] : [selected]);
    if (round >= 0) times.push(performance.now() - started);
  }
  return { times, mirror };
}

/**
 * `value` to `places` decimal places.
 */
function rounded(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/**
 * Runs the measurement `rounds` times.
 */
export function run(rounds = 200): BoardMirrorResult {
  const { times, mirror } = measureBuild(rounds);
  const sorted = [...times].sort((left, right) => left - right);
  return {
    blocks: BLOCKS,
    entries: Math.min(mirror.entries.length, MIRROR_LIMIT),
    rounds,
    buildP50Ms: rounded(percentile(sorted, 50), 3),
    buildP95Ms: rounded(percentile(sorted, 95), 3),
  };
}

/**
 * Compares a run with its budget; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: BoardMirrorResult): string[] {
  return missedBudgets(file, [
    { id: BUDGET_ID, value: result.buildP95Ms, unmeasured: "no mirror was built" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "200");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 200);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
