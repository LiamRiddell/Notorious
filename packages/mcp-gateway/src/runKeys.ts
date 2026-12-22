/**
 * @module
 * The retry key of `notorious_run` (ADR-0413 decision 14, security review M5). A client that lost
 * the reply to a run, or whose connection dropped, sends the call again with the same `runKey` and
 * is given the first answer, even while the first run is still going: a script is never applied
 * twice. The answer of a run that applied is kept for ten minutes, at most 1,000 a session. A run
 * that failed applied nothing, so its key is forgotten at once and may be used again, with a fixed
 * script. A key sent again with another script or note is refused `conflict`: keys are used once.
 *
 * ```mermaid
 * flowchart LR
 *   Call[notorious_run with runKey] --> Known{Key kept?}
 *   Known -->|no| Run[Run it and keep the answer]
 *   Known -->|same script| First[The first answer]
 *   Known -->|other script| Refused[Refused: conflict]
 *   Run --> Ok{Did it apply?}
 *   Ok -->|no| Forget[Forget the key]
 * ```
 */
import { GATEWAY_KEPT_POOL, type KeptPool, requestContent } from "@notorious/protocol";
import type { Response } from "./jsonRpc.ts";
import { refused, type ToolResult } from "./tools.ts";
import type { AgentSession } from "./session.ts";
import { keptResult } from "./keptAnswers.ts";

/**
 * How long a run's answer is kept for a retry: ten minutes.
 */
export const RUN_KEY_KEPT_MS = 10 * 60_000;

/**
 * The most run keys one session keeps.
 */
export const RUN_KEYS_PER_SESSION = 1_000;

/**
 * One kept run: what it was asked, when it started, and its answer, settled or under way.
 */
interface KeptRun {
  readonly content: string;
  readonly at: number;
  answer: Promise<ToolResult>;
  /**
   * Gives back what the entry holds of the shared pool, once it is held there.
   */
  release?: () => void;
}

/**
 * One session's run keys and the answers kept for them.
 */
export class RunKeyMemory {
  /**
   * In the order the runs started, so the oldest is the first forgotten.
   */
  readonly #kept = new Map<string, KeptRun>();
  readonly #now: () => number;
  readonly #limit: number;
  readonly #pool: KeptPool;

  /**
   * An empty memory; `now` gives the time in milliseconds and `limit` the most keys kept. `pool`
   * is the byte budget shared with every other session's memories (security review F2b).
   */
  constructor(
    now: () => number = Date.now,
    limit: number = RUN_KEYS_PER_SESSION,
    pool: KeptPool = GATEWAY_KEPT_POOL,
  ) {
    this.#now = now;
    this.#limit = limit;
    this.#pool = pool;
  }

  /**
   * Answers the run named `key` whose script and note are `content`: the first answer when the key
   * was used for the same content within ten minutes, `conflict` when it was used for other
   * content, otherwise what `run` answers. A run that fails or throws is forgotten, so the key
   * may be used again.
   */
  async answer(key: string, content: string, run: () => Promise<ToolResult>): Promise<ToolResult> {
    const reduced = await requestContent(content);
    const now = this.#now();
    this.#expire(now);
    const known = this.#kept.get(key);
    if (known !== undefined) {
      if (known.content !== reduced) {
        return refused("conflict", "this runKey was used for another script; use a new runKey");
      }
      return await known.answer;
    }
    const kept: KeptRun = { content: reduced, at: now, answer: run() };
    this.#kept.set(key, kept);
    this.#trim();
    try {
      const result = await kept.answer;
      // Only a short answer is kept for the retry (security review F2); this caller has the whole.
      const short = keptResult(result);
      kept.answer = Promise.resolve(short);
      this.#hold(key, kept, short);
      // A run that applied nothing may be sent again: nothing is there to apply twice.
      if (result.isError === true) this.#forget(key, kept);
      return result;
    } catch (error) {
      this.#forget(key, kept);
      throw error;
    }
  }

  /**
   * How many keys are kept now.
   */
  get size(): number {
    return this.#kept.size;
  }

  #forget(key: string, kept: KeptRun): void {
    if (this.#kept.get(key) !== kept) return;
    this.#kept.delete(key);
    kept.release?.();
  }

  /**
   * Counts a settled answer in the shared pool; the pool may let it go later to make room.
   */
  #hold(key: string, kept: KeptRun, short: ToolResult): void {
    if (this.#kept.get(key) !== kept) return;
    const size = (JSON.stringify(short) ?? "").length + kept.content.length;
    kept.release = this.#pool.admit(size, () => {
      if (this.#kept.get(key) === kept) this.#kept.delete(key);
    });
  }

  /**
   * Drops the keys older than ten minutes; the oldest come first.
   */
  #expire(now: number): void {
    for (const [key, kept] of this.#kept) {
      if (now - kept.at <= RUN_KEY_KEPT_MS) break;
      this.#forget(key, kept);
    }
  }

  /**
   * Drops the oldest keys past the limit.
   */
  #trim(): void {
    while (this.#kept.size > this.#limit) {
      const oldest = this.#kept.entries().next();
      if (oldest.done === true) break;
      this.#forget(oldest.value[0], oldest.value[1]);
    }
  }
}

/**
 * The run keys of each session, made when its first run names one.
 */
const MEMORIES: WeakMap<AgentSession, RunKeyMemory> = new WeakMap();

/**
 * The run keys of `session`.
 */
export function runKeysOf(session: AgentSession): RunKeyMemory {
  let memory = MEMORIES.get(session);
  if (memory === undefined) {
    memory = new RunKeyMemory();
    MEMORIES.set(session, memory);
  }
  return memory;
}

/**
 * Whether `response` answers a tool call that failed: a run that failed applied nothing, so the
 * answer kept for its request id is dropped and the same id may run again.
 */
export function failedToolCall(response: Response): boolean {
  if (!("result" in response)) return true;
  const { result } = response;
  return typeof result === "object" && result !== null && "isError" in result &&
    result.isError === true;
}
