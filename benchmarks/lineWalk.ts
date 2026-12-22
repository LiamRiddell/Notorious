/**
 * @module
 * What one step of the keyboard's walk along lines costs (#1830): `board.selection.walk` from a
 * block to the line leaving it, from a line to the next line at the same block and from a line to
 * the block at its end, planned as the page plans it, from the scene's blocks and the scene's
 * index of line ends (`ConnectorRoutes`), on a board of 10,000 blocks and 10,000 lines. The best
 * of nine plans of the slowest step is held to the `canvas.lines.walk` budget of 1 ms, so walking
 * never waits on the size of the board.
 *
 * Run with `deno task benchmark:line-walk` from the tree to read, solo (`heavyRun`) for a figure
 * that counts.
 */
import { planWalk } from "@notorious/commands";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { sceneSelectionSource } from "../packages/app/src/selectionSource.ts";
import { ConnectorRoutes } from "../packages/canvas/src/connectorRoutes.ts";
import { printLine } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";

/**
 * How many plans of a step are timed.
 */
const PLANS = 9;

/**
 * How many blocks and how many lines the board holds.
 */
const SIZE = 10_000;

/**
 * The blocks of a board in rows of 100, and a line from each block to the one after it and to the
 * one below it, cut to `SIZE` lines, so a block in the middle has four lines.
 */
export function walkBoard(): { blocks: Map<string, SceneBlock>; lines: SceneConnector[] } {
  const blocks = new Map<string, SceneBlock>();
  // Rows of 100 blocks, each 240 across and 160 down.
  for (let index = 0; index < SIZE; index++) {
    blocks.set(`b${index}`, {
      id: `b${index}`,
      kind: "shape",
      x: (index % 100) * 240,
      y: Math.floor(index / 100) * 160,
      w: 160,
      h: 80,
      title: "",
      text: "",
      parent: null,
      collapsed: false,
      z: "",
      locked: false,
      lockedBy: null,
      style: NO_STYLE,
    });
  }
  const lines: SceneConnector[] = [];
  const join = (from: number, to: number) => {
    if (lines.length < SIZE) {
      lines.push({ id: `l${lines.length}`, from: `b${from}`, to: `b${to}`, label: "" });
    }
  };
  for (let index = 0; index < SIZE; index++) {
    if (index % 100 !== 99) join(index, index + 1);
    if (index + 100 < SIZE) join(index, index + 100);
  }
  return { blocks, lines };
}

/**
 * The best of `PLANS` plans of `step`, in milliseconds.
 */
export function bestOf(step: () => unknown): number {
  const times: number[] = [];
  for (let plan = 0; plan < PLANS; plan++) {
    const started = performance.now();
    step();
    times.push(performance.now() - started);
  }
  return Math.min(...times);
}

if (import.meta.main) {
  const { blocks, lines } = walkBoard();
  const routes = new ConnectorRoutes<SceneConnector>();
  routes.load(lines);
  // The scene's answers, the very ones `BoardScene` gives the page's selection source.
  const source = () =>
    sceneSelectionSource({
      block: (id) => blocks.get(id),
      blocks: () => [...blocks.values()],
      connectors: () => [...routes.connectors.values()],
      connector: (id) => routes.connectors.get(id),
      connectorsTouching: (id) =>
        [...routes.touching([id])].flatMap((one) => routes.connectors.get(one) ?? []),
      concealed: () => false,
      locked: () => false,
      areaHits: () => [],
      lassoHits: () => [],
    });
  // A block and a line in the middle of the board, the block with a line to each of its four
  // neighbors, and the line one of them.
  const readings = [
    ["block to its first line", () => planWalk(source(), ["b5050"], "line", "next")],
    ["line to the next line at its block", () => planWalk(source(), ["l5000"], "line", "next")],
    ["line to the block at its end", () => planWalk(source(), ["l5000"], "block", "right")],
  ] as const;
  let worst = 0;
  for (const [name, step] of readings) {
    const best = bestOf(step);
    worst = Math.max(worst, best);
    printLine(`${name.padEnd(36)} best ${best.toFixed(3)} ms`);
  }
  printLine(`worst of the steps: ${worst.toFixed(3)} ms`);
  reportMisses(
    missedBudgets(await readBudgetsFile(), [
      { id: "canvas.lines.walk", value: worst, unmeasured: "no step was walked" },
    ]),
  );
}
