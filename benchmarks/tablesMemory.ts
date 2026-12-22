/**
 * @module
 * The app's memory with tables open beside its boards (#1667, ADR-0414 §11,
 * `core.memory.50-boards-10-tables`): ten 10,000 row by 20 column datasets of the tables plugin
 * are opened in a content worker started as the app starts it (its own composed entry), and a view
 * reads the first 120 rows of each, as a person scrolling to them would. The reading is the whole
 * process's memory, so every copy of every table in every worker is in it; `benchmarks/core.ts`
 * takes it with fifty boards loaded. Content past the pool's 200 MB budget unloads least recently
 * viewed first (`contentResidency.ts`), so ten tables are the case the budget has to hold.
 */
import { type ContentWindowMessage, joinContentType } from "@notorious/model";
import {
  CONTENT_THREAD,
  ContentPool,
  startThread,
  type ThreadSpecification,
} from "@notorious/core";
import { DATASET } from "@notorious/plugin-tables/model";
import { newId } from "@notorious/vault";
import { IOError } from "@notorious/validation/errors";
import { fromFileUrl } from "@std/path";

joinContentType("tables", DATASET);

/**
 * The worker the app starts for content, composed with the plugin packages' model parts.
 */
const WORKER_URL = new URL("../apps/desktop/workers/contentWorker.ts", import.meta.url);
const PATHS = { vault: ".", searchIndex: "." };

/**
 * The shape of each table, and how many rows a view reads first.
 */
/**
 * How many rows each table has.
 */
export const TABLE_ROWS = 10_000;

/**
 * How many columns each table has.
 */
export const TABLE_COLUMNS = 20;

/**
 * How many rows a view reads first.
 */
export const VIEWED_ROWS = 120;

const MEGABYTE = 1024 * 1024;

/**
 * Waits for the window a view asked for to arrive.
 */
function firstWindow(): {
  listener: (message: ContentWindowMessage) => void;
  arrived: Promise<void>;
} {
  let arrive: () => void = () => {};
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return {
    arrived,
    listener: (message) => {
      if (message.kind === "window" || message.kind === "refused") arrive();
    },
  };
}

/**
 * Opens `count` tables in a content worker, a view reading the first rows of each, and answers
 * the whole process's memory in megabytes after the worker settles, with a way to stop it.
 */
/**
 * The saved state of a table, built in a process of its own and read back.
 */
async function builtState(): Promise<{ state: Uint8Array; version: Uint8Array }> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-tables-memory-" });
  const path = `${folder}/table.bin`;
  const output = await new Deno.Command(Deno.execPath(), {
    args: [
      "run",
      "--allow-read",
      `--allow-write=${folder}`,
      fromFileUrl(new URL("./tablesState.ts", import.meta.url)),
      path,
      String(TABLE_ROWS),
      String(TABLE_COLUMNS),
    ],
    stdout: "null",
    stderr: "piped",
  }).output();
  try {
    if (!output.success) {
      throw new IOError({ message: `building the table state exited with ${output.code}` });
    }
    return { state: await Deno.readFile(path), version: await Deno.readFile(`${path}.version`) };
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * What a run of `measureWithTables` read.
 */
export interface TablesMemory {
  /**
   * The whole process's memory in megabytes once the content worker settles.
   */
  readonly megabytes: number;
  /**
   * The content worker's WebAssembly high water in megabytes, which is every copy of the tables
   * in every worker (the other workers keep none); NaN when the worker could not read it.
   */
  readonly workerMegabytes: number;
  /**
   * Stops the content worker.
   */
  readonly stop: () => void;
}

/**
 * Opens `count` tables in a content worker, a view reading the first rows of each, and reads the
 * memory once the worker settles.
 */
export async function measureWithTables(count: number): Promise<TablesMemory> {
  const specification: ThreadSpecification = { ...CONTENT_THREAD, module: WORKER_URL };
  const pool = await ContentPool.start(1, () => startThread(specification, PATHS));
  try {
    // One saved state, opened as many documents as tables, each shown by a board of its own.
    const { state, version } = await builtState();
    for (let table = 0; table < count; table++) {
      const [document, board] = [newId(), newId()];
      await pool.open(board, {
        document,
        type: DATASET.type,
        state,
        installed: 1,
        floor: 0,
        // The version the vault worker says is saved, which this state is exactly.
        saved: version,
      });
      const view = firstWindow();
      const fields = Array.from({ length: 4 }, (_, index) => `c${index}`);
      pool.window(
        { board, document, block: "t1" },
        { start: 0, count: VIEWED_ROWS, fields },
        view.listener,
      );
      await view.arrived;
    }
    // A moment for the worker to settle before its memory and the process's are read.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const [worker] = await pool.memory();
    return {
      megabytes: Deno.memoryUsage().rss / MEGABYTE,
      workerMegabytes: worker?.highWater === undefined || worker.highWater === null
        ? Number.NaN
        : worker.highWater / MEGABYTE,
      stop: () => pool.close(),
    };
  } catch (error) {
    pool.close();
    throw error;
  }
}
