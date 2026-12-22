/**
 * @module
 * The page's side of the content window query (ADR-0437, ADR-0414 §9, #1754). `createContentHost`
 * is a block view's `ContentHost` over the core's transport: one subscription at a time, a new
 * one closing the one before, so what was in flight is canceled; windows and patches folded into
 * one state. `ContentWindowScroller` is the virtualized view's contract: it keeps only the windows
 * the visible rows and their overscan fall in, plus one prefetched ahead in the scroll direction,
 * and closes every other, so a change of direction or a jump cancels what is in flight and the
 * page never holds more than the windows in view.
 *
 * ```mermaid
 * flowchart LR
 *   SCROLL["show(first, visible)"] --> NEEDED["windows the rows and overscan fall in"]
 *   SCROLL --> AHEAD["one window ahead in the scroll direction"]
 *   NEEDED --> KEEP["kept windows"]
 *   AHEAD --> KEEP
 *   KEEP -->|"every other"| CLOSE["closed: canceled if in flight"]
 * ```
 */
import {
  CONTENT_WINDOW_CAPS,
  type ContentHost,
  type ContentHostState,
  type ContentWindow,
  type ContentWindowMessage,
  type ContentWindowRequest,
  type ContentWindowRow,
} from "./contentQuery.ts";

/**
 * How the page opens one window subscription with the core: it answers the function that closes
 * it, and hears every message for it.
 */
export type ContentWindowOpen = (
  request: ContentWindowRequest,
  listener: (message: ContentWindowMessage) => void,
) => () => void;

/**
 * A `ContentHost` the page can also close for good, as when its block leaves the screen.
 */
export interface ClosableContentHost extends ContentHost {
  close(): void;
}

/**
 * The state after `message`, from `state`: a patch of another sequence is stale and dropped.
 */
export function foldWindowMessage(
  state: ContentHostState,
  message: ContentWindowMessage,
): ContentHostState {
  switch (message.kind) {
    case "window":
      return { status: "ready", window: message.window };
    case "refused":
      return message.reason === "too_deep"
        ? { status: "tooDeep" }
        : { status: "refused", reason: message.reason };
    case "closed":
      return { status: "closed" };
    case "patch": {
      if (state.status !== "ready" || state.window.sequence !== message.sequence) return state;
      const rows = [...state.window.rows];
      for (const { index, row } of message.rows) {
        if (index >= 0 && index < rows.length) rows[index] = row;
      }
      return { status: "ready", window: { ...state.window, total: message.total, rows } };
    }
  }
}

/**
 * A block view's `ContentHost` over `open`.
 */
export function createContentHost(open: ContentWindowOpen): ClosableContentHost {
  let state: ContentHostState = { status: "waiting" };
  let closeCurrent: (() => void) | null = null;
  let generation = 0;
  return {
    get state() {
      return state;
    },
    subscribe(request, listener) {
      // A new subscription replaces the one before it: its window is canceled where it is.
      closeCurrent?.();
      generation += 1;
      const mine = generation;
      state = { status: "waiting" };
      closeCurrent = open(request, (message) => {
        if (mine !== generation) return;
        state = foldWindowMessage(state, message);
        listener(state);
      });
      return () => {
        if (mine !== generation) return;
        generation += 1;
        closeCurrent?.();
        closeCurrent = null;
      };
    },
    close() {
      generation += 1;
      closeCurrent?.();
      closeCurrent = null;
      state = { status: "closed" };
    },
  };
}

/**
 * How a scroller cuts the rows into windows: rows per window, and rows drawn past each edge of
 * the visible ones.
 */
export interface ContentScrollerOptions {
  readonly windowSize?: number;
  readonly overscan?: number;
}

/**
 * The rows a window holds by default: a screen of rows and more, within the request's cap.
 */
export const CONTENT_WINDOW_ROWS = 100;

/**
 * The rows drawn past each edge of the visible ones by default.
 */
export const CONTENT_OVERSCAN_ROWS = 8;

/**
 * One window the scroller holds open.
 */
interface OpenWindow {
  readonly host: ClosableContentHost;
}

/**
 * The view a scroller pages through: its fields, sorts and filters.
 */
export type ContentScrollerView = Omit<ContentWindowRequest, "start" | "count">;

/**
 * Keeps the windows a virtualized view needs, and only those.
 */
export class ContentWindowScroller {
  readonly #open: ContentWindowOpen;
  readonly #view: ContentScrollerView;
  readonly #size: number;
  readonly #overscan: number;
  readonly #windows = new Map<number, OpenWindow>();
  readonly #listeners = new Set<() => void>();
  #lastFirst: number | null = null;
  #total: number | null = null;

