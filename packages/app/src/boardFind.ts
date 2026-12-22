/**
 * @module
 * Find on the board (#210): the state and the steps behind the find bar, apart from how it is
 * drawn. A query goes to the search index (`search.query`, scoped to this board), the ids that
 * come back are put in reading order from where the blocks sit, and the bar, the outlines and
 * the camera follow that one list. The same words give an agent the same ids in the same order
 * through `board.find`, which orders them with the same rule (`matchOrder`).
 *
 * - A query is read as plain text, cut at 256 characters; one of only spaces finds nothing and
 *   leaves the board undimmed.
 * - An answer that arrives after a newer query was typed is dropped, so the list is always the
 *   latest query's.
 * - A change to the board asks again a moment later, so an edit by another person, or an agent,
 *   joins the list in reading order; the current match keeps its place by id, and when it is
 *   gone the match that took its place becomes current.
 * - Closing leaves the current match selected; selecting all selects every match, locked ones
 *   too, which stay locked.
 * - Replace (#1252) is the same bar with a second row: the replacement, match case and whole
 *   word. Replace changes the first occurrence in the current match (or the first match with
 *   one), Replace all changes every occurrence on the board; both run `board.text.replace`, one
 *   change and one undo step, and the status line says how much changed and which blocks were left
 *   because they are locked or held.
 *
 * ```mermaid
 * flowchart LR
 *   TYPE["Typing, a filter, a board change"] --> ASK["search.query for this board"]
 *   ASK --> ORDER["matchOrder: reading order"]
 *   ORDER --> LIST["The matches and the count"]
 *   LIST --> BAR["The find bar"]
 *   LIST --> SHOW["Outlines and dimming on the canvas"]
 *   STEP["Next, Previous"] --> GO["Camera to the current match"]
 *   LIST --> STEP
 * ```
 */
import { type BoardMessage, failure } from "./boardMessage.ts";
import {
  FIND_FILTERS,
  type FindFilter,
  findKinds,
  findQuery,
  type FoundHits,
  isFindFilter,
  matchOrder,
  MAX_REPLACEMENT,
  type ReplaceInput,
} from "@notorious/commands";
import type { Replaced, SkippedItem } from "@notorious/protocol";
import { translate } from "./language.ts";
import { canReplaceIn, replaceInput, replaceMessage } from "./boardReplace.ts";
import { unlessCoreFailed } from "./bridge.ts";

/**
 * How long after a change to the board the matches are asked for again, in milliseconds. The
 * index gathers a board's changes for 50 ms, and an edit is searchable within 200 ms, so the bar
 * follows a remote edit within that.
 */
export const REFRESH_MS = 150;

/**
 * One match the bar steps through.
 */
export interface FoundBlock {
  readonly id: string;
  /**
   * A block kind, or `connector`.
   */
  readonly kind: string;
  /**
   * Inside a frame that hides its contents: found, but not on screen, so stepping to it shows the
   * frame instead.
   */
  readonly hidden: boolean;
}

/**
 * What a replace did, as the board told it: how much changed and what it left alone.
 */
export interface ReplaceOutcome {
  readonly replaced: Replaced;
  readonly skipped: readonly SkippedItem[];
}

/**
 * What a find holds for a replace: the replacement, the two options a replace reads, and whether
 * the replace row is shown.
 */
export interface FindSettings {
  readonly replacement: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  readonly replacing: boolean;
}

/**
 * The settings a command sets; each left out keeps what it was.
 */
export type FindOptions = {
  readonly [Name in keyof FindSettings]?: FindSettings[Name] | undefined;
};

/**
 * What the find bar shows. Null in the store while the bar is closed.
 */
export interface FindView {
  readonly query: string;
  readonly filter: FindFilter;
  /**
   * Whether the replace row is shown, with the replacement and the two options a replace reads
   * (#1252). Match case and whole word only change what a replace changes: the matches the bar
   * lists are the search index's, near spellings included.
   */
  readonly replacing: boolean;
  readonly replacement: string;
  readonly matchCase: boolean;
  readonly wholeWord: boolean;
  /**
   * What the last replace did, until the query changes; null before one.
   */
  readonly outcome: ReplaceOutcome | null;
  /**
   * A replace is under way.
   */
  readonly replacingNow: boolean;
  readonly matches: readonly FoundBlock[];
  /**
   * How many blocks matched in all, which may be more than the matches the index answered (its
   * best 1,000).
   */
  readonly total: number;
  /**
   * The index of the current match, or null before the first step.
   */
  readonly current: number | null;
  /**
   * An answer is awaited.
   */
  readonly searching: boolean;
  /**
   * Boards of the vault are still being read by the index, so more may match soon.
   */
  readonly indexing: boolean;
  /**
   * An encrypted vault's saved index is off because its key could not be used: search works from
   * memory and is built again at each start, which the bar says once.
   */
  readonly savedIndexOff: boolean;
  /**
   * Counts up each time the bar is opened, so a bar already open takes the keyboard again with
   * its query selected.
   */
  readonly opened: number;
}

