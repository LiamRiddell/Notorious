/**
 * @module
 * The comments of the board on screen (#208, ADR-0192): the threads the core sent, the drafts this
 * device keeps, which pin is open, and where each pin is drawn. React draws the list of pins when a
 * thread comes, goes or changes; every frame in between, each pin's element is moved directly (the
 * way `CursorPlaces` moves cursors), so panning and zooming cost no React render. A pin is the
 * same size on screen at every zoom, sits at its anchor and follows its block, and pins out of the
 * viewport are skipped. Every change a person makes is a board command (`board.comment.*`), so
 * nothing here is a thing an agent cannot do.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Snapshot and patches: threads"] --> STATE["BoardComments"]
 *   SCENE["Camera and block places"] --> STATE
 *   STATE -->|"who, when it changes"| REACT["CommentLayer (React)"]
 *   STATE -->|"transform, every frame"| PINS["Each pin's element"]
 *   REACT -->|"post, edit, remove, move"| COMMANDS["board.comment.*"]
 * ```
 */
import { sameSet } from "./unsyncedWatch.ts";
import { type PinElement, PinPlacement, RANK } from "./pinPlacement.ts";
import { readingOrder, type StepDirection, stepThread } from "./commentStepping.ts";
import { translate } from "./commentsWords.ts";
import {
  authorKey,
  type CommentAnchor,
  type CommentAuthor,
  type CommentReadPoints,
  type CommentThread,
  type PinLookup,
  pinPosition,
} from "@notorious/protocol";
import {
  anchorAt,
  type AnchorLookup,
  type CommentDrafts,
  draftsKey,
  NO_DRAFTS,
  pinInView,
  pinScreen,
  type PinTone,
  pinTone,
  placeLabel,
  readDrafts,
  unreadThreads,
  writeDrafts,
} from "./commentModel.ts";
import { FormatError, ignoreExpected } from "@notorious/validation/errors";
import { BridgeError, type Camera, type DeviceStorage, type Point } from "@notorious/app/plugin";

/**
 * What the comments read of the scene each time they place a pin.
 */
export interface CommentView {
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly lookup: PinLookup & AnchorLookup;
  /**
   * The smallest block that holds a board point, or undefined for the empty board.
   */
  blockAt(point: Point): string | undefined;
  /**
   * A block's name as the board shows it (its title, else its first line, else its kind), or
   * undefined for a block the board does not have.
   */
  blockName(id: string): string | undefined;
}

/**
 * What the comments need of the page around them.
 */
export interface CommentHost {
  /**
   * The scene as it is now, or null before the board is drawn.
   */
  view(): CommentView | null;
  /**
   * Lets the wheel and a middle drag over the pin layer move the board, as over the canvas under
   * it; answers how to stop. Left out where nothing moves the board.
   */
  surface?(element: HTMLElement): () => void;
  /**
   * Runs one board command; true when it was done, a refusal being shown by whoever runs it.
   */
  run(command: string, input: Readonly<Record<string, unknown>>): Promise<boolean>;
  /**
   * Follows a link written in a message (#208) with `app.link.follow`, which asks before a site
   * not opened yet this session.
   */
  follow(href: string): void;
  /**
   * Who the person is on this board, or null before presence says.
   */
  me(): CommentAuthor | null;
  /**
   * The people and agents on the board now, who a message may mention.
   */
  peers(): readonly CommentAuthor[];
  /**
   * A new id for a thread or a draft.
   */
  newId(): string;
  /**
   * Glides the view to put a board point in its middle.
   */
  glideTo(point: Point): void;
  /**
   * Copies the address of a thread (`app.comment.copy_link`, #1834).
   */
  copyLink(thread: string): void;
  /**
   * Steps to the next or previous thread as `app.comment.next` and `app.comment.previous` do
   * (#1907): it is those registered commands, run for a press in a thread card's reply box. Left
   * out where there is no board to step on.
   */
  step?(direction: StepDirection): void;
}

/**
 * A comment started on this device and not yet posted: shown as a dashed pin when it has text and
 * is not the one open (#208).
 */
export interface CommentDraftThread {
  readonly id: string;
  readonly anchor: CommentAnchor;
  readonly text: string;
}

/**
 * Everything React reads of the comments, replaced (never changed in place) when it changes.
 */
