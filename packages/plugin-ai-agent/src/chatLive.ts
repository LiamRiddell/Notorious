/**
 * @module
 * The reply as it is written, from the core to the screen (agent chat step 8, ADR-0538, docs/
 * features/agent-chat.md sections 11.1 and 14.3). `followRun` follows the run's topic before the
 * question is sent; each event is folded at once into a pending `LiveState` (`chatStream.ts`, a few
 * microseconds), and the `StreamApplier` publishes it to the `LiveStore` once per animation frame, so
 * however many events arrive in a frame the screen is told once. The store is not the chat's
 * snapshot: the transcript does not draw again for a word, only the one row that shows the live
 * reply.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Applier as StreamApplier
 *   participant Live as LiveStore
 *   participant Row as The live row
 *   Core-->>Applier: run.text, run.step.start (any number in a frame)
 *   Applier->>Applier: fold into the pending state
 *   Applier->>Live: publish once, on the next frame
 *   Live-->>Row: one update, inside a transition
 * ```
 */
import type { Bridge } from "@notorious/app/plugin";
import { applyRunEvent, type LiveState, startLive, type StepResolver } from "./chatStream.ts";

/**
 * What the screen reads of the reply being written: its state, or null when no run is followed.
 */
export class LiveStore {
  #state: LiveState | null = null;
  readonly #listeners = new Set<() => void>();

  /**
   * The state now. The same object until something changes, so a store hook compares by identity.
   */
  readonly snapshot = (): LiveState | null => this.#state;

  /**
   * Calls `listener` after every change; answers the function that stops it.
   */
  readonly subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /**
   * Keeps `state`, or none with null, and tells the listeners when it is not the one held.
   */
  set(state: LiveState | null): void {
    if (state === this.#state) return;
    this.#state = state;
    for (const listener of [...this.#listeners]) listener();
  }
}

/**
 * Asks for `callback` on the next frame; answers the function that takes the request back.
 */
export type FrameRequest = (callback: () => void) => () => void;

/**
 * The window's animation frame, or a timer a frame long where it has none (a test, a window that
 * is not drawn).
 */
export function nextFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === "function") {
    const frame = requestAnimationFrame(() => callback());
    return () => cancelAnimationFrame(frame);
  }
  const timer = setTimeout(callback, 16);
  return () => clearTimeout(timer);
}

/**
 * The name of the mark and measure each publish leaves for the profiler, which the budget
 * `chat.stream.fold` is read from.
 */
export const APPLY_MARK = "chat.stream.fold";

/**
 * Folds a run's events and publishes the result once per frame.
 */
export class StreamApplier {
  readonly #store: LiveStore;
  readonly #frame: FrameRequest;
  #pending: LiveState;
  /**
   * The state this applier last put in the store: when the store holds another (the window reset
   * the chat, or another run began) this applier no longer owns it and puts nothing more there.
   */
  #published: LiveState;
  #cancel: (() => void) | null = null;
  #stopped = false;

  readonly #resolve: StepResolver | undefined;

  constructor(
    store: LiveStore,
    run: string,
    frame: FrameRequest = nextFrame,
    board: string | null = null,
    resolve?: StepResolver,
  ) {
    this.#store = store;
    this.#frame = frame;
    this.#resolve = resolve;
    this.#pending = startLive(run, board);
    this.#published = this.#pending;
    store.set(this.#pending);
  }

  /**
   * Folds one event into the pending state and asks for a frame to publish it, if none is asked
   * for. An event after `stop` is not heard.
   */
  hear(name: string, data: unknown): void {
    if (this.#stopped) return;
    const next = applyRunEvent(this.#pending, name, data, this.#resolve);
    if (next === this.#pending) return;
    this.#pending = next;
    this.#cancel ??= this.#frame(() => this.#publish());
  }

  /**
   * The state the events so far came to, published or not.
   */
  get pending(): LiveState {
    return this.#pending;
  }

  /**
   * Publishes what is pending now and hears nothing more.
   */
  stop(): void {
    if (this.#stopped) return;
    this.#stopped = true;
    this.#cancel?.();
    this.#cancel = null;
    this.#put();
  }

  /**
   * Puts the pending state in the store, if the store still holds what this applier put there.
   */
  #put(): void {
    if (this.#store.snapshot() !== this.#published) return;
    this.#published = this.#pending;
    this.#store.set(this.#pending);
  }

  /**
   * Publishes the pending state, as the profiler's mark.
   */
  #publish(): void {
    this.#cancel = null;
    if (this.#stopped) return;
    const started = typeof performance === "undefined" ? 0 : performance.now();
    this.#put();
    if (typeof performance !== "undefined" && typeof performance.measure === "function") {
      performance.measure(APPLY_MARK, { start: started, end: performance.now() });
    }
  }
}

/**
 * How a page follows a topic: the bridge's `subscribe`, which hears the snapshot and each event.
 */
export type Follow = (
  topic: string,
  listener: (event: { readonly name: string; readonly data: unknown }) => void,
) => Promise<() => void>;

/**
 * The way to the core: its registered commands, and where it can, following a topic, which is how
 * the words of a reply reach the page while they are written (ADR-0538). A route with no `follow`
 * (a stand-in) asks without streaming and the reply shows whole at its end.
 */
export type CoreRoute = Pick<Bridge, "command"> & { readonly follow?: Follow };

/**
 * What following a run came to: the applier, the way to stop following, and a promise that settles
 * when the topic is followed or the bridge refused it.
 */
export interface Followed {
  readonly applier: StreamApplier;
  /**
   * Publishes what is pending, stops hearing and lets the topic go. Safe to call twice, and while
   * the topic is still being followed.
   */
  readonly stop: () => void;
  /**
   * Settles, never rejecting, once the topic is followed or the bridge said it could not be.
   */
  readonly ready: Promise<void>;
}

/**
 * Follows the topic of run `run` into `store`, before the run is asked for so nothing it says is
 * missed. A topic the core refuses, or a bridge that is gone, is no failure of the turn: the reply
 * shows whole at its end, as it did before streaming; `onFailure` is told what the bridge said.
 */
export function followRun(
  follow: Follow,
  run: string,
  store: LiveStore,
  onFailure: (error: unknown) => void,
  frame: FrameRequest = nextFrame,
  board: string | null = null,
  resolve?: StepResolver,
): Followed {
  const applier = new StreamApplier(store, run, frame, board, resolve);
  let release: (() => void) | null = null;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    applier.stop();
    release?.();
    release = null;
  };
  const ready = follow(`run/${run}`, (event) => applier.hear(event.name, event.data)).then(
    (off) => {
      // Stopped before the core answered: the topic is let go at once.
      if (stopped) off();
      else release = off;
    },
    (error: unknown) => onFailure(error),
  );
  return { applier, stop, ready };
}