/**
 * Where a block or connector is, for the order and for the camera.
 */
export interface FoundPlace {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly hidden: boolean;
}

/**
 * What the find steps need of the board on screen and of the page.
 */
export interface FindHost {
  /**
   * Asks the index for the blocks of this board matching `query`, best first; null when it cannot
   * answer.
   */
  search(query: string, kinds: readonly string[] | null): Promise<FoundHits | null>;
  /**
   * Where a block or connector is, or undefined for one the board does not hold.
   */
  place(id: string): FoundPlace | undefined;
  /**
   * Tells the bar what it shows; null closes it.
   */
  publish(view: FindView | null): void;
  /**
   * Outlines the matches and dims the rest on the canvas; null takes both away.
   */
  show(found: { readonly ids: readonly string[]; readonly current: string | null } | null): void;
  /**
   * Brings a match to the middle of the view.
   */
  go(id: string): void;
  /**
   * Selects blocks and connectors, replacing the selection.
   */
  select(blocks: readonly string[], connectors: readonly string[]): void;
  /**
   * Runs a replace (`board.text.replace`) as the person: what it did, or null when the board
   * refused it, which the page has already said.
   */
  replace(input: ReplaceInput): Promise<ReplaceOutcome | null>;
  /**
   * Finishes an open edit, keeping what was typed.
   */
  endEdit(): void;
  /**
   * Tells the person something in the status line.
   */
  say(message: BoardMessage): void;
  /**
   * Calls `run` after `ms` milliseconds; answers a function that cancels it.
   */
  later(run: () => void, ms: number): () => void;
}

/**
 * The view of a closed-and-empty bar, the base the open ones are made from.
 */
const EMPTY: FindView = Object.freeze({
  query: "",
  filter: "all",
  replacing: false,
  replacement: "",
  matchCase: false,
  wholeWord: false,
  outcome: null,
  replacingNow: false,
  matches: Object.freeze([]),
  total: 0,
  current: null,
  searching: false,
  indexing: false,
  savedIndexOff: false,
  opened: 0,
});

/**
 * Whether two lists hold the same ids in the same order.
 */
function sameIds(one: readonly FoundBlock[], other: readonly FoundBlock[]): boolean {
  return one.length === other.length && one.every((match, at) => other[at]?.id === match.id);
}

/**
 * The find bar's state and steps for one board.
 */
