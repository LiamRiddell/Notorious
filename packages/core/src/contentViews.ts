/**
 * @module
 * The core's opening path for block views' content (#1754, ADR-0434 §12, ADR-0436, ADR-0437). A
 * page asks for a window of a pointed block's content by its board and block, never by document:
 * the core reads which document the block points at, opens that document on its content worker
 * for the board the first time a view of it asks (loading it from the vault worker, with the port
 * its changes go out on), and routes the window through `ContentPool.window`. Every message for
 * the window goes to the page on the board's topic as `board.content.window`, so the page needs
 * no topic of its own. A block that points at nothing, a type no plugin here reads, a document
 * that will not load and a board with too many windows open each answer an honest refusal on the
 * same path; nothing throws at the page.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Views as ContentViews
 *   participant Vault as Vault worker
 *   participant Pool as ContentPool
 *   Page->>Views: content.window.open (board, block, request)
 *   Views->>Views: the block's pointer
 *   Views->>Vault: vault.content.load (first view of the document on this board)
 *   Vault-->>Views: state, saved, changes port
 *   Views->>Pool: open (board, document)
 *   Views->>Pool: window (viewer, request)
 *   Pool-->>Page: board.content.window (window, patch, refused, closed)
 * ```
 */
import type { ContentQueryRefusal, ContentWindowMessage } from "@notorious/plugins";
import {
  InvalidOperationError,
  isNotoriousError,
  NotFoundError,
} from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { ContentPool, type LostDocument } from "./contentPool.ts";
import type { ContentUnavailable } from "./contentPointers.ts";
import type { ContentSearchEntries } from "./contentSearchEntries.ts";
import type { Supervisor } from "./supervisor.ts";
import type { ContentResidency } from "./contentResidency.ts";
import type { VaultThread } from "./vaultThread.ts";

/**
 * The most windows one board's views may hold open at once: four loads in flight, the windows of
 * every table on screen and their prefetch, with room to spare.
 */
export const MAX_WINDOWS_PER_BOARD = 256;

/**
 * How long an agent's read waits for its window, in milliseconds, before it answers `unreadable`.
 */
export const AGENT_READ_TIMEOUT = 10_000;

/**
 * The refusal of a read whose document cannot be read now.
 */
const UNREADABLE: ContentWindowMessage = Object.freeze({ kind: "refused", reason: "unreadable" });

/**
 * The part of the content pool the opening path uses.
 */
export type ContentPoolPart = Pick<
  ContentPool,
  "window" | "open" | "setFloor" | "holdersOf" | "release" | "onLost"
>;

/**
 * The pool as the core starts and stops it: the part the opening path uses, the writer it saves
 * under, its supervision and its stop.
 */
export type StartedContentPool =
  & ContentPoolPart
  & Pick<
    ContentPool,
    | "useWriter"
    | "supervise"
    | "close"
    | "decoded"
    | "unload"
    | "onSearchEntries"
    | "recycleIdle"
    | "grant"
    | "revokeEditing"
    | "run"
    | "edit"
    | "undoGroup"
    | "redoGroup"
    | "save"
  >;

/**
 * The vault's floor for a document's plugin (ADR-0408 §1), and whether its window is open (§4):
 * while it is, the document's steps expand only and its plans write both shapes.
 */
export interface ContentFloor {
  readonly floor: number;
  readonly window: boolean;
}

/**
 * The refusals the opening path ends a window with, besides the content actor's own.
 */
type ContentRefusal = Extract<
  ContentQueryRefusal,
  "unreadable" | "arriving" | "trashed" | "plugin_off" | "unreleased" | "newer"
>;

/**
 * The refusal each way the vault fails to load a document ends a window with; any other failure is
 * Unreadable and is logged.
 */
const LOAD_STATES: Readonly<Record<string, ContentRefusal | undefined>> = Object.freeze({
  "vault.content-arriving": "arriving",
  "vault.content-trashed": "trashed",
});

/**
 * What a pointed block points at: its document and the document's type.
 */
export interface ContentPointer {
  readonly document: string;
  readonly type: string;
}

/**
 * A content document as the vault worker loaded it for its actor.
 */
export interface LoadedContent {
  readonly state: Uint8Array;
  readonly saved: Uint8Array;
  readonly changes: MessagePort;
}

/**
 * The event a window's message reaches the page as, on its board's topic.
 */
export interface ContentWindowEvent {
  readonly type: "board.content.window";
  readonly board: string;
  readonly subscription: number;
  readonly message: ContentWindowMessage;
}

/**
 * What the opening path is built over, each its own part so tests can stand in for it.
 */
