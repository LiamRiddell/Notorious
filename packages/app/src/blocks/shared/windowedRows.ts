/**
 * @module
 * A pointed table's rows, loaded and scrolled through its content windows (#1670, ADR-0434 §11,
 * ADR-0437). `windowedRowsLoad` makes `PointedContent`'s load from the transport the core hands a
 * block view (`ContentWindowOpen`): each load opens a `ContentWindowScroller` for the block, asks
 * for its first window of rows, and resolves with the live rows once that window arrives, so later
 * patches reach the block while it is held. The rows are a span of the view's order (`first`, and
 * as many as the card shows): scrolling moves the span, which opens the windows it falls in and
 * one ahead and closes every other, so the page holds only the windows in view. A load whose block
 * scrolls away (its signal) closes the scroller, as does content the holder lets go
 * (`releaseWindowedRows`). A refusal, a window closed before the first arrived or content embedded
 * too deep fails the load with a typed error, which the block shows as its Unreadable placeholder.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Holder as PointedContent
 *   participant Load as windowedRowsLoad
 *   participant Scroller as ContentWindowScroller
 *   Holder->>Load: load(id, signal)
 *   Load->>Scroller: show(0, a screen)
 *   Scroller-->>Load: the first window
 *   Load-->>Holder: the live rows
 *   Holder->>Load: rows.scrollTo(first)
 *   Load->>Scroller: show(first, visible)
 *   Holder->>Load: let go, or signal aborted
 *   Load->>Scroller: dispose
 * ```
 */
import type { ContentLoadRequest } from "@notorious/canvas";
import {
  CONTENT_WINDOW_CAPS,
  type ContentHostState,
  type ContentQueryRefusal,
  type ContentWindow,
  type ContentWindowOpen,
  type ContentWindowRequest,
  ContentWindowScroller,
} from "@notorious/plugins";
import {
  CanceledError,
  type ErrorCodeOf,
  InvalidOperationError,
} from "@notorious/validation/errors";

/**
 * How many rows a pointed table's first window holds: a screen of rows, which the 0.22.0 goal
 * draws first (50) with room for the rows a taller block shows.
 */
export const FIRST_WINDOW_ROWS = 60;

/**
 * What a pointed block's first window asks for, without its start and count.
 */
export type FirstWindowView = Omit<ContentWindowRequest, "start" | "count">;

/**
 * Where a block's rows come from: the transport for block `id`, or null when it has none yet
 * (its pointer is not read, or its document is not open), and the fields its view draws.
 */
export interface WindowedRowsSource {
  readonly openFor: (id: string) => ContentWindowOpen | null;
  readonly viewOf: (id: string) => FirstWindowView;
}

/**
 * The code a refusal fails a load with where the block shows a state of its own: content newer
 * than this device reads asks for the update, content not synced here yet is Arriving, and content
 * in the trash, of a plugin that is off or held back, or of a type this build has never heard of
 * each has a state of its own (ADR-0404 §2, ADR-0408 §2, ADR-0434 §7). Every other refusal is
 * Unreadable.
 */
const REFUSED_CODES: Partial<
  Record<ContentQueryRefusal, ErrorCodeOf<"InvalidOperationError">>
> = {
  update_required: "content.update-required",
  arriving: "content.arriving",
  trashed: "content.trashed",
  plugin_off: "content.plugin-off",
  unreleased: "content.unreleased",
  newer: "content.newer",
};

/**
 * The error a host's state fails a load with, or null while it may still arrive.
 */
function failureOf(state: ContentHostState): InvalidOperationError | null {
  switch (state.status) {
    case "refused":
      return new InvalidOperationError({
        code: REFUSED_CODES[state.reason] ?? "content.unreadable",
        message: `the content refused its first window: ${state.reason}`,
      });
    case "tooDeep":
      return new InvalidOperationError({
        code: "content.unreadable",
        message: "the content is embedded too deep to load here",
      });
    case "closed":
      return new InvalidOperationError({
        code: "content.unreadable",
        message: "the content closed before its first window arrived",
      });
    default:
      return null;
  }
}

