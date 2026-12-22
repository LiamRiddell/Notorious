/**
 * @module
 * The core benchmark (core step 12, issue #264): the real core with no window, measured
 * against core.md's targets. Switching between two loaded 1,000-block boards through the page
 * bridge; twenty agents each writing on its own board, each write timed to a second client on
 * that board, while the person types on another; a page request's round trip to the core, through
 * the shell host to the core worker and back as the app runs it (#260); a core that fails,
 * started again by the host's watchdog until its board answers again (#1355, `coreRestart.ts`);
 * memory with fifty boards loaded, which sets the residency budget; and a board worker that fails
 * under a page following its loaded 1,000-block board, until the board takes a write again with
 * every change told done (#1445, `boardRecovery.ts`); and how far the count of a loaded board's
 * memory is from what it takes (#1667, `boardCost.ts`). Each result is held to its budget in
 * benchmarks/budgets.json. Run with `deno task benchmark:core [seconds]`.
 */
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { CommandCall, ServerMessage } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, PageBridge } from "@notorious/core";
import { CoreHost } from "../apps/desktop/coreHost.ts";
import { printLine, printTable } from "../tools/terminal.ts";
import { missedBudgets, readBudgetsFile, reportMisses } from "./budgetCheck.ts";
import { measureRestarts } from "./coreRestart.ts";
import { measureRecoveries } from "./boardRecovery.ts";
import { measureBoardCost } from "./boardCost.ts";
import { measureWithTables } from "./tablesMemory.ts";
import { percentile } from "./sampling.ts";
import { FormatError, InvalidOperationError } from "@notorious/validation/errors";

/**
 * One measured run.
 */
export interface CoreResult {
  readonly switchP95Ms: number;
  readonly keystrokeMaxMs: number;
  readonly keystrokeP95Ms: number;
  readonly agentWriteP95Ms: number;
  readonly requestP95Ms: number;
  /**
   * The slowest of the restarts measured, from the core failing to its board answering again.
   */
  readonly restartMaxMs: number;
  /**
   * The slowest of the board recoveries measured, from its board worker failing until the board
   * takes a write again and the page's view holds every change told done.
   */
  readonly recoveryMaxMs: number;
  readonly memoryMb: number;
  /**
   * The same with ten 10,000 row tables open in the content worker, each with its first rows read
   * (#1667).
   */
  readonly memoryWithTablesMb: number;
  /**
   * The worst difference, in percent, between the memory the core counts a loaded board as taking
   * and the memory it takes, over boards of three shapes (#1667).
   */
  readonly boardCostErrorPercent: number;
}

const AGENTS = 20;
const LOADED_BOARDS = 50;
const TABLES = 10;

/**
 * The commands adding notes `n<from>` to `n<to - 1>`, laid out in rows of forty.
 */
function notes(to: number, from = 0): CommandCall[] {
  const calls: CommandCall[] = [];
  for (let index = from; index < to; index++) {
    const block = {
      id: `n${index}`,
      kind: "note",
      x: (index % 40) * 340,
      y: Math.floor(index / 40) * 200,
      w: 320,
      h: 180,
    };
    calls.push({ command: "board.block.add", input: { block } });
  }
  return calls;
}

/**
 * Makes a board named `name` in the open vault and answers its id.
 */
async function createBoard(core: AppCore, name: string): Promise<string> {
  const project = ownField(await core.runCommand("vault.project.create", { name }), "created");
  const board = ownField(
    await core.runCommand("vault.board.create", { name, parent: project }),
    "board",
  );
  if (typeof board !== "string") {
    throw new FormatError({ message: "vault.board.create answered no board" });
  }
  return board;
}

/**
 * Adds `count` notes to a board through the core, in runs that fit one change.
 */
async function fill(core: AppCore, board: string, count: number): Promise<void> {
  for (let start = 0; start < count; start += 100) {
    const result = await core.run(board, notes(Math.min(count, start + 100), start), null);
    if (!result.ok) {
      throw new InvalidOperationError({
        message: `filling a board was refused: ${result.message}`,
      });
    }
  }
}

/**
 * Times `run` `times` times; answers each duration in milliseconds.
 */
async function timed(times: number, run: (index: number) => Promise<unknown>): Promise<number[]> {
  const durations: number[] = [];
  for (let index = 0; index < times; index++) {
    const started = performance.now();
    await run(index);
    durations.push(performance.now() - started);
  }
  return durations;
}