export interface ContentViewsParts {
  /**
   * The content worker pool, started on first use.
   */
  readonly pool: () => Promise<ContentPoolPart>;
  /**
   * The document block `block` of `board` points at, read from the board as it is now, or null
   * when it points at none (#1666): the document a window opens is always the one the block's own
   * pointer names, never one the page names.
   */
  readonly pointerOf: (board: string, block: string) => Promise<ContentPointer | null>;
  /**
   * The plugin that owns a document type and the data version installed here for it, or why none
   * reads the type: newer than this build knows, its plugin off, or its plugin held back as
   * unreleased. Null reads as Unreadable.
   */
  readonly plugin: (
    type: string,
  ) => { readonly owner: string; readonly installed: number } | ContentUnavailable | null;
  /**
   * The floor for `plugin` in the signed ledger of `board`'s vault (ADR-0408 §1), asked each time
   * a board opens a document, so a device below it opens the document refusing every edit as
   * `update_required`.
   */
  readonly floorOf: (board: string, plugin: string) => Promise<ContentFloor>;
  /**
   * Loads a document of `board`'s vault from its vault worker.
   */
  readonly load: (board: string, document: string) => Promise<LoadedContent>;
  readonly emit: (event: ContentWindowEvent) => void;
  /**
   * Which documents stay loaded (#1667): each held while a window of it is open, and let go of
   * when its worker loses it. None in a test that budgets nothing.
   */
  readonly residency?: Pick<ContentResidency, "opened" | "view" | "forget">;
}

/**
 * One window a page holds open.
 */
interface OpenWindow {
  readonly board: string;
  close: (() => void) | null;
}

/**
 * Opens block views' content and routes their windows to the page.
 */
export class ContentViews {
  readonly #parts: ContentViewsParts;
  readonly #windows = new Map<number, OpenWindow>();
  /**
   * Each document opened for a board, by `board document`, as the open under way or done.
   */
  readonly #opened = new Map<string, Promise<void>>();
  #next = 1;
  #stopLost: (() => void) | null = null;

  constructor(parts: ContentViewsParts) {
    this.#parts = parts;
  }

  /**
   * Opens a window of block `block` of `board` for `request`, which the content worker reads as
   * untrusted. Answers its subscription number at once; everything for it, a refusal included,
   * arrives as `board.content.window` events.
   */
  open(board: string, block: string, request: unknown): number {
    const subscription = this.#next++;
    if (this.#countOf(board) >= MAX_WINDOWS_PER_BOARD) {
      this.#tell(board, subscription, { kind: "refused", reason: "bad_request" });
      return subscription;
    }
    const window: OpenWindow = { board, close: null };
    this.#windows.set(subscription, window);
    void this.#route(subscription, window, block, request);
    return subscription;
  }

  /**
   * Whether the plugin that owns content of `type` is on here now.
   */
  ownerOn(type: string): boolean {
    return this.#parts.plugin(type) !== null;
  }