/**
 * A pointed block's rows as it holds them: a span of the view's order, kept current by the
 * windows' patches, the listeners told each change, and the close that ends every subscription.
 * `state` is ready with the shown rows (`window.start` is the span's first row and `window.total`
 * every row the view keeps), or the refusal that closed the windows; it is the same object until
 * something changes.
 */
export interface WindowedRows {
  readonly state: ContentHostState;
  /**
   * The span's first row, the rows the view keeps (0 until a window has said) and how many rows
   * the card shows.
   */
  readonly first: number;
  readonly total: number;
  readonly visible: number;
  /**
   * How many rows the card shows now, as its box allows.
   */
  show(visible: number): void;
  /**
   * Moves the span to start at row `first`, kept inside the rows there are.
   */
  scrollTo(first: number): void;
  /**
   * The view's sort or filter changed: the rows come again in the new view from its first row,
   * and the rows shown stay until the new view's first window arrives, so nothing jumps. A view
   * the dataset refuses leaves the rows as they are.
   */
  reshape(view: FirstWindowView): void;
  onChange(listener: () => void): () => void;
  close(): void;
}

/**
 * The rows of one pointed block over a scroller.
 */
class ScrolledRows implements WindowedRows {
  readonly #open: ContentWindowOpen;
  #scroller: ContentWindowScroller;
  #pending: ContentWindowScroller | null = null;
  readonly #listeners = new Set<() => void>();
  #first = 0;
  #visible: number;
  #sequence = 0;
  #made: ContentHostState | null = null;
  #shape: ContentWindow | null = null;

  constructor(open: ContentWindowOpen, scroller: ContentWindowScroller, visible: number) {
    this.#open = open;
    this.#scroller = scroller;
    this.#visible = visible;
  }

  get state(): ContentHostState {
    this.#made ??= this.#read();
    return this.#made;
  }

