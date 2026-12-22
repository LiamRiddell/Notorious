/**
 * @module
 * Which pointed blocks' content the page holds, by level of detail (#1670, ADR-0434 §7). Each
 * frame the scene tells it the view, the zoom and the pointed blocks with what the person is doing
 * to them. A block is wanted when it is drawn at the close level (the zoom `CLOSE_ZOOM` or more,
 * with the levels' hysteresis), selected, edited or pinned by an editor; the edited and pinned
 * ones go ahead of every other and load wherever the view goes. A block that is no longer wanted
 * before its load starts is forgotten, so zoomed out past the close level nothing loads. Loads go
 * through the one scheduler (`ContentLoads`, four at a time, nearest the middle first).
 *
 * Content that has arrived is kept while its block is within two screens of the view, and let go
 * `RELEASE_AFTER_MS` after it has stayed beyond them, so the page holds what is near and never the
 * whole board. A block let go goes back to its skeleton and loads again when it is wanted.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Skeleton
 *   Skeleton --> Loading: wanted (close, selected, edited, pinned)
 *   Loading --> Skeleton: no longer wanted, or scrolled away
 *   Loading --> Loaded: arrived
 *   Loading --> Failed: failed or timed out
 *   Loaded --> Skeleton: beyond two screens for 60 s
 *   Failed --> Loading: wanted again after a frame
 * ```
 */
import type { NotoriousError } from "@notorious/validation/errors";
import type { Rect } from "./camera.ts";
import {
  type ContentLoadRequest,
  ContentLoads,
  type LoadPlace,
  type LoadTimers,
} from "./contentLoads.ts";
import { CLOSE_ZOOM, STEP_DOWN } from "./levelOfDetail.ts";

/**
 * How long content stays after its block has gone beyond `RELEASE_SCREENS`, in milliseconds.
 */
export const RELEASE_AFTER_MS = 60_000;

/**
 * How far past the view content is kept, in screens on each side.
 */
export const RELEASE_SCREENS = 2;

/**
 * One pointed block as the scene sees it this frame: its stored box and what the person is doing.
 */
export interface PointedBlock extends LoadPlace {
  readonly selected: boolean;
  readonly editing: boolean;
  readonly pinned: boolean;
}

/**
 * Where a pointed block's content is: not asked for (its skeleton), loading, arrived, or failed.
 */
export type ContentState<T> =
  | { readonly kind: "skeleton" }
  | { readonly kind: "loading" }
  | { readonly kind: "loaded"; readonly value: T }
  | { readonly kind: "failed"; readonly error: NotoriousError };

/**
 * How the holder is made: the load, optionally what lets go of content it drops (a live
 * subscription to close), and the timers and a clock in milliseconds.
 */
export interface PointedContentOptions<T> {
  readonly load: (request: ContentLoadRequest) => Promise<T>;
  readonly release?: (value: T) => void;
  readonly timers?: LoadTimers;
  readonly now?: () => number;
}

/**
 * The state of a block nothing is known of.
 */
const SKELETON: ContentState<never> = Object.freeze({ kind: "skeleton" });

/**
 * The state of a block whose load is under way.
 */
const LOADING: ContentState<never> = Object.freeze({ kind: "loading" });

/**
 * Whether a box meets the view grown by `screens` on each side; a box that is not finite never
 * does.
 */
function within(place: LoadPlace, view: Rect, screens: number): boolean {
  const sides = [place.x, place.y, place.w, place.h, view.x, view.y, view.w, view.h];
  if (!sides.every(Number.isFinite)) return false;
  return place.x <= view.x + view.w * (1 + screens) &&
    place.x + place.w >= view.x - view.w * screens &&
    place.y <= view.y + view.h * (1 + screens) && place.y + place.h >= view.y - view.h * screens;
}

/**
 * Holds pointed blocks' content by level of detail, loading through one scheduler.
 */
export class PointedContent<T> {
  readonly #loads: ContentLoads<T>;
  readonly #now: () => number;
  readonly #release: (value: T) => void;
  readonly #states = new Map<string, ContentState<T>>();
  readonly #beyondSince = new Map<string, number>();
  readonly #listeners = new Map<string, Set<() => void>>();
  #close = false;

