/**
 * @module
 * The order pointed blocks' content is loaded in, and how much at once (#1721, ADR-0434). A block
 * whose content the page wants (drawn at the close level of detail, selected, edited or pinned by
 * an editor, #1670) is put here with its stored box. The scheduler starts its load when a slot is
 * free, at most `MOST_LOADS_IN_FLIGHT` at once: pinned blocks first, then the blocks on screen
 * nearest the view's middle (ADR-0253's order), then those within one screen of it. A block past
 * that margin is never started, and a load in flight whose block leaves the margin before it
 * arrives is canceled, so a block scrolled away is never filled. A pan or zoom reranks the queue
 * at most once a frame, in one pass over it; each free slot then takes the best of the ranks in one
 * more pass, so a queue of 10,000 costs well under a millisecond a frame.
 *
 * A load that does not answer within `LOAD_DEADLINE_MS` is canceled and reported as timed out, so
 * a document actor that never answers, or a hostile document that is slow to decode, holds a slot
 * for a bounded time and never all four. A load that fails is reported and leaves the queue; the
 * page asks again when it wants the block again. The loads themselves are the caller's: on the
 * page each is a message to the core, which runs it in the person's lane.
 *
 * ```mermaid
 * flowchart LR
 *   WANT["want(block)"] --> QUEUE["Queue"]
 *   VIEW["view(rect, frame): rank once a frame"] --> QUEUE
 *   QUEUE -->|"a slot is free, best rank, inside the margin"| FLIGHT["In flight, at most four"]
 *   FLIGHT -->|"answered"| LOADED["loaded(id, value)"]
 *   FLIGHT -->|"left the margin"| CANCELED["canceled, back in the queue"]
 *   FLIGHT -->|"no answer by the deadline, or failed"| FAILED["failed(id, error)"]
 * ```
 */
import {
  CanceledError,
  type NotoriousError,
  TimeoutError,
  toNotoriousError,
} from "@notorious/validation/errors";
import type { Rect } from "./camera.ts";

/**
 * The most loads in flight at once.
 */
export const MOST_LOADS_IN_FLIGHT = 4;

/**
 * How long a load may take before it is canceled as timed out, in milliseconds.
 */
export const LOAD_DEADLINE_MS = 10_000;

/**
 * How far past the view a block may be and still load, in screens on each side.
 */
export const LOAD_MARGIN_SCREENS = 1;

/**
 * The most blocks the queue holds; a block wanted past it is refused until one leaves.
 */
export const MOST_QUEUED_LOADS = 100_000;

/**
 * A block's stored box, in board units.
 */
