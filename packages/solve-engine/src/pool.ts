/**
 * @module
 * Our own pool of Solve workers (docs/architecture/engineering.md, "Our own Solve pool"). Each
 * note always goes to the same worker, so its engine stays warm between keystrokes; a newer
 * text of a note makes the answer for an older one stale, so it is dropped rather than shown;
 * workers start only when first needed; and every worker, running or started later, holds the
 * exchange rates the core last gave the pool (ADR-0073). Each worker takes one note at a time
 * from its queue, the note being typed first, then the notes on screen, then the rest, and a
 * text overtaken while it waited is never sent (ADR-0160).
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: a note's text changed"] --> POOL["Pool: worker by note"]
 *   POOL --> QUEUE1["Queue: typing, visible, background"]
 *   QUEUE1 --> WORKER1["Solve worker 1<br/>warm engines"]
 *   POOL --> QUEUE2["Queue: typing, visible, background"]
 *   QUEUE2 --> WORKER2["Solve worker 2<br/>warm engines"]
 *   WORKER1 & WORKER2 -->|"lines and results"| POOL
 *   POOL -->|"only the newest text's results"| CORE
 * ```
 */
import { check, fieldsOf, optional, text } from "@notorious/validation";
import {
  NO_SUGGESTIONS,
  NO_TOKENS,
  NOTE_SUGGESTIONS_FIELDS,
  NOTE_TOKENS_FIELDS,
  type NoteSuggestions,
  type NoteTokens,
} from "@notorious/protocol";
import { MAX_RESULT_TEXT, NOTE_LINES, type NoteLine, type NoteWorkedOut } from "./evaluate.ts";
import { NO_RATES, type RatesState } from "./exchangeRates.ts";
import { type QueuedNote, type SolvePriority, SolveQueue } from "./solveQueue.ts";
import { FormatError, InvalidOperationError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * The part of a worker channel the pool uses.
 */
export interface SolveChannel {
  call(
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    transfer?: readonly Transferable[],
    timeoutMs?: number,
  ): Promise<Readonly<Record<string, unknown>>>;
  close(): void;
}

/**
 * How long one note may take to work out before the pool gives up on it.
 */
const EVALUATE_TIMEOUT_MS = 10_000;

/**
 * What a Solve worker answers: the results of the note's lines, and its Total when it has one
 * (ADR-0163).
 */
const SOLVE_RESULT = fieldsOf({
  lines: NOTE_LINES,
  total: optional(text({ max: MAX_RESULT_TEXT, min: 1 })),
});

/**
 * What a Solve worker answers a suggestion with: the words offered at the caret.
 */
const SOLVE_SUGGESTIONS = fieldsOf(NOTE_SUGGESTIONS_FIELDS);

/**
 * What a Solve worker answers a question about colors with: the parts of each line asked about.
 */
const SOLVE_TOKENS_READ = fieldsOf(NOTE_TOKENS_FIELDS);

/**
 * How long the words offered as a word is typed, or the colors of the lines on screen, may take
 * before the editor goes on without them.
 */
const SUGGEST_TIMEOUT_MS = 2_000;

/**
 * A worker of the pool, started on first use, with the notes waiting for it and whether it is
 * working one out now.
 */
interface PoolWorker {
  channel: Promise<SolveChannel> | null;
  readonly queue: SolveQueue;
  busy: boolean;
}

/**
 * The worker a note goes to: the same note always to the same worker.
 */
export function workerFor(note: string, workers: number): number {
  let hash = 0;
  for (const character of note) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return hash % Math.max(1, workers);
}

/**
 * How many workers a machine with `cores` gets: the cores less two for the window and the
 * core, never fewer than one, at most `limit`.
 */
export function poolSize(cores: number, limit = 4): number {
  if (!Number.isFinite(cores)) return 1;
  return Math.min(limit, Math.max(1, Math.floor(cores) - 2));
}

/**
 * The pool.
 */
export class SolvePool {
  readonly #spawn: () => Promise<SolveChannel>;
  readonly #workers: PoolWorker[];
  readonly #latest = new Map<string, number>();
  #rates: RatesState = NO_RATES;
  #next = 0;
  #closed = false;

  constructor(spawn: () => Promise<SolveChannel>, size: number) {
    this.#spawn = spawn;
    this.#workers = Array.from({ length: Math.max(1, size) }, () => ({
      channel: null,
      queue: new SolveQueue(),
      busy: false,
    }));
  }

  /**
   * The worker a note always goes to.
   */
  #workerOf(note: string): PoolWorker {
    const worker = this.#workers[workerFor(note, this.#workers.length)];
    if (worker === undefined) {
      throw new InvalidOperationError({
        message: "the Solve pool has no workers",
        part: "solve-worker",
      });
    }
    return worker;
  }

  /**
   * A worker's channel, started if it is not yet running.
   */
  #channel(worker: PoolWorker): Promise<SolveChannel> {
    // A new worker is given the rates before its first note; one that refuses them still works
    // out notes, converting nothing.
    worker.channel ??= this.#spawn().then(async (channel) => {
      await this.#sendRates(channel).catch((error: unknown) =>
        logError(UnexpectedError.from(error, "solve-worker"))
      );
      return channel;
    });
    return worker.channel;
  }

  /**
   * Gives one worker the pool's rates as they are now.
   */
  async #sendRates(channel: SolveChannel): Promise<void> {
    const { rates, allowed, unavailable } = this.#rates;
    const message = {
      type: "solve.rates",
      rates,
      allowed,
      ...(unavailable === true ? { unavailable } : {}),
    };
    await channel.call(message, [], EVALUATE_TIMEOUT_MS);
  }

  /**
   * The exchange rates every note is worked out with from now on, given to each running
   * worker and to every worker started later. Resolves once each running worker holds them;
   * a worker that fails to take them is left to fail its next note as it would anyway.
   */
  async setRates(state: RatesState): Promise<void> {
    this.#rates = state;
    if (this.#closed) return;
    const running = this.#workers.flatMap((worker) =>
      worker.channel === null ? [] : [worker.channel]
    );
    await Promise.allSettled(
      running.map(async (starting) => await this.#sendRates(await starting)),
    );
  }

  /**
   * The rates the pool hands its workers.
   */
  get rates(): RatesState {
    return this.#rates;
  }

  /**
   * Works out a note, as soon as `priority` says. Answers its lines' results and its Total
   * (ADR-0163), or null when a newer text of the same note was sent meanwhile (its results are
   * the ones to show) or the pool is closed.
   */
  work(
    note: string,
    text: string,
    priority: SolvePriority = "typing",
  ): Promise<NoteWorkedOut | null> {
    if (this.#closed) return Promise.resolve(null);
    const worker = this.#workerOf(note);
    const ticket = ++this.#next;
    this.#latest.set(note, ticket);
    const answer = new Promise<NoteWorkedOut | null>((settle, fail) => {
      worker.queue.add({ note, text, ticket, settle, fail }, priority);
    });
    void this.#pump(worker);
    return answer;
  }

  /**
   * Works out a note as `work` does, answering only its lines' results.
   */
  async evaluate(
    note: string,
    text: string,
    priority: SolvePriority = "typing",
  ): Promise<readonly NoteLine[] | null> {
    return (await this.work(note, text, priority))?.lines ?? null;
  }

  /**
   * Moves a note still waiting for its worker up to `priority`, never down: a note that came on
   * screen while the board was being worked out. A note not waiting is left as it is.
   */
  prioritize(note: string, priority: SolvePriority): void {
    if (!this.#closed) this.#workerOf(note).queue.raise(note, priority);
  }

  /**
   * The words offered at `at` on line `line` (from 0) of note `note`, the line reading `text`
   * (ADR-0161). Asked of the note's own worker, which knows the names the note defines, without
   * waiting in the note's queue: the worker answers it after the note it is working out, if any.
   * Nothing is offered once the pool is closed; an answer the worker got wrong is refused.
   */
  async suggest(note: string, line: number, text: string, at: number): Promise<NoteSuggestions> {
    if (this.#closed) return NO_SUGGESTIONS;
    const channel = await this.#channel(this.#workerOf(note));
    const reply = await channel.call(
      { type: "solve.suggest", note, line, text, at },
      [],
      SUGGEST_TIMEOUT_MS,
    );
    const result = check(SOLVE_SUGGESTIONS, reply, "solve.suggestions");
    if (!result.ok) {
      const { path, message } = result.problem;
      throw unreadable(`the Solve worker's suggestions could not be read: ${path}: ${message}`);
    }
    return result.value;
  }

  /**
   * The category of each part of `lines` of note `note`, each line its number (from 0) and its
   * text now (ADR-0162). Asked of the note's own worker as a suggestion is, without waiting in
   * the note's queue. No parts once the pool is closed; an answer the worker got wrong is
   * refused.
   */
  async tokens(
    note: string,
    lines: readonly { readonly line: number; readonly text: string }[],
  ): Promise<NoteTokens> {
    if (this.#closed) return NO_TOKENS;
    const channel = await this.#channel(this.#workerOf(note));
    const reply = await channel.call({ type: "solve.tokens", note, lines }, [], SUGGEST_TIMEOUT_MS);
    const result = check(SOLVE_TOKENS_READ, reply, "solve.tokens.read");
    if (!result.ok) {
      const { path, message } = result.problem;
      throw unreadable(`the Solve worker's colors could not be read: ${path}: ${message}`);
    }
    return result.value;
  }

  /**
   * Gives a worker that is free the next note waiting for it, and the one after once that is
   * answered, until none waits.
   */
  async #pump(worker: PoolWorker): Promise<void> {
    if (worker.busy) return;
    const queued = worker.queue.next();
    if (queued === undefined) return;
    worker.busy = true;
    try {
      queued.settle(await this.#workOut(worker, queued));
    } catch (error) {
      queued.fail(error);
    } finally {
      worker.busy = false;
      void this.#pump(worker);
    }
  }

  /**
   * One note worked out by its worker: its lines' results and its Total, or null when a newer
   * text overtook it while it was being worked out or the pool closed meanwhile.
   */
  async #workOut(worker: PoolWorker, queued: QueuedNote): Promise<NoteWorkedOut | null> {
    if (this.#closed) return null;
    const { note, text, ticket } = queued;
    const channel = await this.#channel(worker);
    const reply = await channel.call(
      { type: "solve.evaluate", note, text },
      [],
      EVALUATE_TIMEOUT_MS,
    );
    if (this.#closed || this.#latest.get(note) !== ticket) return null;
    this.#latest.delete(note);
    const result = check(SOLVE_RESULT, reply, "solve.result");
    if (!result.ok) {
      const { path, message } = result.problem;
      throw unreadable(`the Solve worker's answer could not be read: ${path}: ${message}`);
    }
    const { lines, total } = result.value;
    return total === undefined ? { lines } : { lines, total };
  }

  /**
   * Stops every worker; every note still waiting is answered null.
   */
  async close(): Promise<void> {
    this.#closed = true;
    for (const worker of this.#workers) {
      for (const queued of worker.queue.drain()) queued.settle(null);
      // A worker that never started has no channel to close: its failure was told to the notes
      // that waited for it, so only a channel that started is closed.
      const [started] = await Promise.allSettled([worker.channel]);
      if (started.status === "fulfilled") started.value?.close();
      worker.channel = null;
    }
  }
}

/**
 * The refusal of an answer from a Solve worker that did not read through its schema.
 */
function unreadable(message: string): FormatError {
  return new FormatError({ message, part: "solve-worker" });
}
