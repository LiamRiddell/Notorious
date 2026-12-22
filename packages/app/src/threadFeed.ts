/**
 * @module
 * One thread of the vault, kept current for the side panel's Thread view (#1442): it follows the
 * `thread/<id>` topic, whose snapshot carries the thread's latest messages, oldest first, and
 * whose `thread.message` events carry each message posted after it, by the person or an agent.
 * Every event is read against its schema; one that does not fit, or belongs to another thread,
 * is ignored, and a message heard twice is kept once. It does not import React; the view
 * subscribes to it with `useSyncExternalStore`.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant View as Thread view
 *   participant Feed as ThreadFeed
 *   participant Core
 *   View->>Feed: start
 *   Feed->>Core: subscribe thread/T
 *   Core-->>Feed: thread.snapshot (latest messages)
 *   Core-->>Feed: thread.message (each one posted)
 *   View->>Feed: stop
 * ```
 */
import {
  MAX_THREAD_PAGE,
  THREAD_MESSAGE_POSTED,
  THREAD_SNAPSHOT,
  type ThreadMessageView,
} from "@notorious/protocol";
import { readEventData, unlessCoreFailed } from "./bridge.ts";
import type { Bridge, PageEvent } from "./bridge.ts";
import { Observable, reasonOf, type Standing } from "./boardRecord.ts";

/**
 * What the Thread view draws of a thread the vault keeps.
 */
export interface ThreadFeedState {
  readonly standing: Standing;
  /**
   * The messages, oldest first, at most MAX_THREAD_PAGE: the oldest go first past it.
   */
  readonly messages: readonly ThreadMessageView[];
  /**
   * Why following the thread failed, in the core's words, or null.
   */
  readonly problem: string | null;
}

/**
 * A thread of the vault, kept current.
 */
export class ThreadFeed extends Observable<ThreadFeedState> {
  readonly #bridge: Pick<Bridge, "subscribe">;
  readonly #thread: string;
  #generation = 0;
  #stopStream: (() => void) | null = null;
  #stopped = true;

  constructor(bridge: Pick<Bridge, "subscribe">, thread: string) {
    super({ standing: "loading", messages: [], problem: null });
    this.#bridge = bridge;
    this.#thread = thread;
  }

  /**
   * Follows the thread. Starting a started feed does nothing.
   */
  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    const generation = this.#generation;
    this.#bridge.subscribe(`thread/${this.#thread}`, (event) => this.#heard(event))
      .then((stop) => {
        // Stopped before the subscription was confirmed: let it go at once.
        if (this.#stopped || generation !== this.#generation) stop();
        else this.#stopStream = stop;
      })
      .catch((error) => {
        // Only the core's refusal of the topic is the view's to say; anything else is thrown on.
        unlessCoreFailed(error, undefined);
        if (generation !== this.#generation) return;
        this.set({ ...this.state, standing: "failed", problem: reasonOf(error) });
      });
  }

  /**
   * Stops following; events that arrive afterwards are dropped.
   */
  stop(): void {
    this.#stopped = true;
    this.#generation++;
    this.#stopStream?.();
    this.#stopStream = null;
  }

  /**
   * An event of the thread's topic: the snapshot replaces the messages, a message posted joins
   * them once.
   */
  #heard(event: PageEvent): void {
    if (this.#stopped) return;
    if (event.name === "thread.snapshot") {
      const snapshot = readEventData(THREAD_SNAPSHOT, event);
      if (snapshot === null || snapshot.thread !== this.#thread) return;
      this.set({ standing: "ready", messages: snapshot.messages, problem: null });
      return;
    }
    if (event.name !== "thread.message") return;
    const posted = readEventData(THREAD_MESSAGE_POSTED, event);
    if (posted === null || posted.thread !== this.#thread) return;
    if (this.state.messages.some((message) => message.id === posted.message.id)) return;
    const messages = [...this.state.messages, posted.message].slice(-MAX_THREAD_PAGE);
    this.set({ standing: "ready", messages, problem: null });
  }
}