/**
 * The 95th percentile of `values`.
 */
export const p95 = (values: number[]): number =>
  percentile([...values].sort((first, second) => first - second), 95);
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * Switching between two loaded 1,000-block boards as the page does: it stops following the
 * board it leaves and follows the one it opens, whose snapshot is queued before the reply.
 */
export async function measureSwitch(core: AppCore, bridge: PageBridge): Promise<number> {
  const boards: string[] = [];
  for (const name of ["Large one", "Large two"]) {
    const board = await createBoard(core, name);
    await fill(core, board, 1_000);
    boards.push(board);
  }
  let id = 0;
  const topic = (index: number) => `board/${boards[index % 2]}`;
  const switches = await timed(30, async (index) => {
    if (index > 0) await bridge.receive({ type: "unsubscribe", id: ++id, topic: topic(index - 1) });
    const reply = await bridge.receive({
      type: "subscribe",
      id: ++id,
      topic: topic(index),
      after: null,
    });
    if (!reply.ok) throw new InvalidOperationError({ message: reply.error.message });
  });
  return p95(switches.slice(4));
}

/**
 * Agents writing on their own boards while the person types: the person's keystrokes, and each
 * agent's write until a second client on that board has it.
 */
export async function measureLoad(
  core: AppCore,
  seconds: number,
): Promise<{ keystrokes: number[]; writes: number[] }> {
  const person = await createBoard(core, "Typing");
  await fill(core, person, 1);
  // Each agent writes on its own board, and a second client there times its arrival.
  const writes: number[] = [];
  const agents = await Promise.all(Array.from({ length: AGENTS }, async (_, index) => {
    const board = await createBoard(core, `Agent ${index}`);
    const writer = new CollaborationClient(await core.connectAgent(board));
    const watcher = new CollaborationClient(await core.connectAgent(board));
    await writer.hello({ kind: "agent", name: `Agent ${index}` });
    await watcher.hello({ kind: "agent", name: `Watcher ${index}` });
    await writer.subscribe(board);
    await watcher.subscribe(board);
    // The agent adds its own notes: notes the person added stay under the person's editing
    // lock, which refuses every move the agent then makes.
    const added = await writer.run(board, notes(100));
    if (added.type !== "done") {
      throw new InvalidOperationError({ message: "filling an agent's board was refused" });
    }
    return { board, writer, watcher };
  }));
  const until = performance.now() + seconds * 1_000;
  const writing = agents.map(async ({ board, writer, watcher }, index) => {
    let step = 0;
    while (performance.now() < until) {
      const started = performance.now();
      const reply = await writer.run(board, [{
        command: "board.block.move",
        input: { id: `n${step % 100}`, x: step * 3, y: index },
      }]);
      if (reply.type === "done" && reply.seq !== null) {
        await arrival(watcher, board, reply.seq);
        writes.push(performance.now() - started);
      }
      step++;
      await new Promise((resolve) => setTimeout(resolve, 40));
    }
  });
  // Meanwhile the person types a letter every 60 ms on a board of their own.
  const keystrokes: number[] = [];
  let at = 0;
  while (performance.now() < until) {
    const started = performance.now();
    await core.run(person, [{
      command: "board.text.insert",
      input: { id: "n0", at, text: "a" },
    }], null);
    keystrokes.push(performance.now() - started);
    at++;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  await Promise.all(writing);
  for (const { writer, watcher } of agents) {
    writer.close();
    watcher.close();
  }
  return { keystrokes, writes };
}

/**
 * Resolves once a client has the change numbered `seq` on a board.
 */
function arrival(client: CollaborationClient, board: string, seq: number): Promise<void> {
  if (client.seq(board) >= seq) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = client.listen((message: ServerMessage) => {
      if (message.type === "changes" && message.board === board && message.seq >= seq) {
        stop();
        resolve();
      }
    });
  });
}

/**
 * Memory with fifty boards loaded, of 200 notes each, in megabytes.
 */
