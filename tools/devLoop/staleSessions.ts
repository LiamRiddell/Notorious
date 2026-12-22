/**
 * @module
 * Ends a thread's warm session when the owner commits or reverts the thread's change (ADR-0619,
 * ADR-0638). Revert puts files back and Done commits them, so the session's picture of the files
 * is out of date, as it is after Undo. The loop notes what the thread's change looked like when the
 * thread last ran; a different outcome since then (a Done or a Revert) ends the session, both
 * before the next turn (always) and on a short sweep (so the process does not linger).
 */
import { loggedFallback } from "@notorious/validation/errorReports";
import { type ChangeStore } from "../devFeedback/changeStore.ts";
import { type WarmSessionPool } from "./warmSession.ts";

/**
 * How often the sweep looks, in milliseconds.
 */
export const STALE_SWEEP_MS = 2_000;

/**
 * Watches the outcome of each thread that has a warm session.
 */
export class StaleSessions {
  readonly #sessions: WarmSessionPool;
  readonly #changes: ChangeStore;
  readonly #seen = new Map<string, string>();

  constructor(sessions: WarmSessionPool, changes: ChangeStore) {
    this.#sessions = sessions;
    this.#changes = changes;
  }

  /**
   * Notes the thread's outcome now: its session knows the files as they are.
   */
  async note(thread: string): Promise<void> {
    this.#seen.set(thread, await this.#signature(thread));
  }

  /**
   * Ends the thread's session when its change was committed or reverted since it was noted.
   * Answers whether it did.
   */
  async check(thread: string): Promise<boolean> {
    if (!this.#sessions.isWarm(thread)) return false;
    const now = await this.#signature(thread);
    if (now === (this.#seen.get(thread) ?? now)) return false;
    this.#sessions.close(thread);
    this.#seen.delete(thread);
    return true;
  }

  /**
   * Checks every thread that has a session.
   */
  async sweep(): Promise<void> {
    for (const thread of this.#sessions.threads()) await this.check(thread);
  }

  /**
   * Sweeps now and then until `signal` ends. A sweep that fails is logged and the next one runs.
   */
  watch(signal: AbortSignal): void {
    const timer = setInterval(() => {
      this.sweep().catch((error: unknown) => loggedFallback(error, undefined, "process"));
    }, STALE_SWEEP_MS);
    Deno.unrefTimer(timer);
    signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }

  async #signature(thread: string): Promise<string> {
    const view = await this.#changes.view(thread);
    return view.outcome === null ? "" : JSON.stringify(view.outcome);
  }
}
