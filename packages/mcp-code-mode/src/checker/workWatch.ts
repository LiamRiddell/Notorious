/**
 * @module
 * The watch over how much work a type check does (ADR-0723). A check holds the main thread of the
 * checker's child process from its start to its end, so nothing on that thread can say how long it
 * has worked, and the loader cannot read another process's processor time. So a second, small thread
 * of the same process looks at the time the process has used, which Deno tells without a permission,
 * and tells the loader when a check has worked for longer than it may. Time the check spends waiting
 * for a busy computer is not work and is never counted.
 *
 * A check is past its limit when that long has passed on the clock and the process has used that much
 * processor time since it began. Both are needed: the process's time also counts V8's helper
 * threads, so alone it would end a check sooner than the clock did on a computer with nothing else
 * to do. The check's own thread can work no longer than the clock runs, so it never gets more than
 * its limit.
 */
import { processorTimeMs } from "./checkWork.ts";

/**
 * What the watching thread is told of a check as it begins.
 */
export interface WatchedCheck {
  /**
   * The check's id, which the watch gives with its answer.
   */
  readonly id: number;
  /**
   * How long the check may work, in milliseconds.
   */
  readonly limitMs: number;
  /**
   * The processor time the process had used when the check began, in milliseconds.
   */
  readonly usedBefore: number;
  /**
   * One number both threads see: 0 while the check is under way, 1 once one of them has ended it.
   * Whoever changes it answers the loader, so a check gets one answer and never two.
   */
  readonly ended: Int32Array<SharedArrayBuffer>;
}

/**
 * The part of a worker's global the watching thread speaks through.
 */
export interface WatchThread {
  onmessage: ((event: MessageEvent<WatchedCheck>) => void) | null;
  postMessage(message: string): void;
}

/**
 * What the watching thread runs. Its text is handed to that thread, so it names nothing of this
 * module: `thread` is the thread's own global, `usedMs` reads the processor time used and `answer`
 * writes one line to the loader.
 */
export function watchChecks(
  thread: WatchThread,
  usedMs: () => number,
  answer: (line: string) => void,
): void {
  thread.onmessage = ({ data: { id, limitMs, usedBefore, ended } }) => {
    const look = () => {
      if (Atomics.load(ended, 0) !== 0) return;
      // What the check has not worked yet is the soonest its own thread could be done with it, so
      // that is when to look again; a clock's tick, about 15 ms, is the least worth waiting.
      const left = limitMs - (usedMs() - usedBefore);
      if (left > 0) setTimeout(look, Math.max(left, 15));
      else if (Atomics.compareExchange(ended, 0, 0, 1) === 0) {
        answer(JSON.stringify({ id, errors: [], overLimit: true }));
      }
    };
    setTimeout(look, limitMs);
  };
  thread.postMessage("ready");
}

/**
 * The watching thread's program: the two functions it needs as text, since a process with no
 * permission may not load a file into a thread.
 */
export const WATCH_PROGRAM: string = `${processorTimeMs}
(${watchChecks})(self, processorTimeMs, (line) => {
  Deno.stdout.writeSync(new TextEncoder().encode(line + "\\n"));
});`;

/**
 * A check being watched.
 */
export interface UnderWatch {
  /**
   * Ends the watch over the check, once it is done: the processor time it used, in milliseconds,
   * or null when the watch has already told the loader it went past its limit.
   */
  end(): number | null;
}

/**
 * The checker's side of the watching thread.
 */
export class WorkWatch {
  readonly #thread: Worker;

  private constructor(thread: Worker) {
    this.#thread = thread;
  }

  /**
   * Starts the watching thread and waits until it watches. `failed` is called with why when the
   * thread cannot start or stops: checks are not watched then, and the process has to end.
   */
  static async start(
    failed: (reason: string) => void,
    program: string = WATCH_PROGRAM,
  ): Promise<WorkWatch> {
    const address = URL.createObjectURL(new Blob([program], { type: "text/javascript" }));
    const thread = new Worker(address, { type: "module" });
    thread.onerror = (event) => {
      event.preventDefault();
      failed(event.message);
    };
    await new Promise<void>((resolve) => {
      thread.onmessage = () => resolve();
    });
    URL.revokeObjectURL(address);
    return new WorkWatch(thread);
  }

  /**
   * Watches the check `id`, which begins now and may work for `limitMs`.
   */
  begin(id: number, limitMs: number): UnderWatch {
    const ended = new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT));
    const usedBefore = processorTimeMs();
    const check: WatchedCheck = { id, limitMs, usedBefore, ended };
    this.#thread.postMessage(check);
    return {
      end: () =>
        Atomics.compareExchange(ended, 0, 0, 1) === 0 ? processorTimeMs() - usedBefore : null,
    };
  }
}
