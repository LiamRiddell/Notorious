/**
 * @module
 * Cursor chat (#985, ADR-0238): a short message that follows a person's cursor on every screen
 * for a few seconds. It rides in presence and is never stored in the board. This module holds the
 * two small rules behind it, free of the page so each can be tested alone: `ChatSender` decides
 * whether the person may send now and what is sent, and `ChatWatch` decides how long each message
 * from someone else is shown, so a writer that never clears one cannot keep it on a screen.
 *
 * ```mermaid
 * flowchart LR
 *   TYPED["typed text"] --> SENDER["ChatSender: clean, rate limit"]
 *   SENDER -->|"chat, for CHAT_SHOW_MS"| PRESENCE["presence"]
 *   PRESENCE --> WATCH["ChatWatch: shown for CHAT_SHOW_MS from first seen"]
 *   WATCH --> BUBBLE["bubble next to the cursor"]
 * ```
 */
import { CHAT_GAP_MS, CHAT_SHOW_MS, chatTextOf } from "@notorious/protocol";
import type { PresenceEntry } from "@notorious/app/plugin";

/**
 * Why a message was not sent: nothing visible in it, or too soon after the last one.
 */
export type ChatRefusal = "empty" | "too_fast";

/**
 * The cursor chat box the board shows: the input while the person types, or the message they sent
 * until it fades. `at` is a point in the window's pixels, where the pointer was.
 */
export type ChatBox = {
  readonly phase: "typing" | "sent";
  readonly text: string;
  readonly at: { readonly x: number; readonly y: number };
};

/**
 * What a refusal says to the person.
 */
export function chatRefusalText(refusal: ChatRefusal): string {
  return refusal === "empty"
    ? "There is nothing to say: the message is empty."
    : "Wait a moment before the next message.";
}

/**
 * The outcome of asking to send: the cleaned text, or the reason it was refused.
 */
export type ChatAttempt =
  | { readonly sent: true; readonly text: string }
  | { readonly sent: false; readonly refusal: ChatRefusal };

/**
 * The person's own sending: cleans what was typed and allows one message every CHAT_GAP_MS.
 */
export class ChatSender {
  #lastSentAt: number | null = null;

  /**
   * Asks to send `typed` at time `now` (milliseconds). The text is cleaned (hidden characters
   * out, spaces tidied, cut to the limit); an empty result is refused before the rate limit is
   * spent, so a stray Enter does not cost the next message. A clock that went backwards counts
   * as too soon rather than as time passed.
   */
  attempt(typed: unknown, now: number): ChatAttempt {
    const text = typeof typed === "string" ? chatTextOf(typed) : "";
    if (text === "") return { sent: false, refusal: "empty" };
    const last = this.#lastSentAt;
    if (last !== null && !(now - last >= CHAT_GAP_MS)) return { sent: false, refusal: "too_fast" };
    this.#lastSentAt = now;
    return { sent: true, text };
  }
}

/**
 * One session's message as watched: the text and when it was first seen.
 */
interface Seen {
  readonly text: string;
  readonly since: number;
}

/**
 * How long each other writer's message has been on screen. A message is shown from the time it is
 * first seen until CHAT_SHOW_MS later, whatever the sender does; a new text, or the same text
 * sent again after presence without it, starts afresh.
 */
export class ChatWatch {
  readonly #seen = new Map<string, Seen>();

  /**
   * `entries` with every expired message taken out, at time `now`. Entries without a message
   * are returned as they are; sessions no longer present are forgotten.
   */
  filter(entries: readonly PresenceEntry[], now: number): readonly PresenceEntry[] {
    const present = new Set<string>();
    const shown = entries.map((entry) => {
      const chat = entry.chat;
      if (chat === undefined) return entry;
      present.add(entry.session);
      const known = this.#seen.get(entry.session);
      const seen = known?.text === chat ? known : { text: chat, since: now };
      this.#seen.set(entry.session, seen);
      if (now - seen.since < CHAT_SHOW_MS) return entry;
      const { chat: _expired, ...rest } = entry;
      return rest;
    });
    for (const session of [...this.#seen.keys()]) {
      if (!present.has(session)) this.#seen.delete(session);
    }
    return shown;
  }

  /**
   * When the next message shown now expires, or undefined when none is waiting to.
   */
  nextExpiry(now: number): number | undefined {
    let next: number | undefined;
    for (const seen of this.#seen.values()) {
      const expires = seen.since + CHAT_SHOW_MS;
      if (expires > now && (next === undefined || expires < next)) next = expires;
    }
    return next;
  }
}