export interface LoadPlace {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * One load the scheduler starts: the block, and the signal that says it was canceled.
 */
export interface ContentLoadRequest {
  readonly id: string;
  readonly signal: AbortSignal;
}

/**
 * What the scheduler tells its owner.
 */
export interface ContentLoadEvents<T> {
  /**
   * Block `id`'s content arrived while the block was still wanted and inside the margin.
   */
  loaded(id: string, value: T): void;
  /**
   * Block `id`'s load failed or timed out; it has left the queue.
   */
  failed(id: string, error: NotoriousError): void;
}

/**
 * What the scheduler waits with: a timer that answers how to call it off. A page uses
 * `setTimeout`; a test steps its own.
 */
export interface LoadTimers {
  after(task: () => void, milliseconds: number): () => void;
}

/**
 * The timers of a page.
 */
export const PAGE_LOAD_TIMERS: LoadTimers = {
  after: (task, milliseconds) => {
    const handle = setTimeout(task, milliseconds);
    return () => clearTimeout(handle);
  },
};

/**
 * How the scheduler is made: the load it runs, what it tells, and optionally its timers, cap and
 * deadline.
 */
export interface ContentLoadOptions<T> {
  readonly load: (request: ContentLoadRequest) => Promise<T>;
  readonly events: ContentLoadEvents<T>;
  readonly timers?: LoadTimers;
  readonly most?: number;
  readonly deadlineMs?: number;
}

/**
 * One wanted block: its box, whether an editor pins it, and its rank at the last ranking.
 */
interface Wanted {
  place: LoadPlace;
  pinned: boolean;
  rank: number;
}

/**
 * One load in flight: what cancels it and stops its deadline.
 */
interface Flight {
  readonly controller: AbortController;
  readonly stopDeadline: () => void;
}

/**
 * The rank of a block outside the margin: never started.
 */
const OUTSIDE = Infinity;

/**
 * The rank a pinned block takes, ahead of every other.
 */
const PINNED = -1;

/**
 * True when every side of a box is a finite number and its size is not negative.
 */
function finiteBox(box: Rect): boolean {
  return [box.x, box.y, box.w, box.h].every(Number.isFinite) && box.w >= 0 && box.h >= 0;
}

/**
 * Whether two boxes meet.
 */
function meets(place: LoadPlace, box: Rect): boolean {
  return place.x <= box.x + box.w && place.x + place.w >= box.x &&
    place.y <= box.y + box.h && place.y + place.h >= box.y;
}

/**
 * A block's rank for a view: on screen before the margin, and within each nearest the middle; a
 * block past the margin, or with a box that is not finite, is `OUTSIDE`.
 */
export function loadRank(place: LoadPlace, view: Rect): number {
  if (!finiteBox(place) || !finiteBox(view)) return OUTSIDE;
  const margin = {
    x: view.x - view.w * LOAD_MARGIN_SCREENS,
    y: view.y - view.h * LOAD_MARGIN_SCREENS,
    w: view.w * (1 + 2 * LOAD_MARGIN_SCREENS),
    h: view.h * (1 + 2 * LOAD_MARGIN_SCREENS),
  };
  if (!meets(place, margin)) return OUTSIDE;
  const dx = place.x + place.w / 2 - (view.x + view.w / 2);
  const dy = place.y + place.h / 2 - (view.y + view.h / 2);
  // Distance squared, scaled into [0, 1) so the screen comes first and the margin after.
  const distance = dx * dx + dy * dy;
  const scaled = distance / (distance + 1);
  return meets(place, view) ? scaled : 1 + scaled;
}

/**
 * Loads pointed blocks' content in order, at most `most` at once, canceling what scrolls away.
 */
export class ContentLoads<T> {
  readonly #load: (request: ContentLoadRequest) => Promise<T>;
  readonly #events: ContentLoadEvents<T>;
  readonly #timers: LoadTimers;
  readonly #most: number;
  readonly #deadlineMs: number;
  readonly #wanted = new Map<string, Wanted>();
  readonly #flights = new Map<string, Flight>();
  #view: Rect | null = null;
  #rankedFrame = Number.NaN;
  #disposed = false;

  /**
   * A scheduler over `options.load`.
   */
  constructor(options: ContentLoadOptions<T>) {
    this.#load = options.load;
    this.#events = options.events;
    this.#timers = options.timers ?? PAGE_LOAD_TIMERS;
    const most = options.most ?? MOST_LOADS_IN_FLIGHT;
    this.#most = Number.isInteger(most) && most > 0 ? Math.min(most, MOST_LOADS_IN_FLIGHT) : 1;
    const deadline = options.deadlineMs ?? LOAD_DEADLINE_MS;
    this.#deadlineMs = Number.isFinite(deadline) && deadline > 0 ? deadline : LOAD_DEADLINE_MS;
  }

