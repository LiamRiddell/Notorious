/**
 * @module
 * The core's restart, measured where its budget holds (#1355): on the real core worker under the
 * shell host's watchdog (ADR-0323), a core broken by its error event, as the runtime reports a
 * worker that died, is started again in the same app folder, and the time is taken from the
 * failure until its board takes a write again and shows it beside the note written before. Each
 * sample is a first restart on a core of its own, as a person meets it. `benchmarks/core.ts` runs
 * it and holds the slowest sample to `core.restart.usable-again` in `benchmarks/budgets.json`.
 */
import { NO_FOLDER_DIALOG } from "@notorious/core";
import { ownField } from "@notorious/validation";
import { ArgumentOutOfRangeError, InvalidOperationError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CoreHost } from "../apps/desktop/coreHost.ts";
import { type CoreWorkerLike, startCoreWorker } from "../apps/desktop/coreHostTypes.ts";

/**
 * How many restarts are measured, each on a core of its own.
 */
export const RESTARTS = 3;

/**
 * How many times the board is read after the write, a moment apart, before the write is taken
 * as lost: its snapshot catches up with a write a moment after the write is answered.
 */
const READ_TRIES = 200;

/**
 * One Core API request to the host, as a page sends it; answers the value it was given.
 */
type Ask = (method: string, params?: unknown) => Promise<unknown>;

/**
 * A host's `Ask`: each request with its own id, and an answer that is not ok refused, naming the
 * method and what came back.
 */
function askerOf(host: CoreHost): Ask {
  let id = 1;
  return async (method, params = {}) => {
    const answer = await host.receive({ type: "request", id: id++, method, params });
    if (ownField(answer, "ok") !== true) {
      throw new InvalidOperationError({
        message: `${method} was refused: ${JSON.stringify(answer).slice(0, 400)}`,
      });
    }
    return ownField(answer, "value");
  };
}

/**
 * A vault in `folder` with one board holding one note; answers the board's id.
 */
async function boardWithNote(ask: Ask, folder: string): Promise<string> {
  const run = (command: string, input: unknown) => ask("command.run", { command, input });
  await run("app.vault.create", { name: "Benchmark", location: folder });
  const project = ownField(await run("vault.project.create", { name: "Plans" }), "created");
  const made = await run("vault.board.create", { name: "Plan", parent: String(project) });
  const board = ownField(made, "board");
  if (typeof board !== "string") {
    throw new InvalidOperationError({ message: "vault.board.create answered no board" });
  }
  await addNote(ask, board, "n1");
  return board;
}

/**
 * Adds the note `id` to `board`; refuses a write the board did not take.
 */
async function addNote(ask: Ask, board: string, id: string): Promise<void> {
  const block = { id, kind: "note", x: id === "n1" ? 0 : 400, y: 0, w: 320, h: 120 };
  const wrote = await ask("board.run", {
    board,
    commands: [{ command: "board.block.add", input: { block } }],
    note: null,
  });
  if (ownField(wrote, "ok") !== true) {
    throw new InvalidOperationError({
      message: `the board refused ${id}: ${JSON.stringify(wrote)}`,
    });
  }
}

/**
 * Writes a second note to `board` and reads the board until it shows both notes: the board is
 * usable again, with nothing lost.
 */
async function usable(ask: Ask, board: string): Promise<void> {
  await addNote(ask, board, "n2");
  for (let tries = 0; tries < READ_TRIES; tries++) {
    if (tries > 0) await new Promise((done) => setTimeout(done, 10));
    const opened = JSON.stringify(await ask("board.open", { board }));
    if (opened.includes('"n2"') && opened.includes('"n1"')) return;
  }
  throw new InvalidOperationError({ message: "the board did not show both notes after a restart" });
}

/**
 * Removes a folder, trying again while Windows still holds a file a worker let go of.
 */
export async function removeFolder(path: string): Promise<void> {
  for (let tries = 1;; tries++) {
    try {
      await Deno.remove(path, { recursive: true });
      return;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      if (tries >= 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/**
 * One restart: a fresh core with its board, broken by its error event; answers how many
 * milliseconds passed until the board was usable again. Refuses a run in which no core was
 * started again, so a restart that did not happen is never measured as a fast one.
 */
export async function measureRestart(): Promise<number> {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-benchmark-restart-" });
  const workers: CoreWorkerLike[] = [];
  // The host logs the failure it is handed; the lines are kept to explain a run that fails.
  const logged: string[] = [];
  const restore = routeErrorLog((line) => logged.push(line));
  let host: CoreHost | null = null;
  try {
    host = await startHost(appFolder, workers);
    const ask = askerOf(host);
    const board = await boardWithNote(ask, appFolder);
    const broken = workers[0]?.onerror;
    if (broken === undefined || broken === null) {
      throw new InvalidOperationError({ message: "the core worker has no error handler to break" });
    }
    const failedAt = performance.now();
    broken(new ErrorEvent("error", { message: "benchmark", cancelable: true }));
    await usable(ask, board);
    const tookMs = performance.now() - failedAt;
    if (workers.length !== 2 || host.failed !== null) {
      throw new InvalidOperationError({
        message: `the core was not started again once (${workers.length} cores started, ` +
          `failed: ${host.failed ?? "no"}); logged: ${logged.slice(-3).join(" | ")}`,
      });
    }
    return tookMs;
  } finally {
    await host?.close();
    restore();
    await removeFolder(appFolder);
  }
}

/**
 * The host on the real core worker under its watchdog, in `appFolder`, with each core worker it
 * starts kept in `workers` so the benchmark can break it.
 */
function startHost(appFolder: string, workers: CoreWorkerLike[]): Promise<CoreHost> {
  return CoreHost.start({
    appFolder,
    person: "Benchmark",
    home: appFolder,
    build: "benchmark",
    agentPort: 0,
    dialog: NO_FOLDER_DIALOG,
    watchdog: {},
    worker: () => {
      const worker = startCoreWorker();
      workers.push(worker);
      return worker;
    },
  });
}

/**
 * The most restarts one call measures: each takes a core's start and its restart, some ten
 * seconds, so a typo never runs the benchmark for hours.
 */
export const MAX_RESTARTS = 20;

/**
 * Measures `times` restarts, one after another; answers each in milliseconds. Refuses a count
 * that is not a whole number from 0 to MAX_RESTARTS.
 */
export async function measureRestarts(times: number = RESTARTS): Promise<number[]> {
  if (!Number.isSafeInteger(times) || times < 0 || times > MAX_RESTARTS) {
    throw new ArgumentOutOfRangeError({
      message: `the restarts to measure must be a whole number from 0 to ${MAX_RESTARTS}, ` +
        `not ${times}`,
    });
  }
  const samples: number[] = [];
  for (let index = 0; index < times; index++) samples.push(await measureRestart());
  return samples;
}
