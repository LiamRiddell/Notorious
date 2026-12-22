/**
 * @module
 * The built-in agent's runs that are going on, by the window that asked (#1441, ADR-0538): each
 * run has a Stop signal, kept while it runs, so the window's `app.agent.run.stop` ends the runs it
 * started at their next step and closing the app ends every one. A run's progress is told to the
 * page through the core's events (runProgress.ts).
 */
import type { AgentAnswer } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import { type AgentQuestion, type AgentRunParts, runAgent, type RunHolds } from "./agentRun.ts";
import { type ApprovalAnswer, type RunApprovals } from "./runApprovals.ts";
import { AgentTurns } from "./agentTurns.ts";

/**
 * The most chats of one window the person may have allowed to edit without asking; the oldest are
 * let go past it, so a window cannot grow the set without end.
 */
export const MAX_ALLOWED_CHATS = 100;

/**
 * The runs of every window.
 */
export class AgentRuns {
  readonly #byWindow = new Map<string, Set<AbortController>>();
  /**
   * The progress ids of the runs going on, by window: one id is one run's topic, so a second run
   * under an id that is running would interleave its events with the first's.
   */
  readonly #ids = new Set<string>();
  /**
   * The approvals of the runs going on, by window and progress id: the only way an answer reaches a
   * card, so one window cannot answer another's, and a run that is over has none.
   */
  readonly #approvals = new Map<string, RunApprovals>();
  /**
   * The chats the person allowed to edit without asking, by window, until the app closes.
   */
  readonly #allowedChats = new Map<string, Set<string>>();
  /**
   * The turns that changed a board, by window: what Undo and Redo look up.
   */
  readonly turns = new AgentTurns();
  /**
   * The runs whose window closed or left their vault: whatever they answer after that is not kept,
   * so nothing of theirs outlives the window (ADR-0541).
   */
  readonly #released = new WeakSet<AbortController>();

  /**
   * Runs `input` for `window` with `parts`, keeping its Stop signal while it runs.
   */
  async ask(parts: AgentRunParts, input: AgentQuestion, window: string): Promise<AgentAnswer> {
    // The id is the topic of the run's progress, so one that is running is refused by name.
    const id = input.run === undefined ? null : `${window} ${input.run}`;
    if (id !== null && this.#ids.has(id)) {
      throw new InvalidOperationError({
        message: "A run is already going on under that progress id.",
        context: { argument: "run" },
      });
    }
    if (id !== null) this.#ids.add(id);
    const stop = new AbortController();
    const runs = this.#byWindow.get(window) ?? new Set();
    this.#byWindow.set(window, runs.add(stop));
    try {
      return await runAgent({ ...parts, holds: this.#holds(window, stop) }, input, stop.signal);
    } finally {
      if (id !== null) this.#ids.delete(id);
      runs.delete(stop);
      if (runs.size === 0) this.#byWindow.delete(window);
    }
  }

  /**
   * What a run of `window` is given so its changing calls wait for the person and its turn can be
   * undone (ADR-0541, ADR-0542).
   */
  #holds(window: string, controller: AbortController): RunHolds {
    return {
      chatAllowed: (chat) => this.#allowedChats.get(window)?.has(chat) === true,
      allowChat: (chat) => {
        if (this.#released.has(controller)) return;
        const chats = this.#allowedChats.get(window) ?? new Set<string>();
        this.#allowedChats.set(window, chats);
        chats.delete(chat);
        chats.add(chat);
        // The oldest allowance goes first, as a set keeps the order its members went in.
        for (const old of chats) {
          if (chats.size <= MAX_ALLOWED_CHATS) break;
          chats.delete(old);
        }
      },
      revokeChat: (chat) => void this.#allowedChats.get(window)?.delete(chat),
      newId: () => crypto.randomUUID(),
      register: (run, approvals) => {
        const key = `${window} ${run}`;
        this.#approvals.set(key, approvals);
        return () => {
          if (this.#approvals.get(key) === approvals) this.#approvals.delete(key);
        };
      },
      keepTurn: (turn) => {
        if (!this.#released.has(controller)) this.turns.keep(window, turn);
      },
    };
  }

  /**
   * The person's answer to a card of a run `window` started. Refused by name when `window` has no
   * such run going on (another window's, one that ended, or one never made) or the request is not
   * the one waiting.
   */
  answer(window: string, run: string, request: string, answer: ApprovalAnswer): void {
    const approvals = this.#approvals.get(`${window} ${run}`);
    if (approvals === undefined) {
      throw new InvalidOperationError({
        code: "agent.approval-unknown",
        message: "No run of this window is waiting for that answer",
      });
    }
    approvals.answer(request, answer);
  }

  /**
   * Lets go of what `window` kept: the chats it allowed and the turns it can undo.
   */
  forget(window: string): void {
    this.#allowedChats.delete(window);
    this.turns.forget(window);
  }

  /**
   * The window closed or left its vault: its runs stop (their cards expire and the calls held are
   * refused), and what it kept goes, the chats it allowed and the turns it could undo.
   */
  release(window: string): void {
    for (const run of this.#byWindow.get(window) ?? []) this.#released.add(run);
    this.stop(window);
    this.forget(window);
  }

  /**
   * Stops the runs `window` started; each ends at its next step. Answers how many were stopped.
   */
  stop(window: string): number {
    const runs = [...this.#byWindow.get(window) ?? []];
    for (const run of runs) run.abort();
    return runs.length;
  }

  /**
   * Stops every run of every window, as closing the app does.
   */
  stopAll(): void {
    for (const runs of this.#byWindow.values()) for (const run of runs) run.abort();
  }
}