  /**
   * A holder over `options.load`.
   */
  constructor(options: PointedContentOptions<T>) {
    this.#now = options.now ?? (() => performance.now());
    this.#release = options.release ?? (() => {});
    this.#loads = new ContentLoads<T>({
      load: options.load,
      ...(options.timers === undefined ? {} : { timers: options.timers }),
      events: {
        loaded: (id, value) => this.#set(id, { kind: "loaded", value }),
        failed: (id, error) => this.#set(id, { kind: "failed", error }),
      },
    });
  }

  /**
   * One frame: the view, the zoom and every pointed block. Wants and forgets loads, ranks the
   * queue once, and lets go of content that has stayed beyond two screens long enough.
   */
  frame(view: Rect, zoom: number, frame: number, blocks: Iterable<PointedBlock>): void {
    // The close level with the levels' hysteresis, as the card layer draws it.
    this.#close = Number.isFinite(zoom) &&
      zoom >= (this.#close ? CLOSE_ZOOM * STEP_DOWN : CLOSE_ZOOM);
    const seen = new Set<string>();
    for (const block of blocks) {
      seen.add(block.id);
      this.#want(block);
      this.#retain(block, view);
    }
    for (const id of [...this.#states.keys()]) {
      if (!seen.has(id)) this.#drop(id);
    }
    this.#loads.view(view, frame);
  }

  /**
   * Block `id`'s content state.
   */
  state(id: string): ContentState<T> {
    return this.#states.get(id) ?? SKELETON;
  }

  /**
   * Calls `listener` whenever block `id`'s state changes; returns what stops it.
   */
  subscribe(id: string, listener: () => void): () => void {
    let set = this.#listeners.get(id);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(id, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.#listeners.delete(id);
    };
  }

  /**
   * How many loads are in flight.
   */
  inFlight(): number {
    return this.#loads.inFlight();
  }

  /**
   * How many blocks' content is wanted and not yet loaded, loads in flight included: what a board
   * with its content still arriving shows as skeletons.
   */
  queued(): number {
    return this.#loads.queued();
  }

  /**
   * How many blocks' content is held.
   */
  held(): number {
    let count = 0;
    for (const state of this.#states.values()) if (state.kind === "loaded") count += 1;
    return count;
  }

  /**
   * Cancels every load and lets go of every content.
   */
  dispose(): void {
    this.#loads.dispose();
    for (const id of [...this.#states.keys()]) this.#drop(id);
  }

  /**
   * Wants or forgets one block's load for this frame.
   */
  #want(block: PointedBlock): void {
    const state = this.state(block.id);
    if (state.kind === "loaded") return;
    const urgent = block.editing || block.pinned;
    const wanted = urgent || block.selected || this.#close;
    if (!wanted) {
      if (state.kind === "loading") {
        this.#loads.forget(block.id);
        this.#set(block.id, SKELETON);
      }
      return;
    }
    // A failed block waits for its next frame, so one that fails at once never spins.
    if (state.kind === "failed") {
      this.#set(block.id, SKELETON);
      return;
    }
    if (this.#loads.want(block, urgent) && state.kind === "skeleton") this.#set(block.id, LOADING);
  }

  /**
   * Keeps or lets go of one block's arrived content by how long it has been beyond two screens.
   */
  #retain(block: PointedBlock, view: Rect): void {
    if (this.state(block.id).kind !== "loaded") return;
    if (block.editing || block.pinned || within(block, view, RELEASE_SCREENS)) {
      this.#beyondSince.delete(block.id);
      return;
    }
    const since = this.#beyondSince.get(block.id);
    const now = this.#now();
    if (since === undefined) this.#beyondSince.set(block.id, now);
    else if (now - since >= RELEASE_AFTER_MS) this.#drop(block.id);
  }

  /**
   * Lets go of block `id`: its load canceled and its content dropped, back to its skeleton.
   */
  #drop(id: string): void {
    this.#loads.forget(id);
    this.#beyondSince.delete(id);
    if (this.#states.has(id)) this.#set(id, SKELETON);
  }

  /**
   * Hands dropped content to the release; one that throws goes to the page's watchdog, and the
   * frame goes on.
   */
  #letGo(value: T): void {
    try {
      this.#release(value);
    } catch (error) {
      reportError(error);
    }
  }

  /**
   * Sets block `id`'s state and tells its listeners.
   */
  #set(id: string, state: ContentState<T>): void {
    // Content replaced or dropped is let go once, whatever replaces it.
    const before = this.#states.get(id);
    if (before?.kind === "loaded" && before !== state) this.#letGo(before.value);
    if (state === SKELETON) this.#states.delete(id);
    else this.#states.set(id, state);
    for (const listener of [...(this.#listeners.get(id) ?? [])]) listener();
  }
}