async function measureMemory(core: AppCore): Promise<number> {
  for (let index = 0; index < LOADED_BOARDS; index++) {
    await fill(core, await createBoard(core, `Loaded ${index}`), 200);
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  return Deno.memoryUsage().rss / (1024 * 1024);
}

/**
 * Times page requests from the shell host to the core worker and back, as the app's window
 * sends them, on a core of their own with a fresh app data folder.
 */
async function measureWorkerRequests(): Promise<number[]> {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-benchmark-host-" });
  const host = await CoreHost.start({
    appFolder,
    person: "Benchmark",
    home: appFolder,
    build: "benchmark",
    agentPort: 0,
  });
  try {
    let id = 1;
    const request = () =>
      host.receive({ type: "request", id: id++, method: "app.close.check", params: {} });
    return await timed(200, request);
  } finally {
    await host.close();
    await Deno.remove(appFolder, { recursive: true });
  }
}

/**
 * Runs every measurement once on a fresh vault.
 */
export async function run(seconds: number): Promise<CoreResult> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-benchmark-core-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Benchmark",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "app data", "journal"),
  }, () => newId());
  const bridge = new PageBridge(core);
  // One vault, then each measurement in turn; memory once every board is loaded, and the board
  // recoveries, each on a core of its own, after it.
  try {
    await core.runCommand("app.vault.create", { name: "Benchmark", location: root });
    const switchP95Ms = await measureSwitch(core, bridge);
    const { keystrokes, writes } = await measureLoad(core, seconds);
    const requests = await measureWorkerRequests();
    const restarts = await measureRestarts();
    const memoryMb = await measureMemory(core);
    const tables = await measureWithTables(TABLES);
    tables.stop();
    // After the memory reading, so the five cores it starts and stops never count in it.
    const recoveries = await measureRecoveries();
    const boardCostErrorPercent = await measureBoardCost();
    return {
      switchP95Ms: round(switchP95Ms),
      keystrokeMaxMs: round(Math.max(...keystrokes)),
      keystrokeP95Ms: round(p95(keystrokes)),
      agentWriteP95Ms: round(p95(writes)),
      requestP95Ms: round(p95(requests.slice(20))),
      restartMaxMs: Math.round(Math.max(...restarts)),
      recoveryMaxMs: Math.round(Math.max(...recoveries)),
      memoryMb: Math.round(memoryMb),
      memoryWithTablesMb: Math.round(tables.megabytes),
      boardCostErrorPercent,
    };
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Compares the run with its budgets; returns a line per budget missed.
 */
export function checkBudgets(file: unknown, result: CoreResult): string[] {
  return missedBudgets(file, [
    { id: "core.switch.1k-blocks", value: result.switchP95Ms },
    { id: "core.keystroke.20-agents", value: result.keystrokeP95Ms },
    { id: "core.agent-write.20-boards", value: result.agentWriteP95Ms },
    { id: "core.request.p95", value: result.requestP95Ms },
    {
      id: "core.restart.usable-again",
      value: result.restartMaxMs,
      unmeasured: "core.restart.usable-again: no restart was measured",
    },
    {
      id: "core.board-recovery.1k-blocks",
      value: result.recoveryMaxMs,
      unmeasured: "core.board-recovery.1k-blocks: no recovery was measured",
    },
    { id: "core.memory.50-boards", value: result.memoryMb },
    { id: "core.board-cost.error", value: result.boardCostErrorPercent },
  ]);
}

/**
 * The figures measured against a budget the code does not yet hold, a line per budget missed:
 * fifty boards and ten tables open together take 1,590 MB against 1,500 MB, fifty boards 1,267 MB
 * of it and each table 32 MB, 21 MB of it WebAssembly (#1667, ADR-0414 addendum). Printed as "not
 * yet held" without failing the run.
 */
export function notYetHeld(file: unknown, result: CoreResult): string[] {
  return missedBudgets(file, [
    { id: "core.memory.50-boards-10-tables", value: result.memoryWithTablesMb },
  ]);
}

if (import.meta.main) {
  const seconds = Number(Deno.args[0] ?? "10");
  const result = await run(Number.isFinite(seconds) && seconds > 0 ? seconds : 10);
  printTable([result]);
  // The allocator limit the run had, since it moves the memory reading on Linux (ADR-0662).
  const mallocArenaMax = Deno.env.get("MALLOC_ARENA_MAX") ?? null;
  printLine(
    JSON.stringify({ deno: Deno.version.deno, os: Deno.build.os, mallocArenaMax, ...result }),
  );
  const file = await readBudgetsFile();
  reportMisses(checkBudgets(file, result));
  for (const miss of notYetHeld(file, result)) printLine(`not yet held: ${miss}`);
}