export class BoardFind {
  readonly #host: FindHost;
  #view: FindView | null = null;
  /**
   * The last query typed, kept after the bar closes so Ctrl+F brings it back selected.
   */
  #last = "";
  #lastFilter: FindFilter = "all";
  /**
   * The replace row, the replacement and the two options as the bar last had them, kept after it
   * closes like the query.
   */
  #lastOptions: FindSettings = {
    replacement: "",
    matchCase: false,
    wholeWord: false,
    replacing: false,
  };
  /**
   * Set after a Replace of one match: the next list brings the camera to the match that takes
   * its place.
   */
  #followReplace = false;
  #opened = 0;
  /**
   * Which answer is the latest asked for: an older one is dropped.
   */
  #ask = 0;
  #cancel: (() => void) | null = null;

  constructor(host: FindHost) {
    this.#host = host;
  }

  /**
   * What the bar shows now, or null when it is closed.
   */
  get view(): FindView | null {
    return this.#view;
  }

  /**
   * Whether the bar is open.
   */
  get isOpen(): boolean {
    return this.#view !== null;
  }

  /**
   * Opens the bar, or takes the keyboard to it again when it is open, with `query` in the field
   * or, when none is given, the last one, and the replace row shown when `replacing` says so. An
   * open edit is finished first.
   */
  open(query?: string, replacing?: boolean): void {
    this.#host.endEdit();
    const text = query === undefined ? this.#last : findQuery(query);
    this.#opened++;
    if (replacing !== undefined) this.#lastOptions = { ...this.#lastOptions, replacing };
    const keep = this.#view;
    if (keep !== null && keep.query === text) {
      this.#publish({ ...keep, replacing: this.#lastOptions.replacing, opened: this.#opened });
      return;
    }
    this.#publish({
      ...EMPTY,
      ...this.#lastOptions,
      query: text,
      filter: this.#lastFilter,
      opened: this.#opened,
    });
    this.#search();
  }

  /**
   * Sets the query and the filter, then lists the matches. The bar opens if it is closed. A
   * filter that is not one of the bar's is read as "All content". `options` sets the replacement,
   * match case, whole word and whether the replace row shows; each left out stays as it was.
   */
  set(
    query: string,
    filter: FindFilter | readonly FindFilter[] = this.#lastFilter,
    options: FindOptions = {},
  ): void {
    if (this.#view === null) this.#host.endEdit();
    const chosen = this.#filterOf(filter);
    const text = findQuery(query);
    this.#last = text;
    this.#lastFilter = chosen;
    this.#lastOptions = this.#optionsWith(options);
    const base = this.#view ?? { ...EMPTY, opened: ++this.#opened };
    // A new query starts again: nothing is current until a step, and what the last replace did
    // is no longer news.
    this.#publish({
      ...base,
      ...this.#lastOptions,
      query: text,
      filter: chosen,
      current: null,
      outcome: null,
    });
    this.#search();
  }

  /**
   * The replace options with those given laid over the last ones; a replacement is held to what
   * a replace takes.
   */
  #optionsWith(options: FindOptions): FindSettings {
    const last = this.#lastOptions;
    return {
      replacement: options.replacement?.slice(0, MAX_REPLACEMENT).toWellFormed() ??
        last.replacement,
      matchCase: options.matchCase ?? last.matchCase,
      wholeWord: options.wholeWord ?? last.wholeWord,
      replacing: options.replacing ?? last.replacing,
    };
  }

  /**
   * Changes the matches of the words on the board for the replacement: every occurrence with
   * `all`, else the first one, in the current match or the first match that holds them. It is one
   * change and one undo step. The status line says how much changed and which blocks were left
   * because they are locked or held; a replace with no words, or in a family a replace does not
   * change (links, images), says nothing and changes nothing.
   */
  async replace(all: boolean): Promise<void> {
    const view = this.#view;
    if (view === null || view.replacingNow) return;
    const input = replaceInput(view, all);
    if (input === null) {
      if (view.query.trim() !== "" && !canReplaceIn(view.filter)) {
        this.#host.say(failure(translate("fnd.notReplaced")));
      } else if (view.query.trim() !== "") {
        this.#host.say(failure(translate("fnd.noMatchToReplace")));
      }
      return;
    }
    this.#host.endEdit();
    this.#publish({ ...view, replacingNow: true });
    this.#followReplace = !all;
    let outcome: ReplaceOutcome | null = null;
    try {
      outcome = await this.#host.replace(input);
    } catch (error) {
      // The bar is put right first: a core that could not answer is a refusal, and any other
      // failure is thrown on once the bar no longer says it is working.
      this.#replaced(null);
      unlessCoreFailed(error, null);
      return;
    }
    this.#replaced(outcome);
  }

  /**
   * Takes a replace's answer: the bar shows what was done and the status line says it. The board's
   * change brings the list up again a moment later (`changed`). A refused replace has been said by
   * the page.
   */
  #replaced(outcome: ReplaceOutcome | null): void {
    const view = this.#view;
    // Only a replace that changed something moves the camera on to the next match.
    if (outcome === null || outcome.replaced.items === 0) this.#followReplace = false;
    if (view === null) return;
    this.#publish({ ...view, replacingNow: false, outcome });
    if (outcome !== null) this.#host.say(replaceMessage(outcome));
  }

  /**
   * The one filter a choice stands for: a list stands for its first, none for "All content".
   */
  #filterOf(choice: FindFilter | readonly FindFilter[]): FindFilter {
    const first = typeof choice === "string" ? choice : choice[0];
    return isFindFilter(first) ? first : "all";
  }

  /**
   * Goes to the next match, from the last to the first; the first match when none is current.
   */
  next(): void {
    this.#step(1);
  }

  /**
   * Goes to the previous match, from the first to the last; the last match when none is current.
   */
  previous(): void {
    this.#step(-1);
  }

  /**
   * Makes the match `by` places after the current one the current one, wrapping at the ends,
   * and brings it to the middle of the view.
   */
  #step(by: 1 | -1): void {
    const view = this.#view;
    if (view === null || view.matches.length === 0) return;
    const count = view.matches.length;
    const at = view.current === null ? (by === 1 ? 0 : count - 1) : view.current + by;
    this.#make((at + count) % count);
  }

  /**
   * Makes match `at` the current one, outlines it heavier and brings it to the middle.
   */
  #make(at: number): void {
    const view = this.#view;
    const match = view?.matches[at];
    if (view === null || match === undefined) return;
    this.#publish({ ...view, current: at });
    this.#host.go(match.id);
  }

  /**
   * Selects every match, locked ones included (they stay locked), and closes the bar.
   */
  selectAll(): void {
    const view = this.#view;
    if (view === null) return;
    const blocks = view.matches.filter((match) => match.kind !== "connector");
    const connectors = view.matches.filter((match) => match.kind === "connector");
    if (view.matches.length === 0) {
      this.#host.say(failure(translate("fnd.nothing")));
    } else {
      this.#host.select(blocks.map((match) => match.id), connectors.map((match) => match.id));
    }
    this.#end();
  }

  /**
   * Closes the bar and takes the outlines and the dimming away; the current match, if any,
   * becomes the selection. Answers whether the bar was open.
   */
  close(): boolean {
    const view = this.#view;
    if (view === null) return false;
    const match = view.current === null ? undefined : view.matches[view.current];
    if (match !== undefined) {
      this.#host.select(
        match.kind === "connector" ? [] : [match.id],
        match.kind === "connector" ? [match.id] : [],
      );
    }
    this.#end();
    return true;
  }

  /**
   * Closes the bar with no change to the selection.
   */
  #end(): void {
    this.#ask++;
    this.#cancel?.();
    this.#cancel = null;
    this.#host.show(null);
    this.#publish(null);
  }

  /**
   * The board changed: the matches are asked for again shortly, so a remote edit joins the list.
   */
  changed(): void {
    if (this.#view === null || this.#view.query === "") return;
    this.#cancel?.();
    this.#cancel = this.#host.later(() => this.#search(), REFRESH_MS);
  }

  /**
   * Lets go of what waits, as the board leaves the screen: no answer is listed and no change
   * is asked for again.
   */
  dispose(): void {
    this.#ask++;
    this.#cancel?.();
    this.#cancel = null;
    this.#view = null;
  }

  /**
   * Publishes a view, and the outlines and dimming it implies.
   */
  #publish(view: FindView | null): void {
    this.#view = view;
    this.#host.publish(view);
    if (view === null) return;
    const ids = view.matches.map((match) => match.id);
    const current = view.current === null ? null : view.matches[view.current]?.id ?? null;
    this.#host.show(ids.length === 0 ? null : { ids, current });
  }

  /**
   * Asks the index for the current query and filter, and lists what comes back.
   */
  #search(): void {
    const view = this.#view;
    if (view === null) return;
    const ask = ++this.#ask;
    this.#cancel?.();
    this.#cancel = null;
    if (view.query === "") {
      this.#publish({ ...view, matches: [], total: 0, current: null, searching: false });
      return;
    }
    this.#publish({ ...view, searching: true });
    const kinds = findKinds(view.filter === "all" ? [] : [view.filter]);
    void this.#host.search(view.query, kinds).then(
      (hits) => this.#answered(ask, hits),
      (error) => this.#answered(ask, unlessCoreFailed(error, null)),
    );
  }

  /**
   * Lists an answer, unless a newer query was asked for since.
   */
  #answered(ask: number, hits: FoundHits | null): void {
    const view = this.#view;
    if (ask !== this.#ask || view === null) return;
    const matches = this.#ordered(hits?.ids ?? []);
    const before = view.current === null ? undefined : view.matches[view.current];
    const current = this.#keep(view, matches, before);
    const same = sameIds(view.matches, matches) && view.current === current;
    const follow = this.#followReplace;
    this.#followReplace = false;
    this.#publish({
      ...view,
      matches: same ? view.matches : matches,
      total: Math.max(hits?.total ?? 0, matches.length),
      current,
      searching: false,
      indexing: (hits?.reading ?? 0) > 0,
      savedIndexOff: hits?.savedIndexOff === true,
    });
    // After a Replace of one match, the camera goes to the match that took its place.
    const next = current === null ? undefined : matches[current];
    if (follow && next !== undefined) this.#host.go(next.id);
  }

  /**
   * The current match after a new list: the same block if it is still there; else the match
   * that took its place (the one after it); null when none was current or nothing matches.
   */
  #keep(
    view: FindView,
    matches: readonly FoundBlock[],
    before: FoundBlock | undefined,
  ): number | null {
    if (view.current === null || before === undefined || matches.length === 0) return null;
    const same = matches.findIndex((match) => match.id === before.id);
    return same >= 0 ? same : Math.min(view.current, matches.length - 1);
  }

  /**
   * The ids in reading order, each with its kind and whether a hidden frame holds it; ids the
   * board does not hold are left out.
   */
  #ordered(ids: readonly string[]): FoundBlock[] {
    const placed: { id: string; x: number; y: number; kind: string; hidden: boolean }[] = [];
    for (const id of ids) {
      const place = this.#host.place(id);
      if (place !== undefined) placed.push({ id, ...place });
    }
    return matchOrder(placed).map(({ id, kind, hidden }) => ({ id, kind, hidden }));
  }
}

/**
 * Every filter the bar offers, in the order it lists them.
 */
export const FIND_CHOICES: readonly FindFilter[] = FIND_FILTERS;