  constructor(
    open: ContentWindowOpen,
    view: ContentScrollerView,
    options: ContentScrollerOptions = {},
  ) {
    this.#open = open;
    this.#view = view;
    const size = options.windowSize ?? CONTENT_WINDOW_ROWS;
    const overscan = options.overscan ?? CONTENT_OVERSCAN_ROWS;
    this.#size = Number.isFinite(size)
      ? Math.max(1, Math.min(CONTENT_WINDOW_CAPS.count, Math.floor(size)))
      : CONTENT_WINDOW_ROWS;
    this.#overscan = Number.isFinite(overscan)
      ? Math.max(0, Math.min(CONTENT_WINDOW_CAPS.count, Math.floor(overscan)))
      : 0;
  }

  /**
   * The rows the view's filter keeps, once a window has said.
   */
  get total(): number | null {
    return this.#total;
  }

  /**
   * The first held window that has arrived, which says the view's fields and columns, or null.
   */
  get shape(): ContentWindow | null {
    const index = [...this.#windows.keys()].sort((left, right) => left - right).find((each) => {
      return this.#windows.get(each)?.host.state.status === "ready";
    });
    const state = index === undefined ? undefined : this.#windows.get(index)?.host.state;
    return state?.status === "ready" ? state.window : null;
  }

  /**
   * Why a held window cannot be read (refused, too deep or closed), or null while none is: the
   * first such state, so a view can say so in place of rows.
   */
  get failure(): ContentHostState | null {
    for (const { host } of this.#windows.values()) {
      const { status } = host.state;
      if (status === "refused" || status === "tooDeep" || status === "closed") return host.state;
    }
    return null;
  }

  /**
   * The windows held open, by their first row, lowest first.
   */
  get windows(): readonly number[] {
    return [...this.#windows.keys()].sort((left, right) => left - right).map((index) =>
      index * this.#size
    );
  }

  /**
   * How many held windows have not arrived.
   */
  get inFlight(): number {
    return [...this.#windows.values()].filter((each) => each.host.state.status === "waiting")
      .length;
  }

  /**
   * Hears every change to what the scroller holds.
   */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Shows `visible` rows from row `first`: opens the windows they and their overscan fall in and
   * one ahead in the scroll direction, and closes every other. With `prefetch` false no window
   * is opened ahead, as a first paint asks for the one window it draws.
   */
  show(first: number, visible: number, prefetch = true): void {
    // A hostile or torn measure (NaN, infinity, negative) shows from the top, nothing visible.
    const start = Number.isFinite(first) ? Math.max(0, Math.floor(first)) : 0;
    const count = Number.isFinite(visible) ? Math.max(0, Math.floor(visible)) : 0;
    const from = Math.max(0, start - this.#overscan);
    const to = start + count + this.#overscan;
    const last = this.#lastWindow();
    const low = Math.floor(from / this.#size);
    const high = Math.min(last, Math.floor(Math.max(from, to - 1) / this.#size));
    const keep = new Set<number>();
    for (let index = low; index <= high; index++) keep.add(index);
    const direction = this.#lastFirst === null ? 1 : Math.sign(start - this.#lastFirst);
    const ahead = direction > 0 ? high + 1 : direction < 0 ? low - 1 : null;
    if (prefetch && ahead !== null && ahead >= 0 && ahead <= last) keep.add(ahead);
    this.#lastFirst = start;
    for (const [index, window] of this.#windows) {
      if (keep.has(index)) continue;
      window.host.close();
      this.#windows.delete(index);
    }
    for (const index of keep) if (!this.#windows.has(index)) this.#openWindow(index);
  }

  /**
   * The last window a row can be in, once the total is known.
   */
  #lastWindow(): number {
    return this.#total === null
      ? Number.MAX_SAFE_INTEGER
      : Math.max(0, Math.ceil(this.#total / this.#size) - 1);
  }

  /**
   * The row at `index` of the view's order, when its window has arrived.
   */
  row(index: number): ContentWindowRow | undefined {
    const window = this.#windows.get(Math.floor(index / this.#size));
    const state = window?.host.state;
    if (state?.status !== "ready") return undefined;
    return state.window.rows[index - state.window.start];
  }

  /**
   * Closes every window.
   */
  dispose(): void {
    for (const window of this.#windows.values()) window.host.close();
    this.#windows.clear();
    this.#listeners.clear();
  }

  /**
   * Opens the window at `index`.
   */
  #openWindow(index: number): void {
    const host = createContentHost(this.#open);
    this.#windows.set(index, { host });
    host.subscribe({ ...this.#view, start: index * this.#size, count: this.#size }, (state) => {
      if (state.status === "ready") this.#total = state.window.total;
      for (const listener of this.#listeners) listener();
    });
  }
}
