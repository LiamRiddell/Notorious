/**
 * @module
 * A compaction asked of the core (ADR-0414 addendum, #1765). The vault worker cannot start a
 * compaction worker itself: a worker started from inside another is fenced to what both may read,
 * and the vault worker's fence is its vault. So the core starts it, as it starts every worker, and
 * the vault worker sends the document's files over a port handed to it with `vault.start` and
 * takes the rebuilt state back. The worker needs no file access: files go in and a snapshot comes
 * out as messages, and the vault worker still writes every file.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Vault as Vault worker
 *   participant Core
 *   participant Worker as Compaction worker
 *   Vault->>Core: compaction.request (the files, on the port)
 *   Core->>Worker: start, life word, the files
 *   Worker-->>Core: the state, or the error in its wire form
 *   Core-->>Vault: compaction.answer
 * ```
 */
import { check } from "@notorious/validation";
import { IOError, TimeoutError } from "@notorious/validation/errors";
import {
  COMPACTION_TIMEOUT_MS,
  readCompactionAnswer,
  type Rebuild,
} from "./compactionSupervisor.ts";
import { COMPACTION_ANSWER } from "./compactionMessages.ts";

/**
 * How long the vault worker waits for the core: the worker's own time and a margin for the hop.
 */
export const REMOTE_COMPACTION_MS = COMPACTION_TIMEOUT_MS + 30_000;

/**
 * The most compactions waiting on the core at once; the vault's queue runs one at a time, so a
 * count past this means something is wrong.
 */
const MAX_WAITING = 8;

/**
 * One compaction waiting on its answer.
 */
interface Waiting {
  readonly settle: (answer: Awaited<ReturnType<Rebuild>> | Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/**
 * The compactions asked and not yet answered, by request id.
 */
class WaitingAnswers {
  readonly #waiting = new Map<number, Waiting>();
  #next = 1;

  get size(): number {
    return this.#waiting.size;
  }

  /**
   * Waits for the answer to a new request: answers its id and a promise that settles with the
   * state, or with the error that ended the wait, `timeoutMs` at the latest.
   */
  add(timeoutMs: number): { readonly id: number; readonly answer: ReturnType<Rebuild> } {
    const id = this.#next++;
    const answer = new Promise<Awaited<ReturnType<Rebuild>>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id);
        reject(
          new TimeoutError({
            code: "compaction.silent",
            message: `the core did not answer a compaction within ${timeoutMs} ms`,
            context: { timeoutMs },
          }),
        );
      }, timeoutMs);
      const settle = (value: Awaited<ReturnType<Rebuild>> | Error) =>
        value instanceof Error ? reject(value) : resolve(value);
      this.#waiting.set(id, { settle, timer });
    });
    return { id, answer };
  }

  /**
   * Settles the request `id` with `value`; an id nobody waits on changes nothing.
   */
  settle(id: number, value: Awaited<ReturnType<Rebuild>> | Error): void {
    const entry = this.#waiting.get(id);
    if (entry === undefined) return;
    this.#waiting.delete(id);
    clearTimeout(entry.timer);
    entry.settle(value);
  }
}

/**
 * A rebuild that asks the core over `port`, which the core serves with `serveCompactions`. An
 * answer that does not read, one for no request, a port that cannot be written and a core that
 * stays silent are each a typed failure of that compaction, never a hang or a crash.
 */
export function rebuildOverPort(port: MessagePort, timeoutMs = REMOTE_COMPACTION_MS): Rebuild {
  const waiting = new WaitingAnswers();
  // Each answer is checked, then handed to the request it names; the rest is ignored.
  port.onmessage = (event: MessageEvent) => {
    const read = check(COMPACTION_ANSWER, event.data, "compaction.answer");
    if (read.ok) waiting.settle(read.value.id, readCompactionAnswer(read.value.reply));
  };
  return (files) => {
    if (waiting.size >= MAX_WAITING) {
      return Promise.reject(
        new IOError({ code: "compaction.failed", message: "too many compactions are waiting" }),
      );
    }
    const { id, answer } = waiting.add(timeoutMs);
    try {
      port.postMessage({ type: "compaction.request", id, ...files });
    } catch (error) {
      // A port that cannot be written ends this compaction now, not after its time.
      waiting.settle(
        id,
        new IOError({
          code: "compaction.failed",
          message: "the core could not be asked for a compaction",
          cause: error,
        }),
      );
    }
    return answer;
  };
}
