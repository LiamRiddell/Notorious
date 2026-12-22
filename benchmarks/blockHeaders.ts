/**
 * @module
 * The block header benchmark (#1704, design specification §3.10, ADR-0336). Two measurements on a
 * 10,000-block board, 400 of its blocks on screen with their headers in full:
 *
 * - `canvas.block-headers.layout`: what a settle adds. The blocks meeting the screen are asked of
 *   the canvas's spatial index, each one's header is worked out as the scene works it out
 *   (`shownLabel`), and the collisions are resolved in one sort and sweep (`resolveNeighbors`),
 *   with another block's body under a pill asked of the index. Held to 1 ms at the 95th percentile.
 * - `canvas.block-headers.hover`: what a pointer move adds. The header layer's buttons are looked
 *   for under the pointer among the highlighted blocks (the worst case: all 400 selected), and the
 *   rule that decides whether the highlight changed a header that shows only while highlighted is
 *   asked. Held to 0.2 ms at the 95th percentile.
 *
 * Run with `deno task benchmark:block-headers [rounds]`.
 */
import { BLOCK_DEFINITIONS, NO_STYLE } from "@notorious/model/blocks";
import { SpatialIndex } from "../packages/canvas/src/spatialIndex.ts";
import type { SceneBlock } from "../packages/canvas/src/blockSprite/spriteTypes.ts";
import { headerLabel, MAXIMUM_HEADERS } from "../packages/canvas/src/blockHeaders.ts";
import { type DrawnLabel, shownLabel } from "../packages/canvas/src/drawnLabels.ts";
import { BodyMemory } from "../packages/canvas/src/headerBodies.ts";
import { resolveNeighbors } from "../packages/canvas/src/headerNeighbors.ts";
import { actionIndexAt } from "../packages/canvas/src/headerActions.ts";
import { restingChanged } from "../packages/canvas/src/restingHeaders.ts";
import type { Camera, Rect } from "../packages/canvas/src/camera.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile } from "./sampling.ts";

const LAYOUT_BUDGET_ID = "canvas.block-headers.layout";
const HOVER_BUDGET_ID = "canvas.block-headers.hover";

/**
 * How many blocks the board holds, in a square of columns.
 */
const BLOCKS = 10_000;
const COLUMNS = 100;

/**
 * A block's width and height and the distance between block starts, in board units: wide enough
 * that a header shows in full at the zoom the screen is held at, close enough that some collide.
 */
const WIDTH = 260;
const HEIGHT = 220;
const SPACING = 300;

/**
 * The screen is 3,000 pixels square at half size, so 20 by 20 blocks, 400 headers, meet it.
 */
const SCREEN = 3_000;
const CAMERA: Camera = Object.freeze({ x: 3_000, y: 3_000, zoom: 0.5 });

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 20;

/**
 * One measured run.
 */
export interface BlockHeadersResult {
  readonly blocks: number;
  readonly headers: number;
  readonly rounds: number;
  readonly layoutP50Ms: number;
  readonly layoutP95Ms: number;
  readonly hoverP95Ms: number;
}

/**
 * A note at column `column`, row `row` of the board.
 */