  /**
   * Reads one window of `pointer`'s document for an agent on `board` (#1677): the pointer is the
   * one the gateway read from block `block` as the agent, and `plugin` the type's owner, whatever
   * its switch, since a plugin's readers run either way (ADR-0406 §2). Answers the first window
   * or refusal; a document that will not open, or a window that has not answered within
   * `timeout` milliseconds, answers `unreadable`, except one not synced here yet (`arriving`) and
   * one in the trash (`trashed`). Nothing reaches the page.
   */
  async readOnce(
    board: string,
    block: string,
    pointer: ContentPointer,
    plugin: { readonly owner: string; readonly installed: number },
    request: unknown,
    timeout: number = AGENT_READ_TIMEOUT,
  ): Promise<ContentWindowMessage> {
    let pool: ContentPoolPart;
    try {
      pool = await this.#parts.pool();
      this.#watchLost(pool);
      await this.#ensureOpen(pool, board, pointer, plugin);
    } catch (error) {
      // A document that will not load or open is the read's refusal: Arriving or Trashed by their
      // own words, any other Unreadable with its cause logged.
      if (!isNotoriousError(error)) throw error;
      const state = LOAD_STATES[error.code];
      if (state === undefined) logFailure(error, "core");
      return state === undefined ? UNREADABLE : { kind: "refused", reason: state };
    }
    this.#parts.residency?.opened(pointer.document);
    const release = this.#parts.residency?.view(pointer.document) ?? (() => {});
    const viewer = { board, document: pointer.document, block };
    return await new Promise<ContentWindowMessage>((resolve) => {
      let done = false;
      let close: () => void = () => {};
      const finish = (message: ContentWindowMessage): void => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        release();
        close();
        resolve(message);
      };
      const timer = setTimeout(() => finish(UNREADABLE), timeout);
      // A patch can only follow the first window, which ends the read.
      close = pool.window(viewer, request, (message) => {
        if (message.kind !== "patch") finish(message);
      });
      // The pool may answer before it hands back its close.
      if (done) close();
    });
  }

  /**
   * Opens `pointer`'s document for `board` on its content worker, as a view of it would, so a
   * command can be granted a token for it (#1673): a block made with its first content opens the
   * new document this way. Refused `not_allowed` for a type no enabled plugin owns.
   */
  async openFor(board: string, pointer: ContentPointer): Promise<void> {
    const plugin = this.#parts.plugin(pointer.type);
    if (plugin === null || "unavailable" in plugin) {
      throw new InvalidOperationError({
        code: "content.open",
        message: "no plugin here that is on reads that content",
        context: { what: "content type" },
      });
    }
    const pool = await this.#parts.pool();
    this.#watchLost(pool);
    await this.#ensureOpen(pool, board, pointer, plugin);
    this.#parts.residency?.opened(pointer.document);
  }

  /**
   * Closes window `subscription`; one not open, or of another board, does nothing.
   */
  close(board: string, subscription: number): void {
    const window = this.#windows.get(subscription);
    if (window === undefined || window.board !== board) return;
    this.#windows.delete(subscription);
    window.close?.();
  }

  /**
   * Lets a board go: closes its windows and releases its documents on the pool.
   */
  async release(board: string): Promise<void> {
    for (const [subscription, window] of [...this.#windows]) {
      if (window.board === board) this.close(board, subscription);
    }
    const prefix = `${board} `;
    const held = [...this.#opened.keys()].filter((key) => key.startsWith(prefix));
    if (held.length === 0) return;
    for (const key of held) this.#opened.delete(key);
    await (await this.#parts.pool()).release(board);
  }

  /**
   * Closes every window, as the core stops.
   */
  dispose(): void {
    for (const window of this.#windows.values()) window.close?.();
    this.#windows.clear();
    this.#opened.clear();
    this.#stopLost?.();
  }

  /**
   * Opens the document for the board when no view of it has, then the window on the pool. A
   * window closed while its document opened is never routed.
   */
  async #route(
    subscription: number,
    window: OpenWindow,
    block: string,
    request: unknown,
  ): Promise<void> {
    try {
      // The block's own pointer names the document; a block that points at none, or at a type no
      // plugin here reads, opens nothing.
      const pointer = await this.#parts.pointerOf(window.board, block);
      const plugin = pointer === null ? null : this.#parts.plugin(pointer.type);
      if (pointer === null || plugin === null) {
        this.#refuse(subscription, window, "unreadable");
        return;
      }
      // A type no plugin here reads is its own state, never a generic failure (ADR-0434 §7).
      if ("unavailable" in plugin) {
        this.#refuse(subscription, window, plugin.unavailable);
        return;
      }
      // A plugin here below the vault's floor, or a document past its version, still opens, so
      // every edit of it is refused by name; its actor refuses the window as `update_required`.
      const pool = await this.#parts.pool();
      this.#watchLost(pool);
      await this.#ensureOpen(pool, window.board, pointer, plugin);
      if (this.#windows.get(subscription) !== window) return;
      const viewer = { board: window.board, document: pointer.document, block };
      // The document is held loaded while the window is open (#1667).
      this.#parts.residency?.opened(pointer.document);
      const release = this.#parts.residency?.view(pointer.document) ?? (() => {});
      const close = pool.window(viewer, request, (message) => {
        if (this.#windows.get(subscription) !== window) return;
        if (message.kind === "closed") {
          this.#windows.delete(subscription);
          release();
        }
        this.#tell(window.board, subscription, message);
      });
      window.close = () => {
        release();
        close();
      };
    } catch (error) {
      // A document that will not load or open is the window's refusal: one whose folder has not
      // synced here yet is Arriving, and waits; one in the trash is Trashed; any other is
      // Unreadable, and its cause is logged.
      if (!isNotoriousError(error)) throw error;
      const state = LOAD_STATES[error.code];
      if (state === undefined) logFailure(error, "core");
      this.#refuse(subscription, window, state ?? "unreadable");
    }
  }

  /**
   * Ends `window` with the refusal `reason`, unless it closed meanwhile.
   */
  #refuse(
    subscription: number,
    window: OpenWindow,
    reason: ContentRefusal,
  ): void {
    if (this.#windows.get(subscription) !== window) return;
    this.#windows.delete(subscription);
    this.#tell(window.board, subscription, { kind: "refused", reason });
  }

  /**
   * Opens `pointer`'s document for `board` once: concurrent views share the open, and a failed
   * open is forgotten so the next view tries again.
   */
  #ensureOpen(
    pool: ContentPoolPart,
    board: string,
    pointer: ContentPointer,
    plugin: { readonly owner: string; readonly installed: number },
  ): Promise<void> {
    const key = `${board} ${pointer.document}`;
    const known = this.#opened.get(key);
    if (known !== undefined) return known;
    let opening: Promise<void> | null = null;
    opening = (async () => {
      try {
        // A document another board already opened needs no load: the pool adds this board.
        const { floor, window } = await this.#parts.floorOf(board, plugin.owner);
        const loaded = pool.holdersOf(pointer.document).length > 0
          ? null
          : await this.#parts.load(board, pointer.document);
        const opened = await pool.open(board, {
          document: pointer.document,
          type: pointer.type,
          state: loaded?.state ?? new Uint8Array(),
          installed: plugin.installed,
          floor,
          window,
          saved: loaded?.saved ?? null,
          ...(loaded === null ? {} : { changes: loaded.changes }),
        });
        // A board joining a document already open passes on the floor as its vault reads it now,
        // which only ever rises, so a floor set since the first open reaches the document.
        if (!opened) await pool.setFloor(pointer.document, floor, window);
      } catch (error) {
        // A failed open is forgotten, so the next view tries again; the view hears why.
        if (this.#opened.get(key) === opening) this.#opened.delete(key);
        throw error;
      }
    })();
    this.#opened.set(key, opening);
    return opening;
  }

  /**
   * Forgets the documents a failed worker held, once, so the next view of each opens it again.
   */
  #watchLost(pool: ContentPoolPart): void {
    if (this.#stopLost !== null) return;
    this.#stopLost = pool.onLost((lost: readonly LostDocument[]) => {
      for (const { document, boards } of lost) {
        for (const board of boards) this.#opened.delete(`${board} ${document}`);
        this.#parts.residency?.forget(document);
      }
    });
  }

  /**
   * How many windows `board` holds open.
   */
  #countOf(board: string): number {
    let count = 0;
    for (const window of this.#windows.values()) if (window.board === board) count += 1;
    return count;
  }

  /**
   * Sends one message of window `subscription` to the page.
   */
  #tell(board: string, subscription: number, message: ContentWindowMessage): void {
    this.#parts.emit({ type: "board.content.window", board, subscription, message });
  }
}

/**
 * The content worker pool as the core holds it (ADR-0436): started the first time a view asks,
 * with this device's writer named and the core's supervisor watching it, and a start that failed
 * forgotten so the next view tries again.
 */
export class LazyContentPool {
  readonly #start: () => Promise<StartedContentPool>;
  readonly #supervisor: () => Supervisor | null;
  readonly #writer: () => string;
  #pool: Promise<StartedContentPool> | null = null;
  /**
   * Where each hosted document's search entries go (#1675), set before the pool starts.
   */
  #entries: ((entries: ContentSearchEntries) => void) | null = null;

  constructor(
    supervisor: () => Supervisor | null,
    writer: () => string,
    start: () => Promise<StartedContentPool> = () => ContentPool.start(),
  ) {
    this.#supervisor = supervisor;
    this.#writer = writer;
    this.#start = start;
  }

  /**
   * Hands every hosted document's search entries to `listener`, for the pool started from now on.
   */
  feedSearch(listener: (entries: ContentSearchEntries) => void): void {
    this.#entries = listener;
  }

  /**
   * The pool, started on the first call.
   */
  get(): Promise<StartedContentPool> {
    if (this.#pool !== null) return this.#pool;
    const starting = this.#start().then((pool) => {
      // Content saves under this device's writer, as boards do, so a signed vault keeps it.
      pool.useWriter(this.#writer());
      const supervisor = this.#supervisor();
      if (supervisor !== null) pool.supervise(supervisor);
      const entries = this.#entries;
      if (entries !== null) pool.onSearchEntries(entries);
      return pool;
    }, (error: unknown) => {
      this.#pool = null;
      throw error;
    });
    this.#pool = starting;
    return starting;
  }

  /**
   * Stops the pool, when it was started.
   */
  async close(): Promise<void> {
    const pool = this.#pool;
    this.#pool = null;
    if (pool === null) return;
    await pool.then((started) => started.close(), (error: unknown) => logFailure(error, "core"));
  }
}

/**
 * Loads content document `document` from `thread`, the vault worker of the vault holding the
 * board, with a fresh port: one end goes to the vault worker, the other to the content worker.
 */
export async function loadFromVault(
  thread: Pick<VaultThread, "loadContent"> | null,
  board: string,
  document: string,
): Promise<LoadedContent> {
  if (thread === null) {
    throw new NotFoundError({
      code: "core.board-missing",
      message: `no board ${board.slice(0, 64)}`,
      context: { what: "board" },
    });
  }
  const changes = new MessageChannel();
  try {
    const loaded = await thread.loadContent(document, changes.port1);
    return { ...loaded, changes: changes.port2 };
  } catch (error) {
    changes.port2.close();
    throw error;
  }
}
