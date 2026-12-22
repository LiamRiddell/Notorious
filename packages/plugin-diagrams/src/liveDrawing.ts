/**
 * @module
 * The drawing that follows a Mermaid diagram's source as it is typed (#1412), kept off the
 * keystroke path. A keystroke only notes that the source changed and sets a timer; the source is
 * read and drawn once typing rests for a moment, one drawing at a time, and only the source as it
 * is then, never each text typed on the way. Mermaid lays a diagram out on the page's own thread
 * and cannot be interrupted, so a key pressed during a layout waits for it; the pause is chosen so
 * that does not happen while the person is still typing. It grows with the time the last drawing
 * took, so a diagram that takes long to lay out is drawn less often, and with the person's own
 * rhythm: twice the usual gap between their recent keys, so someone who types slowly, thinking
 * between keys, is drawn for once they stop rather than between two keys. The last good drawing
 * stays while a source cannot be drawn, with the problem beside it.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Resting
 *   Resting --> Waiting: a keystroke
 *   Waiting --> Waiting: another keystroke, the timer set again
 *   Waiting --> Drawing: typing rests for the pause
 *   Drawing --> Resting: drawn, nothing typed meanwhile
 *   Drawing --> Waiting: drawn, typed meanwhile
 * ```
 */
import type { DiagramProblem, SourceDrawing } from "@notorious/app/plugin";

/**
 * How long typing rests before the source is drawn, in milliseconds, at least.
 */
export const REST_MS = 250;

/**
 * The longest typing rests before the source is drawn, in milliseconds, however long the last
 * drawing took.
 */
export const LONGEST_REST_MS = 2_000;

/**
 * How many times the last drawing's time the pause is, so drawing takes at most about a third of
 * the time while someone types into a diagram that is slow to lay out.
 */
export const REST_PER_DRAWING = 2;

/**
 * How many times the usual gap between the person's recent keys the pause is.
 */
export const REST_PER_GAP = 2;

/**
 * How many of the latest gaps between keys make the person's rhythm.
 */
export const RHYTHM_GAPS = 5;

/**
 * A drawing as the editor shows it: its address and natural size.
 */
