/**
 * @module
 * How an agent is told it was mentioned in a comment (#208, ADR-0192 addendum). The collaboration
 * server sends its connection a `mentioned` message; the gateway turns that into
 *
 * - a message on the agent's own thread, which the agent reads with the thread tools and the page
 *   sees on the thread's topic as a `thread.message`, and
 * - a `notifications/resources/updated` for the board's comments resource carrying the thread
 *   and message ids, when the agent follows that resource.
 *
 * ```mermaid
 * flowchart LR
 *   SERVER["mentioned (from the server)"] --> LIMIT{"Within 30 a minute?"}
 *   LIMIT -->|"yes"| THREAD["A message on the agent's thread"]
 *   LIMIT -->|"yes"| NOTIFY["resources/updated, comments"]
 *   LIMIT -->|"no"| LEFT["Left for board.comment.list with mentioning"]
 * ```
 *
 * A writer who comments in a loop cannot fill an agent's thread: past the limit, mentions are
 * dropped here and found with `board.comment.list`.
 */
import { MAX_THREAD_MESSAGE, type MentionedMessage } from "@notorious/protocol";

/**
 * The most mentions delivered to one agent in one window.
 */
export const MENTION_BURST = 30;

/**
 * The window the burst is counted in, in milliseconds.
 */
export const MENTION_WINDOW_MS = 60_000;

/**
 * Counts the mentions delivered to one agent, so a flood is dropped rather than delivered.
 */
export class MentionLimit {
  #from = 0;
  #count = 0;

  /**
   * Whether one more mention may be delivered at time `now`, counting it when it may. The count
   * starts again once a window has passed since its first mention; a clock that goes back starts
   * it again too.
   */
  allow(now: number): boolean {
    if (!Number.isFinite(now)) return false;
    if (this.#count === 0 || now < this.#from || now - this.#from >= MENTION_WINDOW_MS) {
      this.#from = now;
      this.#count = 0;
    }
    if (this.#count >= MENTION_BURST) return false;
    this.#count++;
    return true;
  }
}

/**
 * The thread message that tells an agent of a mention: who wrote it, where it is and what it
 * says, the text cut to fit a thread message. Plain text, however the comment was written.
 */
export function mentionText(message: MentionedMessage): string {
  const head = `${message.author.name} (${message.author.kind}) mentioned you in comment thread ` +
    `${message.thread} on board ${message.board}, message ${message.message}:\n\n`;
  return head + [...message.text].slice(0, Math.max(0, MAX_THREAD_MESSAGE - head.length)).join("");
}

/**
 * What a resource notification carries about a mention: where it is and who wrote it, not the
 * text, which the agent reads from the board or its thread.
 */
export function mentionMeta(message: MentionedMessage): Readonly<Record<string, unknown>> {
  return {
    "notorious/mention": {
      thread: message.thread,
      message: message.message,
      author: { kind: message.author.kind, name: message.author.name },
      at: message.at,
    },
  };
}