function noteAt(column: number, row: number): SceneBlock {
  return {
    id: `n${row * COLUMNS + column}`,
    kind: "note",
    x: column * SPACING,
    y: row * SPACING,
    w: WIDTH,
    h: HEIGHT,
    title: `Budget ${row}-${column}`,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The board's blocks, and the index that finds those meeting a rectangle.
 */
function boardOf(): { readonly blocks: Map<string, SceneBlock>; readonly index: SpatialIndex } {
  const blocks = new Map<string, SceneBlock>();
  const index = new SpatialIndex();
  for (let at = 0; at < BLOCKS; at++) {
    const block = noteAt(at % COLUMNS, Math.floor(at / COLUMNS));
    blocks.set(block.id, block);
    index.set(block.id, { x: block.x, y: block.y, w: block.w, h: block.h }, 1);
  }
  return { blocks, index };
}

/**
 * The part of the board on screen at `camera`, in board units.
 */
function viewOf(camera: Camera): Rect {
  return { x: camera.x, y: camera.y, w: SCREEN / camera.zoom, h: SCREEN / camera.zoom };
}

/**
 * One settle: the headers of the blocks on screen as the scene draws them, then their collisions.
 */
function settle(
  board: ReturnType<typeof boardOf>,
  label: NonNullable<ReturnType<typeof headerLabel>>,
  keep: ReadonlySet<string>,
): readonly DrawnLabel[] {
  const labels: DrawnLabel[] = [];
  for (const id of board.index.query(viewOf(CAMERA))) {
    const block = board.blocks.get(id);
    if (block === undefined) continue;
    const shown = shownLabel(id, label, block, block, CAMERA.zoom, false);
    if (shown !== null && labels.length < MAXIMUM_HEADERS) labels.push(shown);
  }
  // A settle that finds nothing remembered: the worst case, as after the board changed.
  const bodies = new BodyMemory(board.index, (id) => board.blocks.get(id)?.kind);
  return resolveNeighbors(
    labels,
    CAMERA,
    keep,
    (own, pill) => bodies.meets(own, pill, 1, CAMERA.zoom),
  );
}

/**
 * The times of `rounds` settles, and how many headers one draws.
 */
export function measureLayout(rounds: number): { times: number[]; headers: number } {
  const board = boardOf();
  const label = headerLabel(BLOCK_DEFINITIONS.note);
  if (label === null) return { times: [], headers: 0 };
  const keep = new Set(["n3030"]);
  const times: number[] = [];
  let headers = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const started = performance.now();
    headers = settle(board, label, keep).length;
    if (round >= 0) times.push(performance.now() - started);
  }
  return { times, headers };
}

/**
 * The times of `rounds` pointer moves with every header highlighted.
 */
export function measureHover(rounds: number): number[] {
  const board = boardOf();
  const label = headerLabel(BLOCK_DEFINITIONS.note);
  if (label === null) return [];
  const shown = settle(board, label, new Set());
  const highlighted = new Set(shown.map((each) => each.id));
  const before = new Set(shown.slice(0, 200).map((each) => each.id));
  const times: number[] = [];
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const point = { x: CAMERA.x + (round * 37) % 6_000, y: CAMERA.y + (round * 91) % 6_000 };
    const started = performance.now();
    let found = -1;
    for (const each of shown) {
      if (!highlighted.has(each.id)) continue;
      found = Math.max(found, actionIndexAt(each, point, CAMERA.zoom));
    }
    const changed = restingChanged(before, highlighted, (id) => id.length > 99);
    const elapsed = performance.now() - started;
    // Read what was found, so the work is not left out as unused.
    if (round >= 0 && (found >= 0 || changed || elapsed >= 0)) times.push(elapsed);
  }
  return times;
}

/**
 * `value` to `places` decimal places.
 */
function rounded(value: number, places: number): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

/**
 * Runs both measurements `rounds` times.
 */
export function run(rounds = 200): BlockHeadersResult {
  const layout = measureLayout(rounds);
  const hover = measureHover(rounds * 5).sort((left, right) => left - right);
  const sorted = [...layout.times].sort((left, right) => left - right);
  return {
    blocks: BLOCKS,
    headers: layout.headers,
    rounds,
    layoutP50Ms: rounded(percentile(sorted, 50), 3),
    layoutP95Ms: rounded(percentile(sorted, 95), 3),
    hoverP95Ms: rounded(percentile(hover, 95), 4),
  };
}

/**
 * Compares a run with its budgets; returns a line per budget missed.
 */
export function checkBudget(file: unknown, result: BlockHeadersResult): string[] {
  return missedBudgets(file, [
    { id: LAYOUT_BUDGET_ID, value: result.layoutP95Ms, unmeasured: "no settle was measured" },
    { id: HOVER_BUDGET_ID, value: result.hoverP95Ms, unmeasured: "no pointer move was measured" },
  ]);
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "200");
  const result = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 200);
  printTable([result]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...result }));
  reportMisses(checkBudget(await readBudgetsFile(), result));
}
