/**
 * @module
 * The page's end of a board's content windows (#1754, ADR-0434 §12). A pointed block's view opens
 * a window through `openFor(block)`, which is the `ContentWindowOpen` its `ContentHost` is made
 * over: the router asks the core with `content.window.open`, and routes each
 * `board.content.window` event on the board's topic to the window it names, read through the
 * window message's schema. A message that arrives before the core's answer names its window is
 * held until it does; a window closed before that answer is closed on the core as soon as it
 * comes. A message that does not read, or names no window, is dropped and never reloads the board.
 */
import {
  CONTENT_WINDOW_MESSAGE,
  type ContentWindowMessage,
  type ContentWindowOpen,
} from "@notorious/plugins";
import { check, number, object, optional, text, unknownValue } from "@notorious/validation";
import { unlessCoreFailed } from "./bridge.ts";

/**
 * The most messages held for windows the core has not named yet, so a flood is cut.
 */
export const MAX_EARLY_MESSAGES = 64;

/**
 * How the router reaches the core.
 */
export interface ContentWindowCalls {
  readonly open: (block: string, request: unknown) => Promise<number>;
  readonly close: (subscription: number) => Promise<unknown>;
}

/**
 * A `board.content.window` event's data as the router reads it.
 */
const WINDOW_EVENT = object({
  // The board is the topic's; the router of that board alone hears the event.
  board: optional(text({ max: 64 })),
  subscription: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
  message: unknownValue(),
});

/**
 * Routes one board's content windows between its block views and the core.
 */
export class ContentWindowRouter {
  readonly #calls: ContentWindowCalls;
  readonly #listeners = new Map<number, (message: ContentWindowMessage) => void>();
  readonly #early = new Map<number, ContentWindowMessage[]>();
  #earlyCount = 0;
  #closed = false;

  constructor(calls: ContentWindowCalls) {
    this.#calls = calls;
  }

  /**
   * The transport block `block`'s content host opens its windows over.
   */
  openFor(block: string): ContentWindowOpen {
    return (request, listener) => {
      let subscription: number | null = null;
      let open = true;
      const finish = (message: ContentWindowMessage) => {
        if (open) listener(message);
      };
      this.#calls.open(block, request).then((given) => {
        if (!open || this.#closed) {
          void this.#close(given);
          return;
        }
        subscription = given;
        this.#listeners.set(given, finish);
        for (const message of this.#early.get(given) ?? []) finish(message);
        this.#earlyCount -= this.#early.get(given)?.length ?? 0;
        this.#early.delete(given);
      }, (error: unknown) => {
        // A core that refused the open (the board gone, the window closed) ends the window.
        unlessCoreFailed(error, undefined);
        finish({ kind: "refused", reason: "unreadable" });
      });
      return () => {
        open = false;
        if (subscription === null) return;
        this.#listeners.delete(subscription);
        void this.#close(subscription);
      };
    };
  }

  /**
   * Takes one `board.content.window` event's data.
   */
  receive(data: unknown): void {
    if (this.#closed) return;
    const event = check(WINDOW_EVENT, data, "content window event");
    if (!event.ok) return;
    const message = check(CONTENT_WINDOW_MESSAGE, event.value.message, "content window message");
    if (!message.ok) return;
    const { subscription } = event.value;
    const listener = this.#listeners.get(subscription);
    if (listener !== undefined) {
      if (message.value.kind === "closed") this.#listeners.delete(subscription);
      listener(message.value);
      return;
    }
    // Held for a window whose open the core has not answered yet, within the cap.
    if (this.#earlyCount >= MAX_EARLY_MESSAGES) return;
    const held = this.#early.get(subscription) ?? [];
    held.push(message.value);
    this.#early.set(subscription, held);
    this.#earlyCount += 1;
  }

  /**
   * Closes every window, as the board screen goes.
   */
  dispose(): void {
    this.#closed = true;
    for (const subscription of this.#listeners.keys()) void this.#close(subscription);
    this.#listeners.clear();
    this.#early.clear();
    this.#earlyCount = 0;
  }

  /**
   * Closes a window on the core; a core that cannot be reached has closed it already.
   */
  async #close(subscription: number): Promise<void> {
    await this.#calls.close(subscription).catch((error: unknown) =>
      unlessCoreFailed(error, undefined)
    );
  }
}