export interface ShownDrawing {
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

/**
 * What the editor shows beside the source: the last good drawing (null until one is made), the
 * problem with the source last drawn (null when it drew), and whether the source has changed
 * since it was last drawn.
 */
export interface LiveDrawingState {
  readonly drawing: ShownDrawing | null;
  readonly problem: DiagramProblem | null;
  readonly waiting: boolean;
}

/**
 * What a live drawing needs: how to draw a source, how to wait and read the time.
 */
export interface LiveDrawingOptions {
  readonly draw: (source: string) => Promise<SourceDrawing>;
  /**
   * Runs `run` after `delay` milliseconds; answers the function that cancels it.
   */
  readonly wait?: (delay: number, run: () => void) => () => void;
  readonly now?: () => number;
}

/**
 * The page's timer.
 */
function pageWait(delay: number, run: () => void): () => void {
  const timer = setTimeout(run, delay);
  return () => clearTimeout(timer);
}

/**
 * The middle of `values`, or 0 for none.
 */
function middleOf(values: readonly number[]): number {
  const sorted = [...values].sort((first, second) => first - second);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

/**
 * The pause before a drawing after one that took `took` milliseconds, for a person whose latest
 * gaps between keys were `gaps` milliseconds: at least REST_MS, twice the drawing's time, twice
 * their usual gap, and at most LONGEST_REST_MS.
 */
export function restAfter(took: number, gaps: readonly number[] = []): number {
  const scaled = Number.isFinite(took) && took > 0 ? took * REST_PER_DRAWING : 0;
  const usable = gaps.filter((gap) => Number.isFinite(gap) && gap > 0);
  const rhythm = middleOf(usable) * REST_PER_GAP;
  return Math.min(LONGEST_REST_MS, Math.max(REST_MS, Math.round(scaled), Math.round(rhythm)));
}

/**
 * The state before anything is drawn.
 */
const NOTHING_YET: LiveDrawingState = Object.freeze({
  drawing: null,
  problem: null,
  waiting: true,
});

/**
 * One editor's drawing of its source, from the first source to the editor closing.
 */
export class LiveDrawing {
  readonly #draw: LiveDrawingOptions["draw"];
  readonly #wait: NonNullable<LiveDrawingOptions["wait"]>;
  readonly #now: () => number;
  readonly #listeners = new Set<() => void>();
  #state: LiveDrawingState = NOTHING_YET;
  #read: (() => string) | null = null;
  #cancel: (() => void) | null = null;
  #drawing = false;
  #took = 0;
  /**
   * The latest gaps between keys, at most RHYTHM_GAPS, each at most LONGEST_REST_MS: a longer one
   * is a pause, not the person's rhythm.
   */
  readonly #gaps: number[] = [];
  #lastKey: number | null = null;
  #closed = false;

  constructor(options: LiveDrawingOptions) {
    this.#draw = options.draw;
    this.#wait = options.wait ?? pageWait;
    this.#now = options.now ?? (() => performance.now());
  }

  /**
   * What the editor shows now, the same object while nothing changes.
   */
  state(): LiveDrawingState {
    return this.#state;
  }

  /**
   * Calls `listener` whenever the state changes; answers the function that stops it.
   */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * The source changed: `read` answers it as it is when it is drawn. Only a timer is set here,
   * so a keystroke costs nothing more; `now` draws without the pause (the source the edit
   * opened with).
   */
  typed(read: () => string, now = false): void {
    if (this.#closed) return;
    this.#read = read;
    this.#noteKey();
    if (!this.#state.waiting) this.#set({ ...this.#state, waiting: true });
    if (this.#drawing) return;
    this.#cancel?.();
    this.#cancel = this.#wait(now ? 0 : this.#rest(), () => void this.#drawNow());
  }

  /**
   * The editor closed: nothing more is drawn and no one is told.
   */
  close(): void {
    this.#closed = true;
    this.#cancel?.();
    this.#cancel = null;
    this.#read = null;
    this.#listeners.clear();
  }

  /**
   * Draws the source as it is now, then the source typed meanwhile, after its pause.
   */
  async #drawNow(): Promise<void> {
    this.#cancel = null;
    // The source is read only now, once, however many keys noted it changed.
    const read = this.#read;
    if (read === null || this.#closed) return;
    this.#read = null;
    this.#drawing = true;
    // The drawing's time sets the pause before the next one.
    const started = this.#now();
    let made: SourceDrawing;
    try {
      made = await this.#draw(read());
    } finally {
      this.#took = this.#now() - started;
      this.#drawing = false;
    }
    if (this.#closed) return;
    // A drawing keeps the last good one on a problem; typing meanwhile is drawn after its pause.
    const typedSince = this.#read !== null;
    this.#set(
      made.ok
        ? {
          drawing: { url: made.url, width: made.width, height: made.height },
          problem: null,
          waiting: typedSince,
        }
        : { drawing: this.#state.drawing, problem: made.problem, waiting: typedSince },
    );
    if (typedSince) {
      this.#cancel = this.#wait(this.#rest(), () => void this.#drawNow());
    }
  }

  /**
   * Notes the time of a change, keeping the gap since the one before when it is the person's
   * rhythm rather than a pause.
   */
  #noteKey(): void {
    const now = this.#now();
    const gap = this.#lastKey === null ? Number.NaN : now - this.#lastKey;
    this.#lastKey = now;
    if (!(gap > 0 && gap <= LONGEST_REST_MS)) return;
    this.#gaps.push(gap);
    if (this.#gaps.length > RHYTHM_GAPS) this.#gaps.shift();
  }

  /**
   * The pause before the next drawing now.
   */
  #rest(): number {
    return restAfter(this.#took, this.#gaps);
  }

  /**
   * Sets the state and tells every listener.
   */
  #set(state: LiveDrawingState): void {
    this.#state = Object.freeze(state);
    for (const listener of [...this.#listeners]) listener();
  }
}
