/**
 * @module
 * The hop from a board worker to a content actor in another worker (#1661, review finding A12 of
 * ADR-0404), measured against `canvas.keystroke`: content actors run in a content worker pool of
 * their own, never in a board worker (ADR-0414 §3), so every keystroke into a pointed block's
 * content crosses from the board's worker to the actor's and back. Both workers are fenced as the
 * core fences its workers.
 */
import { check, type Schema } from "@notorious/validation";
import { FormatError, TimeoutError, UnexpectedError } from "@notorious/validation/errors";
import { DONE_MESSAGE, type DoneMessage, READY_MESSAGE } from "./contentHopMessages.ts";

const WORKER_URL = new URL("./contentHopWorker.ts", import.meta.url);

/**
 * How long a step of the hop may take before the run is failed.
 */
const STEP_TIMEOUT_MS = 120_000;

/**
 * A worker with no permissions at all, as the core fences the board and vault workers.
 */
function fencedWorker(name: "board" | "content"): Worker {
  return new Worker(WORKER_URL, {
    type: "module",
    name,
    deno: {
      permissions: {
        read: false,
        write: false,
        net: false,
        env: false,
        run: false,
        ffi: false,
        sys: false,
        import: false,
      },
    },
  });
}

/**
 * The next message from `worker`, read through `schema`; fails on the worker's error, on a
 * message that does not read, and after `STEP_TIMEOUT_MS`.
 */
function nextMessage<Value>(worker: Worker, schema: Schema<Value>, what: string): Promise<Value> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new TimeoutError({ message: `the ${what} did not arrive` })),
      STEP_TIMEOUT_MS,
    );
    worker.onmessage = (event: MessageEvent) => {
      clearTimeout(timer);
      const result = check(schema, event.data);
      if (result.ok) resolve(result.value);
      else reject(new FormatError({ message: `${what}: ${result.problem.message}` }));
    };
    worker.onerror = (event: ErrorEvent) => {
      clearTimeout(timer);
      reject(workerFailure(event));
    };
  });
}

/**
 * A worker's error event as the run's failure: handed to the caller, never left to stop the
 * process.
 */
function workerFailure(event: ErrorEvent): UnexpectedError {
  event.preventDefault();
  return new UnexpectedError({ message: `a hop worker failed: ${event.message}` });
}

/**
 * A promise that fails when `worker` reports an error, so a run waiting on another worker stops.
 */
function failureOf(worker: Worker): Promise<never> {
  return new Promise((_resolve, reject) => {
    worker.onerror = (event: ErrorEvent) => reject(workerFailure(event));
  });
}

/**
 * The shape of the dataset the edits go to.
 */
export interface HopShape {
  readonly edits: number;
  readonly rows: number;
  readonly columns: number;
}

/**
 * Opens `snapshot` in a content actor, sends `shape.edits` keystroke-sized cell edits to it from
 * a board worker one after another, and returns each round trip's milliseconds and each update's
 * bytes. Both workers are stopped however the run ends.
 */
export async function measureHop(snapshot: Uint8Array, shape: HopShape): Promise<DoneMessage> {
  const content = fencedWorker("content");
  const board = fencedWorker("board");
  try {
    const channel = new MessageChannel();
    const ready = nextMessage(content, READY_MESSAGE, "content actor's ready");
    const copy = snapshot.slice();
    content.postMessage({ type: "open", snapshot: copy }, [channel.port2, copy.buffer]);
    await ready;
    const done = nextMessage(board, DONE_MESSAGE, "board worker's report");
    board.postMessage({ type: "run", ...shape }, [channel.port1]);
    return await Promise.race([done, failureOf(content)]);
  } finally {
    board.terminate();
    content.terminate();
  }
}