  /**
   * Wants block `place.id`'s content, or updates its box; `pinned` puts it ahead of every other
   * and keeps it loading wherever the view goes. False when the queue is full.
   */
  want(place: LoadPlace, pinned = false): boolean {
    if (this.#disposed) return false;
    const known = this.#wanted.get(place.id);
    if (known !== undefined) {
      known.place = place;
      known.pinned = pinned;
      known.rank = this.#rankOf(known);
    } else {
      if (this.#wanted.size >= MOST_QUEUED_LOADS) return false;
      const wanted: Wanted = { place, pinned, rank: OUTSIDE };
      wanted.rank = this.#rankOf(wanted);
      this.#wanted.set(place.id, wanted);
    }
    this.#pump();
    return true;
  }

  /**
   * No longer wants block `id`'s content: its load is canceled if it is in flight.
   */
  forget(id: string): void {
    this.#cancel(id);
    this.#wanted.delete(id);
    this.#pump();
  }

  /**
   * The view moved to `view` in frame `frame`: the queue is reranked once for the frame, loads
   * whose blocks left the margin are canceled and free slots are filled.
   */
  view(view: Rect, frame: number): void {
    if (this.#disposed) return;
    this.#view = view;
    if (frame === this.#rankedFrame) return;
    this.#rankedFrame = frame;
    for (const [id, wanted] of this.#wanted) {
      wanted.rank = this.#rankOf(wanted);
      if (wanted.rank === OUTSIDE) this.#cancel(id);
    }
    this.#pump();
  }

  /**
   * How many loads are in flight.
   */
  inFlight(): number {
    return this.#flights.size;
  }

  /**
   * How many blocks are wanted and not yet loaded, in flight included.
   */
  queued(): number {
    return this.#wanted.size;
  }

  /**
   * Whether block `id`'s load is in flight.
   */
  loading(id: string): boolean {
    return this.#flights.has(id);
  }

  /**
   * Cancels every load and wants nothing more.
   */
  dispose(): void {
    this.#disposed = true;
    for (const id of [...this.#flights.keys()]) this.#cancel(id);
    this.#wanted.clear();
  }

  /**
   * A wanted block's rank for the view now; pinned ahead of all.
   */
  #rankOf(wanted: Wanted): number {
    if (wanted.pinned) return PINNED;
    return this.#view === null ? OUTSIDE : loadRank(wanted.place, this.#view);
  }

  /**
   * Starts the best ranked blocks while slots are free.
   */
  #pump(): void {
    while (!this.#disposed && this.#flights.size < this.#most) {
      const next = this.#best();
      if (next === null) return;
      this.#start(next);
    }
  }

  /**
   * The best ranked block not in flight and inside the margin, in one pass, or null.
   */
  #best(): string | null {
    let best: string | null = null;
    let bestRank = OUTSIDE;
    for (const [id, wanted] of this.#wanted) {
      if (wanted.rank < bestRank && !this.#flights.has(id)) {
        best = id;
        bestRank = wanted.rank;
      }
    }
    return best;
  }

  /**
   * Starts block `id`'s load with its deadline.
   */
  #start(id: string): void {
    const controller = new AbortController();
    const stopDeadline = this.#timers.after(() => this.#timedOut(id, controller), this.#deadlineMs);
    const flight: Flight = { controller, stopDeadline };
    this.#flights.set(id, flight);
    const request = { id, signal: controller.signal };
    // A load that throws as it starts fails as one that rejects does.
    const started = new Promise<T>((resolve) => resolve(this.#load(request)));
    started.then(
      (value) => this.#settled(id, flight, { ok: true, value }),
      (error: unknown) => this.#settled(id, flight, { ok: false, error }),
    );
  }

  /**
   * A load answered: its value goes to the owner only while it is still the block's flight.
   */
  #settled(
    id: string,
    flight: Flight,
    outcome: { readonly ok: true; readonly value: T } | {
      readonly ok: false;
      readonly error: unknown;
    },
  ): void {
    if (this.#flights.get(id) !== flight || flight.controller.signal.aborted) return;
    flight.stopDeadline();
    this.#flights.delete(id);
    this.#wanted.delete(id);
    if (outcome.ok) this.#events.loaded(id, outcome.value);
    else this.#events.failed(id, toNotoriousError(outcome.error, "page"));
    this.#pump();
  }

  /**
   * A load passed its deadline: canceled, reported as timed out, and its slot freed.
   */
  #timedOut(id: string, controller: AbortController): void {
    if (this.#flights.get(id)?.controller !== controller) return;
    this.#cancel(id);
    this.#wanted.delete(id);
    this.#events.failed(
      id,
      new TimeoutError({
        message: "a block's content did not load in time",
        part: "page",
        context: { deadlineMs: this.#deadlineMs },
      }),
    );
    this.#pump();
  }

  /**
   * Cancels block `id`'s load in flight, if any; the block stays wanted.
   */
  #cancel(id: string): void {
    const flight = this.#flights.get(id);
    if (flight === undefined) return;
    this.#flights.delete(id);
    flight.stopDeadline();
    flight.controller.abort(
      new CanceledError({ message: "a block's content load was canceled", part: "page" }),
    );
  }
}
