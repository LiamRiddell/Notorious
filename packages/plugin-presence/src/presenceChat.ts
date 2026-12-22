/**
 * @module
 * One open board's cursor chat (#985, ADR-0238), as the presence plugin's board part keeps it:
 * the person's own message, sent with presence until its timer ends it, and where its box is on
 * screen; and how long each other person's message has been shown, so their cursors drop it when
 * its time is up and are drawn again then.
 *
 * ```mermaid
 * flowchart LR
 *   SAY["app.view.say"] --> SENDER["ChatSender: clean, rate limit"]
 *   SENDER -->|"chat, for CHAT_SHOW_MS"| PRESENCE["host.send"]
 *   OTHERS["cursors(others)"] --> WATCH["ChatWatch"]
 *   WATCH -->|"next expiry"| REDRAW["host.redrawCursors"]
 * ```
 */
import { CHAT_SHOW_MS } from "@notorious/protocol";
import { type BoardPartHost, boardToScreen, type PresenceEntry } from "@notorious/app/plugin";
import { type ChatBox, type ChatRefusal, ChatSender, ChatWatch } from "./cursorChat.ts";

/**
 * Where the chat shows what the person types and sends.
 */
export type ChatShow = (box: ChatBox | null) => void;

/**
 * The cursor chat of one open board.
 */
export class BoardChat {
  readonly #host: BoardPartHost;
  readonly #show: ChatShow;
  readonly #sender = new ChatSender();
  readonly #watch = new ChatWatch();
  #text: string | null = null;
  #at: { readonly x: number; readonly y: number } | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #watchTimer: ReturnType<typeof setTimeout> | null = null;
  #closed = false;

  constructor(host: BoardPartHost, show: ChatShow) {
    this.#host = host;
    this.#show = show;
  }

  /**
   * The person's message as their presence carries it, or null while they show none.
   */
  get text(): string | null {
    return this.#text;
  }

  /**
   * Opens the input at the pointer, or at the middle of the safe area when the pointer is not
   * over the board. Escape closes it in the input itself; a message already sent keeps showing
   * to others until it fades.
   */
  open(): void {
    const camera = this.#host.camera();
    const menu = this.#host.menuPoint();
    if (camera === null || menu === null) return;
    const pointer = this.#host.pointer();
    const at = pointer === null ? menu : boardToScreen(camera, pointer);
    this.#at = this.#host.toWindow(at);
    this.#show({ phase: "typing", text: "", at: this.#at });
  }

  /**
   * Shows `typed` next to the person's cursor on every screen for CHAT_SHOW_MS: cleaned to plain
   * text, carried in presence and stored nowhere. A new message replaces the last. Returns why it
   * was refused (nothing visible in it, or too soon after the last), else null.
   */
  say(typed: string): ChatRefusal | null {
    const attempt = this.#sender.attempt(typed, this.#host.now());
    if (!attempt.sent) return attempt.refusal;
    this.#text = attempt.text;
    this.#at ??= this.#host.toWindow(this.#host.pointer() ?? { x: 0, y: 0 });
    this.#show({ phase: "sent", text: attempt.text, at: this.#at });
    this.#host.send();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#end(), CHAT_SHOW_MS);
    return null;
  }

  /**
   * Ends the person's message: presence goes out without it and its box goes.
   */
  #end(): void {
    this.#timer = null;
    this.#text = null;
    this.#at = null;
    this.#show(null);
    this.#host.send();
  }

  /**
   * Everyone else with the messages still within their time, and a timer that draws the cursors
   * again when the next one expires.
   */
  cursors(others: readonly PresenceEntry[], now: number): readonly PresenceEntry[] {
    const shown = this.#watch.filter(others, now);
    if (this.#watchTimer !== null) clearTimeout(this.#watchTimer);
    this.#watchTimer = null;
    const expires = this.#watch.nextExpiry(now);
    if (expires === undefined || this.#closed) return shown;
    this.#watchTimer = setTimeout(() => {
      this.#watchTimer = null;
      this.#host.redrawCursors();
    }, expires - now + 1);
    return shown;
  }

  /**
   * The board is closing: no timer runs on. A bring never touches these timers, so a message sent
   * just before one still ends on time (#1605).
   */
  close(): void {
    this.#closed = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    if (this.#watchTimer !== null) clearTimeout(this.#watchTimer);
    this.#timer = null;
    this.#watchTimer = null;
  }
}
