/**
 * @module
 * The new board benchmark (#2053), `deno task benchmark:new-board`: the real core with its
 * workers, as the page reaches it through the bridge, makes a board in a vault, follows it and
 * writes its first note, `ROUNDS` times. It holds the core's share of New board, from the create
 * to a board that has taken its first write, to `core.new-board.ready` at p95; the page's share
 * (its screen at once, the held input) is the app's, in `app.new-board.interactive`. The core
 * opens the person's view of a board they made as soon as it is made, so the follow finds it
 * open. `--enforce` stops with code 1 on a miss.
 */
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../packages/core/src/appCore.ts";
import { PageBridge } from "../packages/core/src/pageBridge.ts";
import { ask, command, follow } from "../packages/core/testing.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { percentile, roundToTenth } from "./sampling.ts";

/**
 * How many boards a run makes; the first is not counted, as the code warms.
 */
export const ROUNDS = 21;

/**
 * One board made: how long the create, the follow and the first write took, in milliseconds.
 */
export interface NewBoardTiming {
  readonly createMs: number;
  readonly followMs: number;
  readonly writeMs: number;
}

/**
 * The time from the create to the first write's answer.
 */
export function readyMs(timing: NewBoardTiming): number {
  return timing.createMs + timing.followMs + timing.writeMs;
}

/**
 * Makes one board in `project` through `bridge`, follows it and writes a note on it.
 */
async function makeOne(bridge: PageBridge, project: string, at: number): Promise<NewBoardTiming> {
  const started = performance.now();
  const made = await ask(
    bridge,
    command("vault.board.create", { name: `Board ${at}`, parent: project }),
  );
  const created = performance.now();
  const board = typeof made["board"] === "string" ? made["board"] : "";
  await follow(bridge, `board/${board}`);
  const followed = performance.now();
  const note = { id: `n${at}`, kind: "note", x: 0, y: 0, w: 240, h: 120, text: "" };
  await ask(bridge, {
    type: "board.run",
    board,
    commands: [{ command: "board.block.add", input: { block: note } }],
    note: null,
  });
  return {
    createMs: created - started,
    followMs: followed - created,
    writeMs: performance.now() - followed,
  };
}

/**
 * Makes `rounds` boards in a fresh vault and answers their timings, the first left out.
 */
export async function run(rounds = ROUNDS): Promise<NewBoardTiming[]> {
  const root = await Deno.makeTempDir({ prefix: "notorious-new-board-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Trip", location: join(root, "Trip") }));
    const made = await ask(bridge, command("vault.project.create", { name: "Plans" }));
    const project = typeof made["created"] === "string" ? made["created"] : "";
    const timings: NewBoardTiming[] = [];
    for (let at = 0; at < rounds; at++) timings.push(await makeOne(bridge, project, at));
    return timings.slice(1);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The p95 of `values`, to a tenth of a millisecond.
 */
function p95(values: readonly number[]): number {
  return roundToTenth(percentile([...values].sort((left, right) => left - right), 95));
}

if (import.meta.main) {
  const timings = await run();
  const summary = {
    createP95Ms: p95(timings.map((each) => each.createMs)),
    followP95Ms: p95(timings.map((each) => each.followMs)),
    writeP95Ms: p95(timings.map((each) => each.writeMs)),
    readyP95Ms: p95(timings.map(readyMs)),
  };
  printTable([summary]);
  printLine(JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, ...summary }));
  const misses = missedBudgets(await readBudgetsFile(), [
    { id: "core.new-board.ready", value: summary.readyP95Ms },
  ]);
  if (Deno.args.includes("--enforce")) reportMisses(misses);
  else for (const miss of misses) printLine(`over budget: ${miss}`);
}
