/**
 * @module
 * When a collapsed card's peek opens and closes (#771, ADR-0189). Hovering a collapsed card's
 * header for `PEEK_DELAY_MS` opens a read-only preview of its body over the board; the pointer
 * moving to anything else, leaving, pressing or moving the view closes it, and so does Escape.
 * A peek is the person's own and changes nothing for anyone else.
 *
 * It costs nothing while idle: a timer exists only between the pointer settling on a collapsed
 * card and the peek opening, and no listener or frame is asked for otherwise. Time is given, never
 * read, so the scene, its tests and the story harness drive it the same way.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Idle
 *   Idle --> Waiting: hover a collapsed card
 *   Waiting --> Open: PEEK_DELAY_MS pass
 *   Waiting --> Idle: the pointer moves to another block or leaves
 *   Open --> Idle: another block, leave, press, view moves, Escape
 * ```
 */

/**
 * How long the pointer rests on a collapsed card's header before the peek opens, in milliseconds:
 * long enough that moving across a board opens none, short enough to feel asked for.
 */
export const PEEK_DELAY_MS = 400;

/**
 * What the intent waits with: starts a timer and answers how to call it off. A page uses
 * `setTimeout`; a test steps its own.
 */
export interface PeekTimers {
  after(task: () => void, milliseconds: number): () => void;
}

/**
 * The timers of a page.
 */
export const PAGE_PEEK_TIMERS: PeekTimers = {
  after: (task, milliseconds) => {
    const handle = setTimeout(task, milliseconds);
    return () => clearTimeout(handle);
  },
};

/**
 * What a peek intent tells the scene.
 */
export interface PeekEvents {
  /**
   * The peek of card `id` should show.
   */
  open(id: string): void;
  /**
   * The peek that showed should go.
   */
  close(): void;
}

/**
 * The one peek that is waiting to open or open now.
 */
export class PeekIntent {
  readonly #timers: PeekTimers;
  readonly #events: PeekEvents;
  readonly #delay: number;
  #waiting: string | null = null;
  #open: string | null = null;
  #cancel: (() => void) | null = null;

  /**
   * An intent that tells `events`, waiting `delay` milliseconds on `timers` before it opens.
   */
  constructor(timers: PeekTimers, events: PeekEvents, delay = PEEK_DELAY_MS) {
    this.#timers = timers;
    this.#events = events;
    this.#delay = delay;
  }

  /**
   * The card whose peek shows now, or null.
   */
  get open(): string | null {
    return this.#open;
  }

  /**
   * The card the pointer is on that may peek, or null for anything else: a card already
   * peeking or waiting is left as it is, any other card starts its wait afresh, and the peek of
   * another card goes.
   */
  hover(id: string | null): void {
    if (id !== null && (id === this.#open || id === this.#waiting)) return;
    this.#stopWaiting();
    if (this.#open !== null) this.close();
    if (id === null) return;
    this.#waiting = id;
    this.#cancel = this.#timers.after(() => {
      this.#waiting = null;
      this.#cancel = null;
      this.#open = id;
      this.#events.open(id);
    }, this.#delay);
  }

  /**
   * Opens the peek of card `id` now, with no wait, as a jump to a search result does: the peek of
   * another card goes, and a card already peeking is left as it is.
   */
  show(id: string): void {
    if (id === this.#open) return;
    this.#stopWaiting();
    if (this.#open !== null) this.close();
    this.#open = id;
    this.#events.open(id);
  }

  /**
   * Closes the peek and drops any wait; whether a peek was showing.
   */
  close(): boolean {
    this.#stopWaiting();
    if (this.#open === null) return false;
    this.#open = null;
    this.#events.close();
    return true;
  }

  /**
   * Calls off the wait for a peek.
   */
  #stopWaiting(): void {
    this.#cancel?.();
    this.#cancel = null;
    this.#waiting = null;
  }
}

/**
 * A peek asked for before the camera has arrived, as a jump to a search result asks for one
 * (#771, ADR-0189). The camera's move closes any peek, so the peek waits for the view it asked
 * the camera to reach: it opens once that view is the camera's and no glide is under way, and it
 * is dropped when the camera lands anywhere else, since the person moved the view on.
 */
export class ArrivalPeek {
  #id: string | null = null;
  #view: { readonly x: number; readonly y: number; readonly zoom: number } | null = null;

  /**
   * Waits to open the peek of card `id` when the camera reaches `view`, replacing any wait.
   */
  expect(
    id: string,
    view: { readonly x: number; readonly y: number; readonly zoom: number },
  ): void {
    this.#id = id;
    this.#view = view;
  }

  /**
   * Calls off the wait.
   */
  cancel(): void {
    this.#id = null;
    this.#view = null;
  }

  /**
   * Whether a peek is being waited for.
   */
  get waiting(): boolean {
    return this.#id !== null;
  }

  /**
   * Asked once a frame with the camera and whether a glide is still going: the card whose peek
   * should open now, or null. A glide under way keeps the wait; a camera landed on the view
   * opens the peek and ends the wait; a camera landed elsewhere ends it with nothing opened.
   */
  arrive(
    camera: { readonly x: number; readonly y: number; readonly zoom: number },
    gliding: boolean,
  ): string | null {
    if (this.#id === null || this.#view === null || gliding) return null;
    const id = this.#id;
    const view = this.#view;
    this.cancel();
    const same = Math.abs(camera.x - view.x) < 0.01 && Math.abs(camera.y - view.y) < 0.01 &&
      Math.abs(camera.zoom - view.zoom) < 1e-6;
    return same ? id : null;
  }
}