  get first(): number {
    return Math.min(this.#first, Math.max(0, this.total - this.#visible));
  }

  get total(): number {
    return this.#scroller.total ?? 0;
  }

  get visible(): number {
    return this.#visible;
  }

  show(visible: number): void {
    const next = Number.isFinite(visible)
      ? Math.max(1, Math.min(CONTENT_WINDOW_CAPS.count, Math.floor(visible)))
      : 1;
    if (next === this.#visible) return;
    this.#visible = next;
    this.#reach();
  }

  scrollTo(first: number): void {
    const next = Number.isFinite(first)
      ? Math.max(0, Math.min(Math.floor(first), Math.max(0, this.total - this.#visible)))
      : 0;
    if (next === this.#first) return;
    this.#first = next;
    this.#reach();
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  reshape(view: FirstWindowView): void {
    this.#pending?.dispose();
    const next = scrollerFor(this.#open, view);
    this.#pending = next;
    next.onChange(() => {
      if (this.#pending !== next) return;
      if (next.failure !== null) {
        next.dispose();
        this.#pending = null;
      } else if (next.total !== null) this.#swap(next);
    });
    next.show(0, 1, false);
  }

  /**
   * The new view's first window arrived: it is the rows now, from its first row.
   */
  #swap(next: ContentWindowScroller): void {
    this.#pending = null;
    this.#scroller.dispose();
    this.#scroller = next;
    this.#first = 0;
    this.#shape = null;
    next.onChange(() => this.changed());
    next.show(0, this.#visible);
    this.changed();
  }

  close(): void {
    this.#pending?.dispose();
    this.#scroller.dispose();
    this.#listeners.clear();
  }

  /**
   * A window arrived or changed: the state is made again.
   */
  changed(): void {
    this.#made = null;
    for (const listener of [...this.#listeners]) listener();
  }

  /**
   * The span moved or grew: the windows it falls in are asked for.
   */
  #reach(): void {
    this.#scroller.show(this.first, this.#visible);
    this.changed();
  }

  /**
   * The state of the span now.
   */
  #read(): ContentHostState {
    const failure = this.#scroller.failure;
    // The fields and columns are the first window's; they are kept while the span is scrolled
    // to rows whose window has not arrived.
    const shape = this.#scroller.shape ?? this.#shape;
    this.#shape = shape;
    if (failure !== null) return failure;
    if (shape === null) return { status: "waiting" };
    const rows = [];
    for (let at = this.first; at < this.first + this.#visible; at++) {
      const row = this.#scroller.row(at);
      if (row === undefined) break;
      rows.push(row);
    }
    this.#sequence += 1;
    const window = {
      sequence: this.#sequence,
      start: this.first,
      total: this.total,
      fields: shape.fields,
      rows,
      ...(shape.columns === undefined ? {} : { columns: shape.columns }),
    };
    return { status: "ready", window };
  }
}

/**
 * A scroller over `open` for `view`, in windows of the first window's size.
 */
function scrollerFor(open: ContentWindowOpen, view: FirstWindowView): ContentWindowScroller {
  return new ContentWindowScroller(open, view, { windowSize: FIRST_WINDOW_ROWS });
}

/**
 * The view without its sort and filters: what a dataset that no longer has a column the view
 * names is asked for instead.
 */
function bareView(view: FirstWindowView): FirstWindowView {
  return view.everyField === true
    ? { fields: view.fields, everyField: true }
    : { fields: view.fields };
}

/**
 * Whether `state` is the refusal of a field the dataset does not have, for a view that sorts or
 * filters by fields.
 */
function namesMissingField(state: ContentHostState, view: FirstWindowView): boolean {
  const asked = (view.sort?.length ?? 0) + (view.filter?.length ?? 0) > 0;
  return asked && state.status === "refused" && state.reason === "unknown_field";
}

/**
 * `PointedContent`'s load over `source`: resolves with the block's live rows once its first
 * window arrives. A sort or filter naming a column the dataset no longer has (the view is the
 * board's, the columns the dataset's) is left out, so the rows still draw.
 */
export function windowedRowsLoad(
  source: WindowedRowsSource,
): (request: ContentLoadRequest) => Promise<WindowedRows> {
  return ({ id, signal }) => {
    const open = source.openFor(id);
    if (open === null) {
      return Promise.reject(
        new InvalidOperationError({
          code: "content.unreadable",
          message: "the block has no content to read yet",
        }),
      );
    }
    return startRows(open, source.viewOf(id), signal);
  };
}

/**
 * Opens the windows of `view` and resolves with the rows once the first arrives.
 */
function startRows(
  open: ContentWindowOpen,
  view: FirstWindowView,
  signal: AbortSignal,
): Promise<WindowedRows> {
  const scroller = scrollerFor(open, view);
  // However the load ends, a block that scrolls away closes its windows.
  signal.addEventListener("abort", () => scroller.dispose(), { once: true });
  return new Promise<WindowedRows>((resolve, reject) => {
    if (signal.aborted) {
      reject(new CanceledError({ message: "the block left the view" }));
      return;
    }
    const rows = new ScrolledRows(open, scroller, FIRST_WINDOW_ROWS);
    let settled = false;
    scroller.onChange(() => {
      // Once the first window is in, every later change goes to the block's listeners.
      if (settled) {
        rows.changed();
        return;
      }
      const state = scroller.failure;
      if (state !== null) {
        settled = true;
        scroller.dispose();
        if (namesMissingField(state, view)) resolve(startRows(open, bareView(view), signal));
        else reject(failureOf(state) ?? unreadable());
      } else if (scroller.total !== null) {
        settled = true;
        resolve(rows);
      }
    });
    // One row asked for, nothing ahead: a first paint asks for the one window it draws.
    scroller.show(0, 1, false);
  });
}

/**
 * The error of a window that failed in a way no state names.
 */
function unreadable(): InvalidOperationError {
  return new InvalidOperationError({
    code: "content.unreadable",
    message: "the content could not be read",
  });
}

/**
 * Lets go of rows `PointedContent` dropped: closes every window.
 */
export function releaseWindowedRows(rows: WindowedRows): void {
  rows.close();
}