export interface CommentsState {
  readonly threads: readonly CommentThread[];
  /**
   * How far the person has read each thread: the last message read, by thread id (#209).
   */
  readonly reads: ReadonlyMap<string, string>;
  readonly drafts: readonly CommentDraftThread[];
  readonly replies: ReadonlyMap<string, string>;
  /**
   * The id of the thread or draft whose card is open, or null.
   */
  readonly open: string | null;
  /**
   * The messages, as `thread/message`, that no other device of the vault holds yet (#943).
   */
  readonly unsynced: ReadonlySet<string>;
}

/**
 * The element that draws a pin, as the placement writes it.
 */
export type { PinElement };

/**
 * How many frames a pin on a block the scene does not have yet is asked for again.
 */
const RETRY_FRAMES = 120;

/**
 * The board's comments on screen.
 */
export class BoardComments {
  readonly #host: CommentHost;
  readonly #board: string;
  readonly #storage: DeviceStorage | null;
  readonly #listeners = new Set<() => void>();
  readonly #pins: PinPlacement;
  readonly #thinnedListeners = new Set<() => void>();
  #thinned = false;
  #placeQueued = false;
  /**
   * How many frames a pin whose block the scene does not have yet is asked for again, one a frame.
   */
  #retries = 0;
  #retryQueued = false;
  /**
   * Changes held back while a batch of them is made, so the pins are read once at its end.
   */
  #holding = 0;
  #dirty = false;
  /**
   * The key of the person the pins were ranked for, since a pin is unread only for someone.
   */
  #rankedFor: string | null = null;
  /**
   * The pin the person is working with: the one the keyboard is on, or opened or stepped to last.
   */
  #current: string | null = null;
  #state: CommentsState;
  /**
   * The threads and anchors by id for the threads and drafts they were made from, or null before the
   * first.
   */
  #byId: {
    readonly from: readonly CommentThread[];
    readonly drafts: readonly CommentDraftThread[];
    readonly threads: ReadonlyMap<string, CommentThread>;
    readonly anchors: ReadonlyMap<string, CommentAnchor>;
  } | null = null;
  /**
   * The thread a key last stepped to, which the next step starts from once its card is closed.
   */
  #lastStepped: string | null = null;
  /**
   * The thread whose card opens on its delete question, asked for by the pin's menu (#1834).
   */
  #deleteAsk: string | null = null;

  constructor(board: string, host: CommentHost, storage: DeviceStorage | null) {
    this.#board = board;
    this.#host = host;
    this.#storage = storage;
    this.#pins = new PinPlacement({
      anchors: () => this.#index().anchors,
      rankOf: (id) => this.#rankOf(id),
      standsFor: (others) => translate("cmt.more", { count: others }),
    }, (thinned) => {
      this.#thinned = thinned;
      for (const listener of [...this.#thinnedListeners]) listener();
    });
    const drafts = this.#readDrafts();
    this.#state = {
      threads: [],
      reads: new Map(),
      drafts: drafts.threads,
      replies: new Map(Object.entries(drafts.replies)),
      open: null,
      unsynced: new Set(),
    };
  }

  /**
   * The drafts this device kept for the board, checked.
   */
  #readDrafts(): CommentDrafts {
    try {
      return readDrafts(this.#storage?.getItem(draftsKey(this.#board)) ?? null);
    } catch (error) {
      // Storage that refuses to be read (a DOMException) keeps no drafts.
      ignoreExpected(error, DOMException);
      return NO_DRAFTS;
    }
  }

  /**
   * Brings in the drafts the core kept for this board, which it sends after the board opens
   * (ADR-0289). A draft the person has begun since is not replaced; one already shown is not
   * shown twice.
   */
  async restoreDrafts(): Promise<void> {
    try {
      await this.#storage?.loadBoard?.(this.#board);
    } catch (error) {
      // The core is out of reach: what it kept stays there for the next open.
      ignoreExpected(error, BridgeError, FormatError);
      return;
    }
    const kept = this.#readDrafts();
    const shown = new Set(this.#state.drafts.map((draft) => draft.id));
    const threads = kept.threads.filter((draft) => !shown.has(draft.id));
    const replies = Object.entries(kept.replies).filter(([key]) => !this.#state.replies.has(key));
    if (threads.length === 0 && replies.length === 0) return;
    this.#set({
      drafts: [...this.#state.drafts, ...threads],
      replies: new Map([...this.#state.replies, ...replies]),
    });
  }

  /**
   * Keeps the drafts on this device; a storage that refuses loses the drafts, nothing more.
   */
  #keepDrafts(): void {
    try {
      this.#storage?.setItem(
        draftsKey(this.#board),
        writeDrafts({
          threads: this.#state.drafts,
          replies: Object.fromEntries(this.#state.replies),
        }),
      );
    } catch (error) {
      // A page that refuses storage (a DOMException, blocked or full) keeps no drafts.
      ignoreExpected(error, DOMException);
    }
  }

  /**
   * What React reads: the same object until something changes.
   */
  state = (): CommentsState => this.#state;

  /**
   * Listens for a change in the state; answers how to stop.
   */
  subscribe = (listener: () => void): () => void => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(next: Partial<CommentsState>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of [...this.#listeners]) listener();
    if (this.#holding > 0) this.#dirty = true;
    else this.arrange();
  }

  /**
   * Makes a batch of changes (a patch's threads and its read points) and reads the pins once at its
   * end, not once for each.
   */
  hold(changes: () => void): void {
    this.#holding++;
    try {
      changes();
    } finally {
      // What changed before a failure is drawn, whether or not the batch finished.
      this.#holding--;
      if (this.#holding === 0 && this.#dirty) {
        this.#dirty = false;
        this.arrange();
      }
    }
  }

  /**
   * Takes the board's whole set of threads, at the start and after a reload, with the person's
   * read points.
   */
  load(threads: readonly CommentThread[], reads: CommentReadPoints = []): void {
    this.#set({ threads: [...threads], reads: readMap(reads), open: this.#stillOpen(threads) });
  }

  /**
   * Takes the messages no other device holds yet, whole; the same members change nothing.
   */
  setUnsynced(unsynced: ReadonlySet<string>): void {
    if (sameSet(unsynced, this.#state.unsynced)) return;
    this.#set({ unsynced });
  }

  /**
   * Takes the person's read points when a change carried them (whole, so they replace the old).
   */
  patchReads(reads: CommentReadPoints | undefined): void {
    if (reads !== undefined) this.#set({ reads: readMap(reads) });
  }

  /**
   * Takes the threads a change touched and the ids it removed.
   */
  patch(
    changed: readonly CommentThread[] | undefined,
    removed: readonly string[] | undefined,
  ): void {
    if (changed === undefined && removed === undefined) return;
    const gone = new Set(removed ?? []);
    const byId = new Map(this.#state.threads.map((thread) => [thread.id, thread]));
    for (const id of gone) byId.delete(id);
    for (const thread of changed ?? []) byId.set(thread.id, thread);
    const threads = [...byId.values()].sort(byFirstMessage);
    this.#set({ threads, open: this.#stillOpen(threads) });
  }

  /**
   * The open card's id while its thread or draft is still there, else null.
   */
  #stillOpen(threads: readonly CommentThread[]): string | null {
    const open = this.#state.open;
    if (open === null) return null;
    const held = threads.some((thread) => thread.id === open) ||
      this.#state.drafts.some((draft) => draft.id === open);
    return held ? open : null;
  }

  /**
   * Starts a comment at a board point, over the block or the connector there, and opens its card.
   */
  compose(
    point: Point,
    target: { block?: string | undefined; connector?: string | undefined },
  ): void {
    const view = this.#host.view();
    const anchor = view === null
      ? { type: "board" as const, x: point.x, y: point.y }
      : anchorAt(point, target, view.lookup);
    const draft = { id: this.#host.newId(), anchor, text: "" };
    this.#set({ drafts: [...this.#state.drafts, draft], open: draft.id });
  }

  /**
   * Starts a comment on connector `id`, pinned at the middle of the line, and opens its card
   * (#1901); false, starting nothing, for a line the board does not draw.
   */
  composeOnConnector(id: string): boolean {
    const ends = this.#host.view()?.lookup.connectorEnds(id);
    if (ends === undefined) return false;
    const middle = { x: (ends.from.x + ends.to.x) / 2, y: (ends.from.y + ends.to.y) / 2 };
    this.compose(middle, { connector: id });
    return true;
  }

  /**
   * Opens the card of a thread or draft, or closes the open one for null. A draft with no text
   * that is let go of is dropped. Opening a thread with unread messages marks it read.
   */
  show(id: string | null): void {
    const drafts = this.#state.drafts.filter((draft) => draft.id === id || draft.text.length > 0);
    if (id !== null) this.#current = id;
    this.#set({ open: id, drafts });
    this.#keepDrafts();
    if (id !== null && this.tone(id) === "unread") void this.markRead(id);
  }

  /**
   * How a thread's pin looks for the person: unread, read or resolved.
   */
  tone(id: string): PinTone {
    const thread = this.threadOf(id);
    return thread === undefined
      ? "read"
      : pinTone(thread, this.#state.reads.get(id), this.#host.me());
  }

  /**
   * How many threads hold messages the person has not read, for the badge.
   */
  unread(): number {
    return unreadThreads(
      this.#state.threads,
      this.#state.reads,
      this.#host.me(),
    );
  }

  /**
   * Marks a thread read up to its newest message.
   */
  markRead(thread: string): Promise<boolean> {
    return this.#host.run("board.comment.mark_read", { thread });
  }

  /**
   * Marks a thread unread: its newest message from another writer is new again.
   */
  markUnread(thread: string): Promise<boolean> {
    return this.#host.run("board.comment.mark_unread", { thread });
  }

  /**
   * Marks every thread read.
   */
  markAllRead(): Promise<boolean> {
    return this.#host.run("board.comment.mark_all_read", {});
  }

  /**
   * Resolves a thread, or reopens it.
   */
  resolve(thread: string, resolved: boolean): Promise<boolean> {
    return this.#host.run(
      resolved ? "board.comment.resolve" : "board.comment.reopen",
      { thread },
    );
  }

  /**
   * Copies the address of thread `thread`, as the card's and the panel's Copy link do.
   */
  copyLink(thread: string): void {
    this.#host.copyLink(thread);
  }

  /**
   * Asks that the card of thread `thread` open on its delete question: the pin's menu says Delete
   * thread, and a thread goes with its replies, so the card asks first (#1834).
   */
  askDelete(thread: string): void {
    this.#deleteAsk = thread;
  }

  /**
   * Whether the card of `thread` is to open on its delete question; asking once takes the request.
   */
  takeDeleteAsk(thread: string): boolean {
    const asked = this.#deleteAsk === thread;
    this.#deleteAsk = null;
    return asked;
  }

  /**
   * Whether the board has thread `id`.
   */
  hasThread(id: string): boolean {
    return this.#state.threads.some((thread) => thread.id === id);
  }

  /**
   * The words a link to thread `id` is titled by (#1834): its first message on one line, cut at
   * 60 characters, or a plain name for a thread with no words.
   */
  nameOf(id: string): string {
    const first = this.threadOf(id)?.messages[0]?.text;
    const line = (first ?? "").replace(/\s+/g, " ").trim();
    if (line === "") return translate("cmt.linkTitle");
    return [...line].length > 60 ? `${[...line].slice(0, 60).join("")}\u2026` : line;
  }

  /**
   * Glides the view to a thread's pin and opens its card, as a click on its row in the panel does,
   * or with `onlyOffscreen` glides only when the pin is out of view. A thread with no place (a
   * connector it was pinned to is gone and left none) opens without the glide.
   */
  focus(id: string, onlyOffscreen = false): void {
    const view = this.#host.view();
    const anchor = this.#anchorOf(id);
    const place = view === null || anchor === undefined
      ? undefined
      : pinPosition(anchor, view.lookup);
    const shown = view === null || anchor === undefined
      ? undefined
      : pinScreen(anchor, view.lookup, view.camera);
    const inView = shown !== undefined && view !== null && pinInView(shown.point, view.viewport);
    if (place !== undefined && !(onlyOffscreen && inView)) {
      this.#host.glideTo({ x: place.x, y: place.y });
    }
    this.show(id);
  }

  /**
   * A press of Alt+PageDown or Alt+PageUp in a thread card's reply box (#1907): runs the step
   * command the keys run on the board, so the second press is made from the box the first one
   * opened.
   */
  stepFromCard(direction: StepDirection): void {
    this.#host.step?.(direction);
  }

  /**
   * Steps from the open thread (or the one last stepped to) to the next or previous in reading
   * order, among the unread ones or all (#1907): the view glides to its pin only when the pin is
   * offscreen, its card opens, and the words to announce come back. Resolved threads are stepped
   * through only when they are shown. With no thread to reach, the words say so. From a draft card
   * (its id is no thread's) the step goes on from the thread last stepped to.
   */
  step(direction: StepDirection, unread: boolean, resolvedShown: boolean): string {
    const view = this.#host.view();
    // The threads a person sees: resolved ones only while they are shown.
    const visible = this.#state.threads.filter((thread) =>
      resolvedShown || thread.resolved === undefined
    );
    // A thread with no place on the board (its line is gone) cannot be stepped to.
    const placed = visible.flatMap((thread) => {
      const place = view === null ? undefined : pinPosition(thread.anchor, view.lookup);
      return place === undefined ? [] : [{ id: thread.id, point: { x: place.x, y: place.y } }];
    });
    const order = readingOrder(placed);
    // With the unread filter, only unread threads can be reached; the order holds them all.
    const reachable = new Set(
      order.filter((thread) => !unread || this.tone(thread.id) === "unread").map((one) => one.id),
    );
    // A step starts from the open card, or from the thread last stepped to once it is closed.
    const open = this.#state.open;
    const from = open !== null && this.threadOf(open) !== undefined ? open : this.#lastStepped;
    const step = stepThread(order, reachable, from, direction);
    const thread = visible.find((one) => one.id === step.id);
    if (thread === undefined) return translate("cmt.stepNone", { unread: unread ? "yes" : "no" });
    this.#lastStepped = thread.id;
    this.#current = thread.id;
    this.focus(thread.id, true);
    return translate("cmt.step", {
      wrap: step.wrap,
      index: step.index + 1,
      count: step.count,
      name: thread.messages.at(-1)?.author.name ?? "",
    });
  }

  /**
   * Keeps what is typed in a draft thread's composer.
   */
  typeDraft(id: string, text: string): void {
    const drafts = this.#state.drafts.map((draft) => draft.id === id ? { ...draft, text } : draft);
    this.#state = { ...this.#state, drafts };
    this.#keepDrafts();
  }

  /**
   * Keeps what is typed in a thread's reply box.
   */
  typeReply(id: string, text: string): void {
    const replies = new Map(this.#state.replies);
    if (text.length === 0) replies.delete(id);
    else replies.set(id, text);
    this.#state = { ...this.#state, replies };
    this.#keepDrafts();
  }

  /**
   * Posts a draft thread as a new thread under its own id, so a second press cannot start two.
   * The draft goes when the board took it; a refusal leaves it, with what was typed.
   */
  async post(id: string, text: string, mentions: readonly CommentAuthor[]): Promise<boolean> {
    const draft = this.#state.drafts.find((one) => one.id === id);
    if (draft === undefined) return false;
    const done = await this.#host.run("board.comment.add", {
      id,
      anchor: draft.anchor,
      text,
      mentions,
    });
    if (!done) return false;
    this.#set({ drafts: this.#state.drafts.filter((one) => one.id !== id) });
    this.#keepDrafts();
    return true;
  }

  /**
   * Posts a reply to a thread; its draft goes when the board took it.
   */
  async reply(thread: string, text: string, mentions: readonly CommentAuthor[]): Promise<boolean> {
    const done = await this.#host.run("board.comment.reply", { thread, text, mentions });
    if (done) this.typeReply(thread, "");
    return done;
  }

  /**
   * Rewrites a message the person wrote.
   */
  edit(
    thread: string,
    message: string,
    text: string,
    mentions: readonly CommentAuthor[],
  ): Promise<boolean> {
    return this.#host.run("board.comment.edit", { thread, message, text, mentions });
  }

  /**
   * Takes back a message, or with none named the whole thread.
   */
  remove(thread: string, message?: string): Promise<boolean> {
    return this.#host.run(
      "board.comment.remove",
      message === undefined ? { thread } : { thread, message },
    );
  }

  /**
   * Moves a thread's pin to a board point, onto the block there if any (a dropped pin attaches to
   * the smallest block under it and moves with it; one dropped on a line pins to the board).
   */
  move(thread: string, point: Point): Promise<boolean> {
    const view = this.#host.view();
    if (view === null) return Promise.resolve(false);
    return this.#host.run("board.comment.move", {
      thread,
      anchor: anchorAt(point, { block: view.blockAt(point) }, view.lookup),
    });
  }

  /**
   * The people a message may mention: those who wrote in any thread and those on the board now,
   * once each, the person themself left out.
   */
  people(): CommentAuthor[] {
    const seen = new Map<string, CommentAuthor>();
    const me = this.#host.me();
    for (const thread of this.#state.threads) {
      for (const message of thread.messages) seen.set(authorKey(message.author), message.author);
    }
    for (const peer of this.#host.peers()) seen.set(authorKey(peer), peer);
    if (me !== null) seen.delete(authorKey(me));
    return [...seen.values()];
  }

  /**
   * The camera now, or null before the board is drawn.
   */
  cameraNow(): Camera | null {
    return this.#host.view()?.camera ?? null;
  }

  /**
   * Who the person is on this board.
   */
  me(): CommentAuthor | null {
    return this.#host.me();
  }

  /**
   * Keeps the element that draws a pin, or lets it go for null. The pins that come together (a
   * board's first draw) are placed once all are here, a microtask later and before the page paints,
   * not once for each: how many pins are in view is not known until they are.
   */
  element(id: string, element: PinElement | null): void {
    this.#pins.attach(id, element);
    if (element === null || this.#placeQueued) return;
    this.#placeQueued = true;
    queueMicrotask(() => {
      this.#placeQueued = false;
      this.place();
    });
  }

  /**
   * Hands the wheel and a middle drag over the pin layer to the board, so zooming over a pin zooms
   * the board instead of stopping at the pin's button; answers how to stop.
   */
  listenToSurface(element: HTMLElement): () => void {
    return this.#host.surface?.(element) ?? (() => {});
  }

  /**
   * Moves every pin's element to its place, for a camera that moved. Where each pin is on the
   * board is not read again: that is `arrange` for the threads and `rearrange` for the blocks.
   */
  place(): void {
    const me = this.#host.me();
    const key = me === null ? null : authorKey(me);
    if (key !== this.#rankedFor) {
      this.#rankedFor = key;
      this.#pins.rerank();
    }
    this.#pins.place(this.#host.view());
    if (this.#pins.waiting) this.#askAgain();
  }

  /**
   * Places again at the next frame, for pins on blocks the scene does not have yet (a board's
   * comments come before its blocks), for at most a couple of seconds of frames.
   */
  #askAgain(): void {
    if (this.#retryQueued || typeof requestAnimationFrame !== "function") return;
    if (this.#retries >= RETRY_FRAMES) {
      // The blocks are not coming: no more frames, and no more asking at each camera frame either.
      this.#pins.giveUp();
      return;
    }
    this.#retries++;
    this.#retryQueued = true;
    requestAnimationFrame(() => {
      this.#retryQueued = false;
      this.place();
    });
  }

  /**
   * The threads changed: which pins there are, and where each is on the board, are read again, and
   * the pins are moved to it.
   */
  arrange(): void {
    this.#retries = 0;
    this.#pins.arrange();
    this.place();
  }

  /**
   * The blocks were drawn somewhere else or at another size (a drag, a card measured, a fold): each
   * pin's place on the board is read again and the pins are moved to it.
   */
  rearrange(): void {
    this.#retries = 0;
    this.#pins.refill(this.#host.view());
    this.place();
  }

  /**
   * The keyboard came to a pin, or left every pin (null): that pin is kept among the pins drawn
   * while it has it, so focus is never taken off the page by a pin grouped away.
   */
  focused(id: string | null): void {
    if (id === null || id === this.#current) return;
    this.#current = id;
    this.#pins.rerank();
    this.place();
  }

  /**
   * Whether pins are being left out of the drawing because more are in view than can be told apart
   * (#2926), which the layer says in a note.
   */
  thinned = (): boolean => this.#thinned;

  /**
   * Listens for pins starting or stopping to be left out; answers how to stop.
   */
  subscribeThinned = (listener: () => void): () => void => {
    this.#thinnedListeners.add(listener);
    return () => this.#thinnedListeners.delete(listener);
  };

  /**
   * How a pin ranks when it shares a cell with others: the open one, the one the person is working
   * with, an unsent draft, an unread thread, a read one, a resolved one.
   */
  #rankOf(id: string): number {
    if (this.#state.open === id) return RANK.open;
    if (this.#current === id) return RANK.current;
    if (this.#state.drafts.some((draft) => draft.id === id)) return RANK.draft;
    const tone = this.tone(id);
    return tone === "unread" ? RANK.unread : tone === "resolved" ? RANK.resolved : RANK.read;
  }

  /**
   * The anchor of a thread or a draft by id.
   */
  #anchorOf(id: string): CommentAnchor | undefined {
    return this.#index().anchors.get(id);
  }

  /**
   * The thread with `id`, or undefined for a draft or an id that is none: a lookup, not a search of
   * the list, since every pin asks for its thread each time the comments change (#1819, 10,000 pins).
   */
  threadOf(id: string): CommentThread | undefined {
    return this.#index().threads.get(id);
  }

  /**
   * The threads by id and the anchors of every thread and draft by id, worked out once for each
   * state: a camera that moves places every pin and a change draws every pin again, and searching
   * the list for each would take a number of steps that grows with the square of the pins.
   */
  #index(): {
    readonly threads: ReadonlyMap<string, CommentThread>;
    readonly anchors: ReadonlyMap<string, CommentAnchor>;
  } {
    const state = this.#state;
    const known = this.#byId;
    if (known !== null && known.from === state.threads && known.drafts === state.drafts) {
      return known;
    }
    const threads = new Map<string, CommentThread>();
    const anchors = new Map<string, CommentAnchor>();
    // A draft is set first, so a thread of the same id is the one found, as before.
    for (const draft of state.drafts) anchors.set(draft.id, draft.anchor);
    for (const thread of state.threads) {
      threads.set(thread.id, thread);
      anchors.set(thread.id, thread.anchor);
    }
    this.#byId = { from: state.threads, drafts: state.drafts, threads, anchors };
    return this.#byId;
  }

  /**
   * Where a panel row says a thread is (#209): "On canvas", its block's name, "On a line", or
   * that what it was attached to was deleted; an empty string before the board is drawn or for a
   * thread it does not have.
   */
  whereIs(id: string): string {
    const view = this.#host.view();
    const anchor = this.#anchorOf(id);
    if (view === null || anchor === undefined) return "";
    const detached = pinPosition(anchor, view.lookup)?.detached === true;
    const name = anchor.type === "block" ? view.blockName(anchor.block) : undefined;
    return placeLabel(anchor, name, detached);
  }

  /**
   * Follows a link written in a message (#208); the page itself never navigates.
   */
  follow(href: string): void {
    this.#host.follow(href);
  }

  /**
   * Whether a thread's pin lost the block or line it was attached to and stays where it was
   * (ADR-0192); false for one still attached, one on the board, or before the board is drawn.
   */
  detached(id: string): boolean {
    const view = this.#host.view();
    const anchor = this.#anchorOf(id);
    if (view === null || anchor === undefined) return false;
    return pinPosition(anchor, view.lookup)?.detached === true;
  }

  /**
   * Where a pin is on screen now, for a card that opens beside it; undefined for none.
   */
  screenOf(id: string): Point | undefined {
    const view = this.#host.view();
    const anchor = this.#anchorOf(id);
    return view === null || anchor === undefined
      ? undefined
      : pinScreen(anchor, view.lookup, view.camera)?.point;
  }

  /**
   * The size of the viewport the pins are drawn in, or undefined before the board is drawn.
   */
  viewport(): { readonly width: number; readonly height: number } | undefined {
    return this.#host.view()?.viewport;
  }
}

/**
 * Threads in the order the board lists them: by the time of the first message, then by id.
 */
export function byFirstMessage(first: CommentThread, second: CommentThread): number {
  const before = first.messages[0]?.createdAt ?? 0;
  const after = second.messages[0]?.createdAt ?? 0;
  if (before !== after) return before - after;
  return first.id < second.id ? -1 : first.id > second.id ? 1 : 0;
}

/**
 * The read points as a map by thread. A thread named twice keeps the last, and a prototype word
 * is only a key.
 */
export function readMap(reads: CommentReadPoints): ReadonlyMap<string, string> {
  return new Map(reads.map((point) => [point.thread, point.message]));
}
