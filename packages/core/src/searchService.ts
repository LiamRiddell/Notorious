/**
 * @module
 * Search through the core (docs/architecture/search.md, ADR-0149). The core starts the search
 * worker the first time a vault is attached, has it read every board of the vault once in the
 * background, and then, after each batch of changes a board reports, has it read again only the
 * blocks that batch touched. Each read takes the board's history from the vault I/O worker, as a
 * replay does, so the search worker reads no file and live editing never waits on it.
 *
 * Changes come first: a board an edit touched is read before the boards still waiting for their
 * first read, and the changes that arrive within a short pause are read together. A change that
 * touched more blocks than its report names (over 50) reads the board whole.
 *
 * An encrypted vault's saved entries are sealed (#1485, ADR-0154 addendum): before the worker loads
 * or reads a vault's boards, the service tells it how the vault keeps them (`search.seal`), with the
 * vault's key from the key store for an encrypted vault. A key the store cannot give, or a
 * manifest that cannot be read, turns that vault's saved entries off, so search answers from memory
 * and says so, and no plain file is ever written for it.
 *
 * Given this device's search index folder, the worker keeps each board's entries there with the
 * version of the board they were read at (ADR-0154). A vault attached again has its boards'
 * entries loaded before anything else, so search answers at once, and each board's first read
 * then reads only what changed since that version, which for a board left alone is nothing.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Board as Board worker
 *   participant Core as Search service
 *   participant Vault as Vault I/O worker
 *   participant Search as Search worker
 *   Core->>Search: search.load (a vault's boards, from the saved entries)
 *   Board->>Core: board.activity (the blocks each change touched)
 *   Core->>Core: gather for SEARCH_PAUSE_MS
 *   Core->>Vault: vault.board.history
 *   Vault-->>Core: the board's history bytes
 *   Core->>Search: search.board (only the blocks touched)
 *   Search-->>Core: search.indexed
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  type ActivityChange,
  MAX_SEARCH_BLOCKS,
  MAX_SEARCH_CONTENT_ENTRIES,
  MAX_SEARCH_LOAD,
  ProtocolError,
  type SearchDescribeReply,
  type SearchHitView,
  type SearchMeasuredReply,
  type SearchPointedHit,
  type SearchResults,
  type WorkerChannel,
} from "@notorious/protocol";
import {
  BOARD_LINK_KIND,
  boardsNamed,
  linkedBoardQuery,
  SEARCH_WORKER_URL,
  SearchClient,
  withNamedLinks,
} from "@notorious/search";
import { startThread, type ThreadSpecification } from "./threads.ts";
import {
  type ContentEntriesSource,
  contentSearchFeed,
  type ContentVault,
} from "./contentSearchWiring.ts";
import { walkVaultContent } from "./contentWalk.ts";

/**
 * How a vault's files are kept, for its saved search entries: plain, or encrypted with the key
 * from the key store, which is null when the store could not give it (the saved entries are then
 * off for the vault).
 */
export type VaultSealing =
  | { readonly encrypted: false }
  | { readonly encrypted: true; readonly key: Uint8Array | null };

/**
 * The sealing of a vault whose saved entries are off: encrypted, with no key to seal them under.
 */
export const SAVED_ENTRIES_OFF: VaultSealing = Object.freeze({ encrypted: true, key: null });

/**
 * How long the changes to a board are gathered before the board is read again: short, so an edit
 * is searchable well within the 200 ms budget (`search.edit-searchable`), and long enough that a
 * burst of typing is read once.
 */
export const SEARCH_PAUSE_MS = 50;

/**
 * How many times the worker is started again after it stopped, before search gives up until the
 * core starts again: a board that stops the worker each time it is read is not read forever.
 */
export const MAX_SEARCH_RESTARTS = 3;

/**
 * How long the worker may take to save every changed board when the core closes; past it the
 * core closes anyway, and the boards are read again from what changed after the next start.
 */
export const SEARCH_SAVE_TIMEOUT_MS = 5_000;

/**
 * The search worker as the core starts it: allowed to read and write `folder`, this device's
 * search index folder, and nothing else, or no folder at all when the index is kept in memory
 * only (tests, and tools that run no app). The core hands it each board's history as bytes.
 */
