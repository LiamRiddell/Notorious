/**
 * @module
 * What the panel knows of the agent's change in the threads it shows (ADR-0619): asked of the
 * server for the open thread and the open floating thread, and moved by Done and Revert. A press
 * and a question each start a new epoch, so an answer that was asked before a press and arrives
 * after it is dropped and never drawn over the newer state.
 */
import type { ChangeState } from "./changeBar.ts";
import type { FeedbackTransport, Outcome } from "./client.ts";

/**
 * The change states of the threads on screen, and the calls that keep them current.
 */
export class ChangeTracker {
  /**
   * The state of each thread asked about.
   */
  readonly states = new Map<string, ChangeState>();
  readonly #transport: FeedbackTransport;
  #epoch = 0;

  constructor(transport: FeedbackTransport) {
    this.#transport = transport;
  }

  /**
   * Asks the server about each thread in `threads` (the open thread and the open floating thread,
   * the only ones whose buttons are on screen; null for none) and forgets the others. A thread the
   * server cannot answer for is forgotten too.
   */
  async load(threads: readonly (string | null)[]): Promise<void> {
    const ids = new Set(threads.filter((id) => id !== null));
    for (const id of [...this.states.keys()]) if (!ids.has(id)) this.states.delete(id);
    const epoch = ++this.#epoch;
    for (const id of ids) {
      const answer = await this.#transport.change(id);
      if (epoch !== this.#epoch) return;
      const pending = this.states.get(id)?.pending ?? null;
      if (answer.ok) this.states.set(id, { summary: answer.value, pending });
      else this.states.delete(id);
    }
  }

  /**
   * Presses Done or Revert on a thread: the button shows it is busy (`redraw` is called), the
   * server commits or restores, and the answer comes back. Null when there was nothing to press.
   */
  async conclude(
    id: string,
    action: "done" | "revert",
    redraw: () => void,
  ): Promise<Outcome<null> | null> {
    const current = this.states.get(id);
    if (current === undefined || current.pending !== null) return null;
    this.#epoch++;
    this.states.set(id, { ...current, pending: action });
    redraw();
    const answer = await this.#transport.conclude(id, action);
    this.#epoch++;
    this.states.delete(id);
    return answer;
  }
}
