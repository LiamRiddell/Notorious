/**
 * @module
 * The layout benchmark (#1264, the addendum to ADR-0130): each engine `board.block.layout` runs,
 * on 10,000 blocks of many sizes joined as a random tree, the shape a large mind map or org chart
 * has. Each round times the engine alone, from the blocks and connectors to every block's place,
 * which is the work the command adds to reading the blocks and writing the moves. The tree and
 * the mind map are held to `layout.tree.10k` and `layout.mind-map.10k`, the radial tree and the
 * circle (#1265) to `layout.radial.10k` and `layout.circle.10k`, the layers to
 * `layout.layers.10k`, the force layout to `layout.force.10k`, and the grid and the packing
 * (#1266), which read no connectors, to `layout.grid.10k` and `layout.pack.10k`, at the 95th
 * percentile. The mind map is also held to `layout.mind-map.keystroke-1k` (#1832): the engine laying
 * out 1,000 blocks with the mind map's own gaps, which is the layout a Tab or an Enter adds to
 * reading the map, at the 95th percentile.
 *
 * Run with `deno task benchmark:layout [rounds]`.
 */
import { LAYOUT_ENGINES, layOutBy, type LayoutEngine, type LayoutNode } from "@notorious/model";
import { MAP_LEVEL_GAP, MAP_SIBLING_GAP } from "@notorious/commands";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * Each engine's budget id.
 */
const BUDGET_IDS: Readonly<Record<LayoutEngine, string>> = Object.freeze({
  layers: "layout.layers.10k",
  force: "layout.force.10k",
  tree: "layout.tree.10k",
  mindMap: "layout.mind-map.10k",
  radial: "layout.radial.10k",
  circle: "layout.circle.10k",
  grid: "layout.grid.10k",
  pack: "layout.pack.10k",
});

/**
 * The budget of a keystroke's layout of a mind map of 1,000 blocks.
 */
export const KEYSTROKE_BUDGET_ID = "layout.mind-map.keystroke-1k";

/**
 * How many blocks a keystroke's layout is measured on.
 */
const KEYSTROKE_BLOCKS = 1_000;

/**
 * How many blocks are laid out each round.
 */
const BLOCKS = 10_000;

/**
 * The rounds run before the measured ones, to warm the code.
 */
const WARM_ROUNDS = 2;

/**
 * One engine's measured run.
 */
export interface LayoutResult {
  readonly engine: LayoutEngine;
  readonly blocks: number;
  readonly rounds: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  /**
   * How many measured rounds did not place every block: 0 when every layout worked.
   */
  readonly failed: number;
}

/**
 * `count` blocks 40 to 340 wide and 40 to 240 high scattered over a 4,000 unit square, each but
 * the first joined from one of the blocks before it, from a fixed seed so every run lays out the
 * same board.
 */
export function randomTree(count: number): {
  nodes: LayoutNode[];
  edges: { from: string; to: string }[];
} {
  let seed = 17;
  const random = () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
    return seed / 2_147_483_648;
  };
  const nodes = Array.from({ length: count }, (_, at) => ({
    id: `block-${at}`,
    x: random() * 4000,
    y: random() * 4000,
    w: 40 + random() * 300,
    h: 40 + random() * 200,
  }));
  const edges = Array.from({ length: Math.max(0, count - 1) }, (_, at) => ({
    from: `block-${Math.floor(random() * (at + 1))}`,
    to: `block-${at + 1}`,
  }));
  return { nodes, edges };
}

/**
 * The times of `rounds` layouts by `engine` of `blocks` blocks, and how many placed fewer blocks
 * than they were given.
 */
export function measureLayout(
  engine: LayoutEngine,
  rounds: number,
  blocks = BLOCKS,
): { readonly times: number[]; readonly failed: number } {
  const { nodes, edges } = randomTree(blocks);
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const started = performance.now();
    const places = layOutBy(engine, nodes, edges);
    const took = performance.now() - started;
    if (round < 0) continue;
    times.push(took);
    if (places.length !== nodes.length) failed++;
  }
  return { times, failed };
}

/**
 * Runs the measurement `rounds` times for each engine.
 */
export function run(rounds = 10, blocks = BLOCKS): LayoutResult[] {
  return LAYOUT_ENGINES.map((engine) => {
    const measured = measureLayout(engine, rounds, blocks);
    const sorted = [...measured.times].sort((left, right) => left - right);
    return {
      engine,
      blocks,
      rounds,
      p50Ms: roundToTenth(percentile(sorted, 50)),
      p95Ms: roundToTenth(percentile(sorted, 95)),
      failed: measured.failed,
    };
  });
}

/**
 * The 95th percentile of `rounds` layouts of a mind map of 1,000 blocks with the mind map's gaps
 * (`map-level-gap`, `map-sibling-gap`), as a Tab or an Enter lays it out, and how many did not
 * place every block.
 */
export function measureKeystroke(
  rounds: number,
): { readonly p95Ms: number; readonly failed: number } {
  const { nodes, edges } = randomTree(KEYSTROKE_BLOCKS);
  const gaps = { level: MAP_LEVEL_GAP, item: MAP_SIBLING_GAP };
  const times: number[] = [];
  let failed = 0;
  for (let round = -WARM_ROUNDS; round < rounds; round++) {
    const started = performance.now();
    const places = layOutBy("mindMap", nodes, edges, undefined, undefined, gaps);
    const took = performance.now() - started;
    if (round < 0) continue;
    times.push(took);
    if (places.length !== nodes.length) failed++;
  }
  const sorted = times.sort((left, right) => left - right);
  return { p95Ms: roundToTenth(percentile(sorted, 95)), failed };
}

/**
 * Compares a keystroke's layout with its budget: a line when it is over, was not measured, or
 * dropped blocks.
 */
export function checkKeystroke(
  file: unknown,
  measured: { readonly p95Ms: number; readonly failed: number },
): string[] {
  const missed = missedBudgets(file, [{
    id: KEYSTROKE_BUDGET_ID,
    value: measured.p95Ms,
    unmeasured: "no keystroke layout was measured",
  }]);
  const failures = measured.failed === 0
    ? []
    : [`${KEYSTROKE_BUDGET_ID}: ${measured.failed} layouts did not place every block`];
  return [...missed, ...failures];
}

/**
 * Compares a run with its budgets; returns a line per budget missed, and one per engine that
 * failed to place every block.
 */
export function checkBudget(file: unknown, results: readonly LayoutResult[]): string[] {
  const missed = missedBudgets(
    file,
    results.map((result) => ({
      id: BUDGET_IDS[result.engine],
      value: result.p95Ms,
      unmeasured: `no ${result.engine} layout was measured`,
    })),
  );
  const failures = results.flatMap((result) =>
    result.failed === 0
      ? []
      : [`${BUDGET_IDS[result.engine]}: ${result.failed} layouts did not place every block`]
  );
  return [...missed, ...failures];
}

if (import.meta.main) {
  const rounds = Number(Deno.args[0] ?? "10");
  const results = run(Number.isFinite(rounds) && rounds > 0 ? rounds : 10);
  printTable(results);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, results }));
  const file = await readBudgetsFile();
  const keystroke = measureKeystroke(Number.isFinite(rounds) && rounds > 0 ? rounds : 10);
  printLine(JSON.stringify({ keystroke }));
  reportMisses([...checkBudget(file, results), ...checkKeystroke(file, keystroke)]);
}