export function searchThread(folder: string | null): ThreadSpecification {
  return {
    role: "search",
    module: SEARCH_WORKER_URL,
    access: () => folder === null ? { read: [], write: [] } : { read: [folder], write: [folder] },
  };
}

/**
 * What the search service needs: how a board's history is read from its vault, the folder the
 * index is kept in (none keeps it in memory only), and for tests, how the worker starts and how
 * long changes are gathered.
 */
export interface SearchServiceOptions {
  readonly history: (vault: string, board: string) => Promise<Uint8Array>;
  readonly folder?: string | null;
  /**
   * How a vault keeps its files, asked for before the vault's boards are loaded or read; a
   * vault is plain when this is left out. It answers a fresh key each time, which the service
   * wipes once the worker has it.
   */
  readonly sealing?: (vault: string) => Promise<VaultSealing>;
  readonly startWorker?: () => Promise<WorkerChannel>;
  readonly pauseMs?: number;
  /**
   * The names of `boards` in the vault's tree, by document id, as they are now; a board link is
   * found by its board's name through these (#1745). None when left out.
   */
  readonly boardNames?: (boards: readonly string[]) => ReadonlyMap<string, string>;
}

/**
 * What a query may narrow to and how many results it answers. `boards` are the boards it may
 * read, which the core decides: those of the vault it asks for.
 */
export interface SearchServiceQuery {
  readonly query: string;
  readonly limit: number;
  readonly boards: readonly string[];
  readonly kinds: readonly string[] | null;
}

/**
 * What a query found: the page's results, and the matches in content documents (#1675, ADR-0414
 * §8), each listed once with every block in the boards asked that points at it.
 */
export interface ServiceSearchResults extends SearchResults {
  readonly pointedTotal: number;
  readonly pointed: readonly SearchPointedHit[];
}

/**
 * The page's `search.query` answer: the Core API's results, without the content matches it does
 * not show yet.
 */
export function pageResults(found: ServiceSearchResults): SearchResults {
  return {
    total: found.total,
    hits: found.hits,
    words: found.words,
    reading: found.reading,
    savedIndexOff: found.savedIndexOff,
  };
}

/**
 * A board waiting to be read: its vault, and the blocks to read again, or null for every block.
 */
interface WaitingRead {
  readonly vault: string;
  only: Set<string> | null;
}

/**
 * Starts the search worker, fenced to `folder` as `searchThread` says.
 */
async function startSearchWorker(folder: string | null): Promise<WorkerChannel> {
  const paths = { vault: ".", searchIndex: folder ?? "." };
  return (await startThread(searchThread(folder), paths)).channel;
}

/**
 * The blocks a batch of changes touched, or null when one of them touched more than its report
 * names, so the board is read whole.
 */
export function touchedBlocks(changes: readonly ActivityChange[]): Set<string> | null {
  const touched = new Set<string>();
  for (const change of changes) {
    if (change.blockCount > change.blocks.length) return null;
    for (const block of change.blocks) touched.add(block);
  }
  return touched;
}

/**
 * The core's search index, kept in the search worker and fed from each vault's boards.
 */
export class SearchService {
  readonly #history: (vault: string, board: string) => Promise<Uint8Array>;
  readonly #folder: string | null;
  readonly #sealing: (vault: string) => Promise<VaultSealing>;
  readonly #startWorker: () => Promise<WorkerChannel>;
  readonly #pauseMs: number;
  #worker: Promise<{ channel: WorkerChannel; client: SearchClient }> | null = null;
  /**
   * The boards each vault has in the index, read or waiting to be.
   */
  readonly #vaults = new Map<string, Set<string>>();
  /**
   * The vault search's walk reads content documents through, by id, once one is given.
   */
  #contentVault: ((vault: string) => ContentVault | null) | null = null;
  /**
   * Boards whose saved entries are still to be loaded, by vault: loaded before anything is read.
   */
  readonly #loads = new Map<string, Set<string>>();
  /**
   * The vaults the running worker was told how to keep their saved entries, by the answer it is
   * waiting for or gave. A vault is told again after it closes, after the worker restarts and
   * when it is converted.
   */
  #declared = new Map<string, Promise<void>>();
  /**
   * The vaults whose saved entries the worker turned off, because their key could not be used.
   */
  readonly #off = new Set<string>();
  /**
   * Boards the worker holds entries for, loaded or read: a query answers for them.
   */
  readonly #held = new Set<string>();
  /**
   * Boards a change touched, read before the boards waiting for their first read.
   */
  readonly #changed = new Map<string, WaitingRead>();
  /**
   * Boards waiting for their first read, whole.
   */
  readonly #first = new Map<string, WaitingRead>();
  /**
   * The board being read now, or null.
   */
  #reading: string | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #draining: Promise<void> | null = null;
  #restarts = 0;
  /**
   * True once the worker stopped more than MAX_SEARCH_RESTARTS times: search is refused until the
   * core starts again.
   */
  #failed = false;
  #closed = false;
  /**
   * The names of boards in the vault's tree, for finding board links by name (#1745).
   */
  readonly #boardNames: SearchServiceOptions["boardNames"];

  constructor(options: SearchServiceOptions) {
    this.#history = options.history;
    this.#folder = options.folder ?? null;
    this.#sealing = options.sealing ?? (() => Promise.resolve({ encrypted: false }));
    this.#startWorker = options.startWorker ?? (() => startSearchWorker(this.#folder));
    this.#pauseMs = options.pauseMs ?? SEARCH_PAUSE_MS;
    this.#boardNames = options.boardNames;
  }

  /**
   * Keeps `vault`'s boards in the index: each board it did not hold has its saved entries loaded
   * and is then read in the background, and each it held that is no longer among `boards`
   * (removed) is forgotten, its saved entries with it.
   */
  watchVault(vault: string, boards: readonly string[]): void {
    if (this.#closed) return;
    // A vault attached afresh has its content documents walked once its boards are read.
    if (!this.#vaults.has(vault)) {
      void this.#walkWhenRead(vault).catch((error: unknown) => logFailure(error, "core"));
    }
    const held = this.#vaults.get(vault) ?? new Set<string>();
    this.#vaults.set(vault, held);
    const now = new Set(boards);
    for (const board of [...held]) if (!now.has(board)) this.#forget(vault, board, true);
    for (const board of now) {
      if (held.has(board)) continue;
      held.add(board);
      this.#queueLoad(vault, board);
      this.#first.set(board, { vault, only: null });
    }
    this.#schedule();
  }

  /**
   * Reads again, after a short pause, the blocks a batch of changes touched on `board`.
   */
  changed(vault: string, board: string, changes: readonly ActivityChange[]): void {
    const held = this.#vaults.get(vault);
    if (this.#closed || held === undefined || changes.length === 0) return;
    held.add(board);
    const touched = touchedBlocks(changes);
    // A board still waiting for its first read is read as a first read is, now, with the change:
    // all that changed since the version the worker holds, or every block when it holds none.
    const whole = this.#first.delete(board) || touched === null;
    const waiting = this.#changed.get(board);
    const only = whole || waiting?.only === null ? null : waiting?.only ?? new Set<string>();
    if (only !== null && touched !== null) { for (const block of touched) only.add(block); }
    const tooMany = only !== null && only.size > MAX_SEARCH_BLOCKS;
    this.#changed.set(board, { vault, only: tooMany ? null : only });
    this.#schedule();
  }

  /**
   * Reads `board` whole again soon, as after its board worker failed and it was opened again from
   * the vault: the changes the index read may not all have been saved.
   */
  readAgain(vault: string, board: string): void {
    if (this.#closed || this.#vaults.get(vault)?.has(board) !== true) return;
    this.#first.delete(board);
    this.#changed.set(board, { vault, only: null });
    this.#schedule();
  }

  /**
   * Forgets every board of `vault`, as when it closes; the worker saves what changed first.
   */
  forgetVault(vault: string): void {
    for (const board of this.#vaults.get(vault) ?? []) this.#forget(vault, board, false);
    this.#vaults.delete(vault);
    this.#loads.delete(vault);
    // The vault is told how it keeps its entries again the next time it is attached.
    this.#declared.delete(vault);
    this.#off.delete(vault);
  }

  /**
   * Tells the worker again how `vault` keeps its saved entries, as after the vault was converted
   * to encrypted while the app runs (#1485): the plain files it left are removed and every board
   * is saved again sealed. Does nothing for a worker that has not started, which asks when the
   * vault's boards are first loaded.
   */
  sealingChanged(vault: string): void {
    if (this.#closed || this.#failed) return;
    this.#declared.delete(vault);
    void this.#worker?.then(({ client }) => this.#declare(vault, client))
      .catch((error) => loggedFallback(error, undefined, "core", ProtocolError));
  }

  /**
   * Replaces `asset`'s entries in `vault` with `entries`, read at `version` (#1675, ADR-0414 §8):
   * the first message replaces, the rest add, each at most `MAX_SEARCH_CONTENT_ENTRIES`. Starts
   * the worker when nothing has yet. A worker that cannot take them is logged, and search keeps
   * what it had until the document changes again.
   */
  async content(
    vault: string,
    asset: string,
    version: string,
    entries: readonly { readonly key: string; readonly text: string }[],
  ): Promise<void> {
    if (this.#closed || this.#failed) return;
    try {
      // The worker learns how the vault keeps its files first, so a sealed vault's are sealed.
      const { client } = await this.#start();
      await this.#declare(vault, client);
      for (
        let start = 0;
        start === 0 || start < entries.length;
        start += MAX_SEARCH_CONTENT_ENTRIES
      ) {
        const set = entries.slice(start, start + MAX_SEARCH_CONTENT_ENTRIES);
        await client.content({ vault, asset, version, replace: start === 0, set, removed: [] });
      }
    } catch (error) {
      logFailure(error, "core");
    }
  }

  /**
   * Takes each content document's search entries from `pool`, as its worker reads them (#1675),
   * for the vault `vaultOf` names for a board that holds the document; and walks each vault's
   * documents as it attaches (#2079), through the vault `vaultById` names. Answers this service.
   */
  takeContent(
    pool: ContentEntriesSource,
    vaultOf: (board: string) => ContentVault | null,
    vaultById: (vault: string) => ContentVault | null,
  ): this {
    pool.feedSearch(contentSearchFeed(pool, this, vaultOf));
    this.#contentVault = vaultById;
    return this;
  }

  /**
   * Which of `assets` need their entries read again in `vault`, by the version each is at now.
   * Starts the worker when nothing has yet.
   */
  async stale(
    vault: string,
    assets: readonly { readonly asset: string; readonly version: string }[],
  ): Promise<readonly string[]> {
    if (this.#closed || this.#failed) return [];
    const { client } = await this.#start();
    await this.#declare(vault, client);
    return await client.contentStale(vault, assets);
  }

  /**
   * Walks `vault`'s content documents once its boards are read, in the background, for as long
   * as it stays attached (#2079).
   */
  async #walkWhenRead(vault: string): Promise<void> {
    await this.idle();
    const source = this.#contentVault?.(vault) ?? null;
    if (source === null || this.#closed) return;
    await walkVaultContent(
      vault,
      source.thread,
      this,
      () => !this.#closed && this.#vaults.has(vault),
    );
  }

  /**
   * The page's `search.query`: `query`'s answer as the Core API gives it, without the content
   * matches the page does not show yet.
   */
  async pageQuery(request: SearchServiceQuery): Promise<SearchResults> {
    return pageResults(await this.query(request));
  }

  /**
   * The blocks matching a query on the boards it may read, best first, and how many of those
   * boards the worker holds nothing for yet, neither loaded nor read. Starts the worker when
   * nothing has yet.
   */
  async query(request: SearchServiceQuery): Promise<ServiceSearchResults> {
    if (this.#closed || this.#failed) {
      throw new ProtocolError("closed", "search stopped after its worker failed; restart the app");
    }
    // How many boards are still to read, and whether a saved index is off, come with any answer.
    const reading = request.boards.filter((board) => this.#waiting(board)).length;
    const savedIndexOff = this.#anyOff(request.boards);
    // No boards to search: nothing matches, and the worker is not started for it.
    if (request.boards.length === 0) {
      return {
        total: 0,
        hits: [],
        words: [],
        reading,
        savedIndexOff,
        pointedTotal: 0,
        pointed: [],
      };
    }
    const { client } = await this.#start();
    const answer = await client.query(request.query, {
      limit: request.limit,
      boards: request.boards,
      kinds: request.kinds,
    });
    const linked = await this.#namedLinks(client, request, answer);
    return {
      total: linked.total,
      hits: linked.hits,
      words: answer.words,
      reading,
      savedIndexOff,
      pointedTotal: answer.pointedTotal,
      pointed: answer.pointed,
    };
  }

  /**
   * `answer` with the board links that point at a board whose name `request` matches added after
   * its own hits (#1745); `answer` as it is when no board's name matches, or when the query asks
   * for kinds that leave board links out.
   */
  async #namedLinks(
    client: SearchClient,
    request: SearchServiceQuery,
    answer: { readonly total: number; readonly hits: readonly SearchHitView[] },
  ): Promise<{ readonly total: number; readonly hits: SearchHitView[] }> {
    const names = this.#boardNames?.(request.boards);
    const asks = request.kinds === null || request.kinds.includes(BOARD_LINK_KIND);
    const matched = names === undefined || !asks ? [] : boardsNamed(names, request.query);
    if (matched.length === 0) return { total: answer.total, hits: [...answer.hits] };
    const found = await Promise.all(
      matched.map((document) =>
        client.query(linkedBoardQuery(document), {
          limit: request.limit,
          boards: request.boards,
          kinds: [BOARD_LINK_KIND],
          exact: true,
        })
      ),
    );
    return withNamedLinks(answer.hits, answer.total, found.map((each) => each.hits), request.limit);
  }

  /**
   * True when one of `boards` is in a vault whose saved entries are off. Almost always no vault
   * is, so a query costs nothing more.
   */
  #anyOff(boards: readonly string[]): boolean {
    if (this.#off.size === 0) return false;
    for (const vault of this.#off) {
      const held = this.#vaults.get(vault);
      if (held !== undefined && boards.some((board) => held.has(board))) return true;
    }
    return false;
  }

  /**
   * Tells the worker how `vault` keeps its saved entries, once per worker and vault. The
   * vault's key is made fresh, handed over in the one message and wiped here after. A sealing
   * that cannot be asked for is read as off, never as plain.
   */
  #declare(vault: string, client: SearchClient): Promise<void> {
    const kept = this.#declared.get(vault);
    if (kept !== undefined) return kept;
    const declared: Promise<void> = this.#tell(vault, client).catch((error: unknown) => {
      // A failed telling is not kept: the next use tells again, and whoever waited hears why.
      if (this.#declared.get(vault) === declared) this.#declared.delete(vault);
      throw error;
    });
    this.#declared.set(vault, declared);
    return declared;
  }

  /**
   * Asks how `vault` keeps its files and tells the worker the answer.
   */
  async #tell(vault: string, client: SearchClient): Promise<void> {
    let sealing: VaultSealing;
    try {
      sealing = await this.#sealing(vault);
    } catch (error) {
      // Why the key or the manifest could not be had is logged; the vault is then not saved.
      logFailure(error, "core");
      sealing = SAVED_ENTRIES_OFF;
    }
    const key = sealing.encrypted ? sealing.key : null;
    try {
      const reply = await client.seal(vault, sealing.encrypted, key);
      if (reply.state === "off") this.#off.add(vault);
      else this.#off.delete(vault);
    } finally {
      key?.fill(0);
    }
  }

  /**
   * The memory the search worker's index holds now, or null when the worker never started. For
   * the benchmark that holds the worker to `search.memory.100k` (ADR-0145 addendum); nothing
   * else asks.
   */
  async measure(): Promise<SearchMeasuredReply | null> {
    if (this.#closed || this.#failed || this.#worker === null) return null;
    const { client } = await this.#start();
    return await client.measure();
  }

  /**
   * The title and start of the text of `blocks` on `board`, read from its history `state` by the
   * search worker (`search.describe`, ADR-0478); the worker is started when it has not been.
   */
  async describe(
    board: string,
    state: Uint8Array | null,
    blocks: readonly string[],
  ): Promise<SearchDescribeReply> {
    const { client } = await this.#start();
    return await client.describe(board, state, blocks);
  }

  /**
   * The blocks on `boards` that point at `asset`, from the search worker's derived pointer table
   * (ADR-0435), with no board opened; none while the worker has not started or has failed. Each
   * is a candidate: a reader that acts on one checks the board first.
   */
  async placesOf(
    asset: string,
    boards: ReadonlySet<string>,
  ): Promise<readonly { readonly board: string; readonly block: string }[]> {
    if (this.#closed || this.#failed || this.#worker === null) return [];
    const { client } = await this.#start();
    return (await client.places(asset)).places.filter((place) => boards.has(place.board));
  }

  /**
   * Resolves once nothing waits to be read: for tests, and for a caller that must read the index
   * as it stands after every change it made.
   */
  async idle(): Promise<void> {
    while (!this.#closed && (this.#timer !== null || this.#draining !== null)) {
      await (this.#draining ?? new Promise((resolve) => setTimeout(resolve, this.#pauseMs)));
    }
  }

  /**
   * Stops reading, has the worker save what changed, within SEARCH_SAVE_TIMEOUT_MS, and stops it.
   */
  async close(): Promise<void> {
    this.#closed = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#changed.clear();
    this.#first.clear();
    this.#loads.clear();
    await this.#draining?.catch((error) => logFailure(error));
    // A vault being told how it keeps its entries (just converted, say) is told before the save,
    // so the save at close is sealed and not written plain in the gap. A telling that failed was
    // already reported to whoever asked.
    await Promise.allSettled([...this.#declared.values()]);
    const worker = this.#worker;
    this.#worker = null;
    if (worker === null) return;
    const started = await worker
      .catch((error) => loggedFallback(error, null, "core", ProtocolError));
    if (started === null) return;
    if (this.#folder !== null && !started.channel.closed) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise((resolve) => timer = setTimeout(resolve, SEARCH_SAVE_TIMEOUT_MS));
      const saved = started.client.save()
        .catch((error) => loggedFallback(error, undefined, "core", ProtocolError));
      await Promise.race([saved, late]);
      clearTimeout(timer);
    }
    started.channel.close();
  }

  /**
   * True while `board` waits to be read, or is being read, and the worker holds nothing for it
   * yet: a query cannot find its blocks.
   */
  #waiting(board: string): boolean {
    if (this.#held.has(board)) return false;
    return this.#changed.has(board) || this.#first.has(board) || this.#reading === board;
  }

  /**
   * Has the worker load `board`'s saved entries before anything is read, when it keeps them.
   */
  #queueLoad(vault: string, board: string): void {
    if (this.#folder === null) return;
    const boards = this.#loads.get(vault) ?? new Set<string>();
    boards.add(board);
    this.#loads.set(vault, boards);
  }

  /**
   * Takes `board` out of the index and out of every wait; with `discard`, its saved entries go
   * too, as for a board removed from its vault.
   */
  #forget(vault: string, board: string, discard: boolean): void {
    this.#vaults.get(vault)?.delete(board);
    this.#loads.get(vault)?.delete(board);
    this.#held.delete(board);
    this.#changed.delete(board);
    this.#first.delete(board);
    // Nothing is held for a board when the worker never started.
    void this.#worker?.then(({ client }) => client.forget(board, discard))
      .catch((error) => loggedFallback(error, undefined, "core", ProtocolError));
  }

  /**
   * Reads what waits after the pause, unless a read is already under way or due.
   */
  #schedule(): void {
    if (this.#closed || this.#failed || this.#timer !== null || this.#draining !== null) return;
    if (this.#changed.size === 0 && this.#first.size === 0 && this.#loads.size === 0) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#draining = this.#drain().finally(() => {
        this.#draining = null;
        this.#schedule();
      });
    }, this.#pauseMs);
  }

  /**
   * Loads every vault's saved boards, then reads every board that waits, one at a time, changed
   * boards first.
   */
  async #drain(): Promise<void> {
    while (!this.#closed) {
      const load = this.#takeLoad();
      if (load !== null) {
        await this.#load(load.vault, load.boards);
        continue;
      }
      const next = this.#takeNext();
      if (next === null) return;
      this.#reading = next.board;
      try {
        await this.#read(next.board, next.waiting);
      } finally {
        this.#reading = null;
      }
    }
  }

  /**
   * The next board to read, taken out of its wait, or null when none waits.
   */
  #takeNext(): { board: string; waiting: WaitingRead } | null {
    for (const queue of [this.#changed, this.#first]) {
      for (const [board, waiting] of queue) {
        queue.delete(board);
        return { board, waiting };
      }
    }
    return null;
  }

  /**
   * The next vault whose saved boards are to be loaded, taken out of its wait, or null.
   */
  #takeLoad(): { vault: string; boards: string[] } | null {
    for (const [vault, boards] of this.#loads) {
      this.#loads.delete(vault);
      if (boards.size > 0) return { vault, boards: [...boards] };
    }
    return null;
  }

  /**
   * Has the worker load the saved entries of `boards`, MAX_SEARCH_LOAD at a time. A board
   * forgotten while it loaded is forgotten again, keeping what it saved.
   */
  async #load(vault: string, boards: readonly string[]): Promise<void> {
    try {
      const { client } = await this.#start();
      await this.#declare(vault, client);
      for (let at = 0; at < boards.length; at += MAX_SEARCH_LOAD) {
        const reply = await client.load(vault, boards.slice(at, at + MAX_SEARCH_LOAD));
        for (const board of reply.boards) {
          if (this.#vaults.get(vault)?.has(board) === true) this.#held.add(board);
          else this.#forget(vault, board, false);
        }
      }
    } catch (error) {
      // The worker is started again and reads every board afresh; why it failed is logged.
      logFailure(error, "search-worker");
      this.#restart();
    }
  }

  /**
   * Reads one board into the index. A board its vault no longer gives (removed, or its vault
   * closed) is skipped; a worker that stopped is started again and every board read afresh.
   */
  async #read(board: string, waiting: WaitingRead): Promise<void> {
    let state: Uint8Array;
    try {
      state = await this.#history(waiting.vault, board);
    } catch (error) {
      // A board its vault no longer gives is skipped; a failure that is not a refusal is logged.
      logFailure(error);
      return;
    }
    if (this.#closed || this.#vaults.get(waiting.vault)?.has(board) !== true) return;
    try {
      const { client } = await this.#start();
      await this.#declare(waiting.vault, client);
      const only = waiting.only === null ? null : [...waiting.only];
      await client.board(waiting.vault, board, state, only);
    } catch (error) {
      logFailure(error, "search-worker");
      this.#restart();
      return;
    }
    this.#held.add(board);
    // Forgotten while it was read: what the worker just took in goes again.
    if (this.#vaults.get(waiting.vault)?.has(board) !== true) {
      this.#forget(waiting.vault, board, false);
    }
  }

  /**
   * The running worker, started on first use.
   */
  #start(): Promise<{ channel: WorkerChannel; client: SearchClient }> {
    if (this.#worker === null) {
      const folder = this.#folder;
      this.#worker = this.#startWorker().then(async (channel) => {
        const client = new SearchClient(channel);
        // The worker saves into its folder only once it is told which folder that is.
        if (folder !== null) await client.start(folder);
        return { channel, client };
      }).catch((error) => {
        // A worker that fails to start is tried again on next use; whoever waited for it hears
        // why.
        this.#worker = null;
        throw error;
      });
    }
    return this.#worker;
  }

  /**
   * After the worker stopped or refused a read: a stopped worker held nothing, so it is started
   * again and every board read afresh; one still running keeps what it holds.
   */
  #restart(): void {
    const worker = this.#worker;
    void worker?.then(({ channel }) => {
      if (!channel.closed || this.#worker !== worker || this.#closed) return;
      this.#worker = null;
      this.#restarts++;
      this.#held.clear();
      // A new worker knows nothing of how any vault keeps its entries.
      this.#declared.clear();
      this.#off.clear();
      if (this.#restarts > MAX_SEARCH_RESTARTS) {
        this.#failed = true;
        this.#changed.clear();
        this.#first.clear();
        this.#loads.clear();
        return;
      }
      for (const [vault, boards] of this.#vaults) {
        for (const board of boards) {
          this.#queueLoad(vault, board);
          this.#first.set(board, { vault, only: null });
        }
      }
      this.#schedule();
    }).catch((error) => loggedFallback(error, undefined, "core", ProtocolError));
  }
}
