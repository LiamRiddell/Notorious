/**
 * @module
 * The search worker's index, apart from the worker itself so tests can drive it (ADR-0146). Each
 * request is read through `parseSearchRequest` and answered once: with its reply, or with an
 * error reply naming what was wrong. A board's history is read and replaces what the index held
 * for the blocks that changed; a change's blocks are set and removed one by one; a query answers
 * from every board the index holds, or the ones it names.
 *
 * Given a folder (`search.start`), the host keeps each board's entries on disk with the version
 * of the board they were read at (ADR-0154). A vault attached again loads them (`search.load`),
 * so search answers at once, and the next read of each board reads only what changed since that
 * version. A board whose entries changed is saved after a pause, and every one when asked
 * (`search.save`) or when it is let go with its vault.
 *
 * A vault whose files are encrypted is told so (`search.seal`) before its boards are loaded or
 * read (#1485): the host then seals every file it writes for it and opens every file it reads,
 * under the key derived from the vault's key for device caches, and a file that cannot be opened
 * is a board read again from its history. A vault whose key cannot be used keeps nothing on disk
 * at all. Plain files an encrypted vault left behind are removed.
 *
 * Content documents and text files are searched by entries of their own (ADR-0414 �8, #1675):
 * `search.content` sets an asset's entries, which `ContentSearch` keeps in a file of the asset's
 * own and holds only while queries use them. A query reads the assets a block in its boards points
 * at, from the index's derived pointer table (ADR-0404 �3, ADR-0435), and answers each match once
 * with every such block.
 *
 * ```mermaid
 * flowchart LR
 *   START["search.start<br/>the folder"] --> STORE[("Saved entries,<br/>one file per board")]
 *   LOAD["search.load"] -->|"read"| STORE
 *   STORE --> INDEX["SearchIndex"]
 *   BOARD["search.board<br/>a history as bytes"] -->|"what changed since<br/>the version read"| INDEX
 *   BLOCKS["search.blocks<br/>set and removed"] --> INDEX
 *   FORGET["search.forget"] --> INDEX
 *   INDEX -->|"after a pause"| STORE
 *   SEAL["search.seal<br/>a vault's key"] -->|"seal and open the files"| STORE
 *   QUERY["search.query"] --> INDEX
 *   INDEX --> ANSWER["search.answer"]
 *   INDEX -->|"pointers"| TABLE["Derived pointer table"]
 *   CONTENT["search.content"] --> ENTRIES["ContentSearch"]
 *   QUERY --> ENTRIES
 *   ENTRIES -->|"matches, by the blocks in scope"| TABLE
 *   TABLE --> ANSWER
 * ```
 */
import {
  type Board,
  BOARD_SCHEMA,
  type BoardChanges,
  CrdtError,
  type CrdtVersion,
  freeInTurn,
  SchemaError,
} from "@notorious/model";
import {
  type ErrorReply,
  errorReply,
  MAX_ASSET_PLACES,
  MAX_POINTED_BLOCKS,
  parseSearchRequest,
  type SearchBlock,
  type SearchBlocksRequest,
  type SearchBoardRequest,
  type SearchContentForgetRequest,
  type SearchContentRequest,
  type SearchContentStaleRequest,
  type SearchForgetRequest,
  type SearchLoadRequest,
  type SearchPointedHit,
  type SearchQueryRequest,
  type SearchReply,
  type SearchRequest,
  type SearchSealRequest,
} from "@notorious/protocol";
import { SealedFileError, SealingKey, SealKeyError } from "@notorious/storage";
import { describeReply } from "./describeBlocks.ts";
import { DescribeCache, sameVersion } from "./describeCache.ts";
import { SearchIndex } from "./searchIndex.ts";
import { readBoardState, searchBlockOf, searchConnectorsOf, tagNamesOf } from "./boardText.ts";
import { decodeSegment, encodeSegment, SEGMENT_MAGIC_BYTES } from "./segment.ts";
import { afterWork, inSlices } from "./slices.ts";
import { nextTimerTurn } from "@notorious/common";
import {
  CONTENT_SEGMENT_SUFFIX,
  FolderSegmentStore,
  SEGMENT_SUFFIX,
  type SegmentStore,
} from "./segmentStore.ts";
import {
  CONTENT_IDLE_MS,
  type ContentFile,
  type ContentFiles,
  ContentSearch,
} from "./contentSearch.ts";
import { isPlainSearchFile } from "./contentSegment.ts";
import { isSealedRefusal, SealedSegmentStore } from "./sealedSegmentStore.ts";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError, logFailure, loggedFallback } from "@notorious/validation/errorReports";

/**
 * How long after a board's entries last changed they are saved: long enough that a burst of
 * typing is saved once, short enough that little is read again after the app stops.
 */
export const SAVE_PAUSE_MS = 2_000;

/**
 * The revision of the words the index takes from a block, kept with each saved board's tags so a
 * board saved under an older one is read whole once when it next arrives: 1 added a board link's
 * target (#1745).
 */
export const WORDS_REVISION = "words1:";

/**
 * The longest a retry of removing a vault's plain index files waits: its wait doubles from the
 * save pause until it reaches this.
 */
export const MAX_PURGE_WAIT_MS = 60_000;

/**
 * The suffix of a vault's versions file, which is named for the vault.
 */
const VERSIONS_SUFFIX = ".versions";

/**
 * The most words one answer lists.
 */
const MAX_ANSWER_WORDS = 1_024;

/**
 * How a vault's saved entries are kept (`search.seal`): as plain files, sealed with the key
 * derived for device caches, or not at all because its files are sealed and no key can be used.
 */
type Keeping =
  | { readonly state: "plain" }
  | { readonly state: "sealed"; readonly key: SealingKey }
  | { readonly state: "off" };

/**
 * What the host keeps of each board it holds, so a later read knows what else changed: its vault,
 * the version of the board the index read (null when blocks were set by hand, so no version says
 * what the index holds), the board's tags written as one text, the connectors it indexed, and
 * whether its entries changed since they were saved.
 */
interface BoardMemory {
  readonly vault: string;
  readonly version: CrdtVersion | null;
  readonly tags: string;
  readonly connectors: ReadonlySet<string>;
  dirty: boolean;
}

/**
 * What the host can be given besides where it answers: how a folder becomes a store of saved
 * entries, and how long it waits before saving.
 */
export interface SearchHostOptions {
  /**
   * The store of files named with `suffix` in `folder`: boards', assets' or vaults' versions.
   */
  readonly openStore?: (folder: string, suffix: string) => SegmentStore;
  readonly savePauseMs?: number;
  /**
   * How long an asset's entries stay held after their last use.
   */
  readonly contentIdleMs?: number;
}

/**
 * The search worker's index and the requests it answers.
 */
export class SearchHost {
  readonly #post: (reply: SearchReply | ErrorReply) => void;
  readonly #index = new SearchIndex();
  readonly #content: ContentSearch;
  readonly #boards = new Map<string, BoardMemory>();
  readonly #openStore: (folder: string, suffix: string) => SegmentStore;
  readonly #savePauseMs: number;
  /**
   * How each vault the worker was told about keeps its saved entries; a vault it was not told
   * about keeps them as plain files, which is why the core tells it about every vault first.
   */
  readonly #keeping = new Map<string, Keeping>();
  /**
   * The vaults whose plain index files could not all be removed, with how many times it was
   * tried, and the timers that try again.
   */
  readonly #purging = new Map<string, number>();
  readonly #purgeTimers = new Set<ReturnType<typeof setTimeout>>();
  /**
   * The words of the blocks last described (ADR-0501), served only at the version the index holds.
   */
  readonly #described = new DescribeCache();
  #store: SegmentStore | null = null;
  #contentStore: SegmentStore | null = null;
  #versionsStore: SegmentStore | null = null;
  #saveTimer: ReturnType<typeof setTimeout> | null = null;
  /**
   * Every write and removal of saved entries, one after another, so the last one asked for is
   * the one left on disk.
   */
  #writing: Promise<void> = Promise.resolve();
  /**
   * Saves under way, so a caller can wait for them.
   */
  readonly #loading = new Set<Promise<void>>();
  /**
   * The request being worked through in slices, or null; the requests that change the index wait
   * behind it in `#waiting`, in the order they came, while queries are answered between slices.
   */
  #current: Promise<void> | null = null;
  readonly #waiting: SearchRequest[] = [];

  /**
   * A host that answers through `post`.
   */
  constructor(post: (reply: SearchReply | ErrorReply) => void, options: SearchHostOptions = {}) {
    this.#post = post;
    this.#openStore = options.openStore ??
      ((folder, suffix) => new FolderSegmentStore(folder, suffix));
    this.#savePauseMs = options.savePauseMs ?? SAVE_PAUSE_MS;
    this.#content = new ContentSearch(
      this.#contentFiles(),
      options.contentIdleMs ?? CONTENT_IDLE_MS,
    );
  }

  /**
   * The assets whose entries are held now.
   */
  get heldAssets(): string[] {
    return this.#content.held;
  }

  /**
   * Lets go now of every saved asset unused for the idle time: for tests.
   */
  releaseIdle(): void {
    this.#content.release();
  }

  /**
   * How many blocks it holds, on every board.
   */
  get size(): number {
    return this.#index.size;
  }

  /**
   * Takes one untrusted request.
   */
  receive(data: unknown, requestId: number | null): void {
    const parsed = parseSearchRequest(data);
    if (!parsed.ok) {
      this.#post(errorReply(requestId, parsed.problem.code, parsed.problem.message));
      return;
    }
    this.#handle(parsed.value);
  }

  /**
   * Resolves once every load, save and removal asked for so far has finished: for tests.
   */
  async settled(): Promise<void> {
    while (this.#current !== null || this.#loading.size > 0) {
      await this.#current;
      await Promise.all(this.#loading);
    }
    await this.#writing;
  }

  /**
   * Stops the pending save, for a host that is let go.
   */
  close(): void {
    if (this.#saveTimer !== null) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    for (const timer of this.#purgeTimers) clearTimeout(timer);
    this.#purgeTimers.clear();
    this.#content.close();
  }

  /**
   * The version the index holds `board` at, when nothing is being read or waiting to be (a board
   * read in slices has its blocks half old and half new), else null: a described block is served
   * from what was held only while the index is settled at the version it was read at.
   */
  #settledVersion(board: string): CrdtVersion | null {
    if (this.#current !== null || this.#waiting.length > 0) return null;
    return this.#boards.get(board)?.version ?? null;
  }

  /**
   * Answers a query, a measure of its memory and the worker's folder at once; every other request
   * changes the index or reads what it holds, so it runs in order, after the one being worked
   * through (ADR-0156).
   */
  #handle(request: SearchRequest): void {
    if (request.type === "search.query") {
      // A query only reads, so it never waits behind a board being read.
      this.#query(request);
    } else if (request.type === "search.measure") {
      this.#post(this.#measured(request.id));
    } else if (request.type === "search.places") {
      // Like a query, reading the pointer table never waits behind a board being read.
      const places = this.#index.placesOf(request.asset).slice(0, MAX_ASSET_PLACES);
      this.#post({ type: "search.places.answer", id: request.id, places });
    } else if (request.type === "search.describe") {
      // Like a query, reading a board's words for a result never waits behind a board being read.
      this.#post(describeReply(request, this.#described, this.#settledVersion(request.board)));
    } else if (request.type === "search.start") {
      this.#store = this.#openStore(request.folder, SEGMENT_SUFFIX);
      this.#contentStore = this.#openStore(request.folder, CONTENT_SEGMENT_SUFFIX);
      this.#versionsStore = this.#openStore(request.folder, VERSIONS_SUFFIX);
      this.#post({ type: "search.started", id: request.id });
    } else if (this.#current !== null) {
      this.#waiting.push(request);
    } else {
      this.#run(request);
    }
  }

  /**
   * Answers a query from the board index and from the entries of every asset a block in its
   * boards points at, at once when those are held and once they are loaded when not.
   */
  #query(request: SearchQueryRequest): void {
    const boards = request.boards === null ? null : new Set(request.boards);
    const kinds = request.kinds === null ? null : new Set(request.kinds);
    const { assets, wanted } = this.#pointedAssets(boards, kinds);
    if (this.#content.holdsAll(wanted.keys())) {
      this.#answer(request, assets, boards, kinds);
      return;
    }
    this.#track(
      this.#content.hold(wanted).then(
        () => this.#answer(request, assets, boards, kinds),
        (error: unknown) => {
          logFailure(error, "search-worker");
          this.#post(errorReply(request.id, "handler_failed", "search could not read an asset"));
        },
      ),
    );
  }

  /**
   * The assets a block of `kinds` on `boards` points at (every board or kind when null), and of
   * them those whose vault is known, so their saved entries can be loaded.
   */
  #pointedAssets(
    boards: ReadonlySet<string> | null,
    kinds: ReadonlySet<string> | null,
  ): { assets: Set<string>; wanted: Map<string, string> } {
    const assets = new Set<string>();
    const wanted = new Map<string, string>();
    for (const asset of this.#index.assetsOn(boards)) {
      const blocks = this.#blocksIn(asset, boards, kinds);
      const first = blocks[0];
      if (first === undefined) continue;
      assets.add(asset);
      const vault = this.#boards.get(first.board)?.vault;
      if (vault !== undefined) wanted.set(asset, vault);
    }
    return { assets, wanted };
  }

  /**
   * The blocks of `kinds` on `boards` that point at `asset`, at most `MAX_POINTED_BLOCKS`.
   */
  #blocksIn(
    asset: string,
    boards: ReadonlySet<string> | null,
    kinds: ReadonlySet<string> | null,
  ): SearchPointedHit["blocks"] {
    const blocks: SearchPointedHit["blocks"][number][] = [];
    for (const { board, block } of this.#index.placesOf(asset)) {
      if (blocks.length >= MAX_POINTED_BLOCKS) break;
      if (boards !== null && !boards.has(board)) continue;
      const kind = this.#index.kindOf(board, block);
      if (kind === undefined || (kinds !== null && !kinds.has(kind))) continue;
      blocks.push({ board, id: block, kind });
    }
    return blocks;
  }

  /**
   * Posts a query's answer: the board index's best blocks, and the best matches in `assets`, each
   * with the blocks in scope that point at it.
   */
  #answer(
    request: SearchQueryRequest,
    assets: ReadonlySet<string>,
    boards: ReadonlySet<string> | null,
    kinds: ReadonlySet<string> | null,
  ): void {
    const answer = this.#index.search(request.query, {
      limit: request.limit,
      ...(request.boards === null ? {} : { boards: request.boards }),
      ...(request.kinds === null ? {} : { kinds: request.kinds }),
      ...(request.exact === true ? { exact: true } : {}),
    });
    // An exact query asks for a reserved word of the board index alone, never an asset's entry.
    const content = request.exact === true
      ? { total: 0, hits: [], words: [] }
      : this.#content.search(request.query, assets, request.limit);
    const pointed: SearchPointedHit[] = content.hits.flatMap((hit) => {
      const blocks = this.#blocksIn(hit.asset, boards, kinds);
      return blocks.length === 0 ? [] : [{ ...hit, blocks }];
    });
    const words = [...new Set([...answer.words, ...content.words])].slice(0, MAX_ANSWER_WORDS);
    this.#post({
      type: "search.answer",
      id: request.id,
      total: answer.total,
      hits: answer.hits,
      words,
      pointedTotal: content.total,
      pointed,
    });
  }

  /**
   * The worker's memory now: its JavaScript heap and the buffers outside it, after the garbage
   * collector ran (when the runtime lets a worker run it, as `--v8-flags=--expose-gc` does), so
   * garbage still waiting to go is not counted as the index.
   */
  #measured(id: number): SearchReply {
    const collector: unknown = Reflect.get(globalThis, "gc");
    const collected = typeof collector === "function";
    if (collected) Reflect.apply(collector, globalThis, []);
    const { heapUsed, external } = Deno.memoryUsage();
    return {
      type: "search.measured",
      id,
      heapBytes: heapUsed,
      externalBytes: external,
      collected,
      blocks: this.#index.size,
    };
  }

  /**
   * Runs one request that changes the index. One that outlasts its first slice holds the others
   * back until it is done, then they run in turn.
   */
  #run(request: SearchRequest): void {
    // A request that fails, at once or partway, is answered with the failure, and the queue
    // moves on: a throw here would otherwise leave the requests waiting behind it unanswered.
    const failed = (error: unknown) => {
      const reason = error instanceof Error ? error.message : "an unknown error";
      this.#post(errorReply(request.id, "handler_failed", `search could not finish: ${reason}`));
    };
    let work: Promise<void> | null;
    try {
      work = this.#start(request);
    } catch (error) {
      failed(error);
      return;
    }
    if (work === null) return;
    this.#current = work.catch(failed).then(() => {
      this.#current = null;
      // The waiting requests run in turn until one outlasts its first slice again.
      while (this.#current === null) {
        const next = this.#waiting.shift();
        if (next === undefined) return;
        this.#run(next);
      }
    });
  }

  /**
   * Starts one request that changes the index, answering null when it is already done.
   */
  #start(request: SearchRequest): Promise<void> | null {
    switch (request.type) {
      case "search.board":
        return this.#readBoard(request);
      case "search.seal":
        return this.#seal(request);
      case "search.load":
        return this.#load(request);
      case "search.save":
        // The entries are taken now, in order; only writing them waits, and holds nothing up.
        this.#track(this.#saveNow(request.id));
        return null;
      case "search.blocks":
      case "search.forget":
        this.#write(request);
        return null;
      case "search.content":
        return this.#applyContent(request);
      case "search.contentForget":
        return this.#forgetContent(request);
      case "search.contentStale":
        return this.#staleContent(request);
      default:
        return null;
    }
  }

  /**
   * Answers a request that writes one board with how many blocks the index then holds for it.
   */
  #write(request: SearchBlocksRequest | SearchForgetRequest): void {
    const { board } = request;
    if (request.type === "search.blocks") {
      // Removals first, so a block removed and set in one change ends up set.
      for (const id of request.removed) this.#index.remove(board, id);
      this.#setAll(board, request.set);
      this.#handSet(board);
    } else {
      this.#forget(request);
    }
    this.#indexed(request.id, board);
  }

  /**
   * Answers how many blocks the index holds for `board`.
   */
  #indexed(id: number, board: string): void {
    this.#post({ type: "search.indexed", id, board, blocks: this.#index.sizeOf(board) });
  }

  /**
   * Reads one block of `source` into the index under `board`, or takes it out when the board
   * holds no block by that id (removed, or stored in a shape no build reads).
   */
  #readBlock(source: Board, board: string, id: string, tagNames: Map<string, string>): void {
    const block = source.block(id);
    if (block === undefined) this.#index.remove(board, id);
    else this.#index.set({ ...searchBlockOf(block, tagNames), board });
  }

  /**
   * Indexes the board a `search.board` carried, in slices, and answers once it is done; bytes
   * that are no board are refused and change nothing. Only what changed is read when the host
   * holds the board at a version its history still has and its tags are as they were (a tag
   * renamed or removed changes the words of every block carrying it): the blocks changed since
   * that version, and those `only` names. A board the host does not hold, or holds at no version
   * the diff can start from with no `only`, is read whole. Until the read is done, a query finds
   * each block as it was or as it now is, never neither.
   */
  #readBoard(request: SearchBoardRequest): Promise<void> | null {
    const { board, vault } = request;
    const memory = this.#boards.get(board);
    const read = this.#read(request.id, request.state, memory?.version ?? null);
    if (read === null) return null;
    const tagNames = tagNamesOf(read.board);
    // The revision of the words a block gives: a board saved under another is read whole once.
    const tags = `${WORDS_REVISION}${JSON.stringify([...tagNames])}`;
    const only = memory === undefined || memory.tags !== tags
      ? null
      : changedBlocks(read.changes, request.only);
    const connectors = searchConnectorsOf(read.board);
    let work: Promise<void> | null;
    if (only === null) {
      // Whole: what the board no longer has goes first, then every block replaces its old self.
      // Only the ids are taken at once; each block is read in its slice, since reading every
      // block of a large board takes longer than a query may wait.
      const ids = read.board.blockIds();
      const kept = new Set([...ids, ...connectors.map((connector) => connector.id)]);
      for (const id of this.#index.idsOf(board)) if (!kept.has(id)) this.#index.remove(board, id);
      work = inSlices(ids, (id) => this.#readBlock(read.board, board, id, tagNames));
    } else {
      work = inSlices([...only], (id) => this.#readBlock(read.board, board, id, tagNames));
    }
    return afterWork(work, () => {
      // The copy read is let go a board to a task once its blocks are read (#1533).
      freeInTurn(read.board);
      // Connectors are few, and a change's blocks never name them: every one is read again.
      const ids = new Set(connectors.map((connector) => connector.id));
      for (const id of memory?.connectors ?? []) if (!ids.has(id)) this.#index.remove(board, id);
      this.#setAll(board, connectors);
      const same = memory !== undefined && sameVersion(memory.version, read.version) &&
        memory.tags === tags;
      const dirty = !same || memory?.dirty === true;
      this.#boards.set(board, { vault, version: read.version, tags, connectors: ids, dirty });
      if (dirty) this.#scheduleSave();
      this.#indexed(request.id, board);
    });
  }

  /**
   * The board whose history `state` holds, its version and what changed since `since`, or null
   * after refusing bytes that are not a board's history; what the index held is then kept.
   */
  #read(
    id: number,
    state: Uint8Array,
    since: CrdtVersion | null,
  ): { board: Board; version: CrdtVersion; changes: BoardChanges | null } | null {
    try {
      return readBoardState(state, since);
    } catch (error) {
      if (error instanceof SchemaError && error.problem === "newer_schema") {
        this.#post(errorReply(id, "newer_format", `the board is from a newer Notorious`));
        return null;
      }
      if (!(error instanceof CrdtError) && !(error instanceof SchemaError)) throw error;
      this.#post(
        errorReply(id, "invalid_message", `the board could not be read: ${error.message}`),
      );
      return null;
    }
  }

  /**
   * After blocks were set by hand: no version says what the index holds for the board, so its
   * next read is whole and nothing is saved for it until then.
   */
  #handSet(board: string): void {
    const memory = this.#boards.get(board);
    if (memory !== undefined) this.#boards.set(board, { ...memory, version: null, dirty: false });
  }

  /**
   * Drops a board, saving its entries first when they changed, or with `discard` removing what
   * was saved for it.
   */
  #forget(request: SearchForgetRequest): void {
    const { board } = request;
    const memory = this.#boards.get(board);
    if (memory !== undefined && request.discard) {
      const store = this.#store;
      if (store !== null) void this.#queueWrite(() => store.remove(memory.vault, board));
    } else if (memory?.dirty === true) {
      void this.#save(board, memory);
    }
    this.#index.removeBoard(board);
    this.#boards.delete(board);
    // What was described of the board is gone with it.
    this.#described.forget(board);
  }

  /**
   * Loads the saved entries of each named board the index does not hold yet, in slices, and
   * answers which it loaded.
   */
  async #load(request: SearchLoadRequest): Promise<void> {
    const loaded: string[] = [];
    // Waiting for the writes asked for first means a file is read as it was last saved, and that
    // the plain files of a vault just told it is encrypted are gone.
    await this.#writing;
    const store = this.#storeFor(request.vault);
    for (const board of new Set(request.boards)) {
      if (store === null || this.#boards.has(board)) continue;
      const bytes = this.#store === null
        ? null
        : await this.#readSaved(store, this.#store, request.vault, board);
      const segment = bytes === null ? null : decodeSegment(bytes, board);
      if (segment === null) continue;
      this.#index.removeBoard(board);
      await inSlices(segment.blocks, (block) => this.#index.setEntries(board, block));
      this.#boards.set(board, {
        vault: request.vault,
        version: segment.version,
        tags: segment.tags,
        connectors: new Set(segment.connectors),
        dirty: false,
      });
      loaded.push(board);
    }
    this.#post({ type: "search.loaded", id: request.id, boards: loaded });
  }

  /**
   * Where `vault`'s saved entries are read and written: the folder's store for a plain vault, a
   * store that seals and opens for an encrypted one, and none for an encrypted vault whose key
   * cannot be used, or before the worker was given its folder.
   */
  #storeFor(
    vault: string,
    store: SegmentStore | null = this.#store,
    suffix = SEGMENT_SUFFIX,
  ): SegmentStore | null {
    const keeping = this.#keeping.get(vault);
    if (store === null || keeping?.state === "off") return null;
    return keeping?.state === "sealed" ? new SealedSegmentStore(store, keeping.key, suffix) : store;
  }

  /**
   * How the content side reads and writes its files, each through `vault`'s way of keeping them.
   */
  #contentFiles(): ContentFiles {
    const base = (file: ContentFile) =>
      file === "entries" ? this.#contentStore : this.#versionsStore;
    const suffix = (file: ContentFile) =>
      file === "entries" ? CONTENT_SEGMENT_SUFFIX : VERSIONS_SUFFIX;
    return {
      // A read waits for the writes asked for first, and a file that cannot be opened is none.
      read: async (file, vault, name) => {
        await this.#writing;
        const plain = base(file);
        const store = this.#storeFor(vault, plain, suffix(file));
        return plain === null || store === null
          ? null
          : await this.#readSaved(store, plain, vault, name);
      },
      // A write seals for a sealed vault, and a vault whose key cannot be used writes nothing.
      write: (file, vault, name, bytes) => {
        const store = this.#storeFor(vault, base(file), suffix(file));
        if (store === null) return Promise.resolve(false);
        return this.#queueWrite(() => store.write(vault, name, bytes));
      },
      remove: (file, vault, name) => {
        const store = base(file);
        if (store === null) return Promise.resolve(false);
        return this.#queueWrite(() => store.remove(vault, name));
      },
    };
  }

  /**
   * Sets an asset's entries, and answers how many it then has.
   */
  async #applyContent(request: SearchContentRequest): Promise<void> {
    const entries = await this.#content.apply(request);
    this.#scheduleSave();
    this.#post({ type: "search.contentIndexed", id: request.id, asset: request.asset, entries });
  }

  /**
   * Forgets an asset's entries, and what was saved for it.
   */
  async #forgetContent(request: SearchContentForgetRequest): Promise<void> {
    await this.#content.forget(request.vault, request.asset);
    this.#post({ type: "search.contentIndexed", id: request.id, asset: request.asset, entries: 0 });
  }

  /**
   * Answers which assets need reading again.
   */
  async #staleContent(request: SearchContentStaleRequest): Promise<void> {
    const assets = await this.#content.stale(request.vault, request.assets);
    this.#post({ type: "search.stale", id: request.id, assets });
  }

  /**
   * The bytes saved for `board`, or null when there are none or they cannot be used. A file that
   * cannot be opened (not sealed, cut short, changed, from another board, sealed with another key)
   * is a board read again from its history, and a file in the clear in an encrypted vault's folder
   * is removed, since it holds the vault's words. Why a file could not be used is logged.
   */
  async #readSaved(
    store: SegmentStore,
    plain: SegmentStore,
    vault: string,
    board: string,
  ): Promise<Uint8Array | null> {
    try {
      return await store.read(vault, board);
    } catch (error) {
      if (!isSealedRefusal(error)) {
        // Any other failure (a file that cannot be read) is passed over and logged the same way.
        logError(UnexpectedError.from(error, "search-worker"));
        return null;
      }
      logFailure(error, "search-worker");
      if (error instanceof SealedFileError && error.problem === "not_sealed") {
        await this.#queueWrite(() => this.#removeIfPlain(plain, vault, board));
      }
      return null;
    }
  }

  /**
   * Takes the file saved for `board` out of the folder when it is a plain index file, which an
   * encrypted vault must not keep. A sealed file is left as it is.
   */
  async #removeIfPlain(store: SegmentStore, vault: string, board: string): Promise<void> {
    const head = await store.head(vault, board, SEGMENT_MAGIC_BYTES);
    if (head !== null && isPlainSearchFile(head)) await store.remove(vault, board);
  }

  /**
   * Tells the host how `vault` keeps its saved entries from now on. An encrypted vault's key is
   * made into the key for device caches and the bytes it came from are wiped; a key that cannot
   * be made one, or none, turns the vault's saved entries off. A vault that changed how it keeps
   * them has every board it holds saved again under the new way, and one that is not plain has the
   * plain files it left in the folder removed.
   */
  async #seal(request: SearchSealRequest): Promise<void> {
    const { vault } = request;
    const before = this.#keeping.get(vault) ?? { state: "plain" };
    const keeping = await this.#keepingOf(request);
    this.#keeping.set(vault, keeping);
    if (keeping.state !== "plain") this.#removePlainFiles(vault);
    if (!sameKeeping(before, keeping)) {
      for (const memory of this.#boards.values()) if (memory.vault === vault) memory.dirty = true;
      await this.#content.rekeyed(vault);
      this.#scheduleSave();
    }
    this.#post({ type: "search.sealed", id: request.id, vault, state: keeping.state });
  }

  /**
   * How `request` says its vault keeps its entries, with a key it cannot use read as off.
   */
  async #keepingOf(request: SearchSealRequest): Promise<Keeping> {
    if (!request.encrypted) return { state: "plain" };
    const bytes = request.key;
    if (bytes === null) return { state: "off" };
    try {
      return { state: "sealed", key: await SealingKey.from(bytes, "caches") };
    } catch (error) {
      // A key that is not 32 varied bytes is the one failure expected here; the reason is logged
      // (it never holds the key) and the vault's saved entries are turned off.
      if (!(error instanceof SealKeyError)) throw error;
      logFailure(error, "search-worker");
      return { state: "off" };
    } finally {
      // The key's bytes are not kept: only the key derived from them is.
      bytes.fill(0);
    }
  }

  /**
   * Removes the plain index files of `vault`'s folder, after the writes asked for before it. A
   * file that could not be removed is logged and tried again after a wait that doubles to
   * MAX_PURGE_WAIT_MS, never left silently.
   */
  #removePlainFiles(vault: string): void {
    const stores = [this.#store, this.#contentStore, this.#versionsStore].flatMap((store) =>
      store === null ? [] : [store]
    );
    if (stores.length === 0) return;
    void this.#queue(async () => {
      let failed = false;
      for (const store of stores) {
        for (const name of await store.list(vault)) {
          try {
            await this.#removeIfPlain(store, vault, name);
          } catch (error) {
            failed = true;
            logFailure(error, "search-worker");
          }
        }
      }
      return failed;
    }, true).then((failed) => {
      if (failed) this.#retryPurge(vault);
      else this.#purging.delete(vault);
    });
  }

  /**
   * Tries `vault`'s plain files again after a wait, unless the vault is plain again by then.
   */
  #retryPurge(vault: string): void {
    const attempts = this.#purging.get(vault) ?? 0;
    this.#purging.set(vault, attempts + 1);
    const wait = Math.min(MAX_PURGE_WAIT_MS, this.#savePauseMs * 2 ** attempts);
    const timer = setTimeout(() => {
      this.#purgeTimers.delete(timer);
      if (this.#keeping.get(vault)?.state !== "plain") this.#removePlainFiles(vault);
    }, wait);
    this.#purgeTimers.add(timer);
  }

  /**
   * Saves every board whose entries changed, after the pause since the last change.
   */
  #scheduleSave(): void {
    if (this.#store === null) return;
    if (this.#saveTimer !== null) clearTimeout(this.#saveTimer);
    this.#saveTimer = setTimeout(() => {
      this.#saveTimer = null;
      this.#track(
        this.#saveAll().then(
          () => {},
          (error: unknown) => {
            logFailure(error, "search-worker");
          },
        ),
      );
      this.#track(Promise.all(this.#content.saveAll()).then(() => {}));
    }, this.#savePauseMs);
  }

  /**
   * Saves every changed board now, and answers how many were written once they are.
   */
  async #saveNow(id: number): Promise<void> {
    if (this.#saveTimer !== null) clearTimeout(this.#saveTimer);
    this.#saveTimer = null;
    const content = Promise.all(this.#content.saveAll());
    const written = await this.#saveAll();
    await content;
    this.#post({ type: "search.saved", id, boards: written });
  }

  /**
   * Saves every board whose entries changed, one board's entries taken a turn (#1532): taking a
   * board's entries and encoding them holds the worker about 3 ms for 1,000 blocks, so a hundred
   * boards in one turn held a query 300 ms. Each board is looked up again in its turn, so one
   * read again or forgotten meanwhile is saved as it now is, or not at all. Answers how many
   * boards were written.
   */
  async #saveAll(): Promise<number> {
    const boards = [...this.#boards].filter(([, memory]) => memory.dirty && memory.version !== null)
      .map(([board]) => board);
    const writes: Promise<boolean>[] = [];
    for (const [at, board] of boards.entries()) {
      // The first board is taken at once; each later one after the queue has had its turn.
      if (at > 0) await nextTimerTurn();
      const memory = this.#boards.get(board);
      if (memory?.dirty === true && memory.version !== null) writes.push(this.#save(board, memory));
    }
    return (await Promise.all(writes)).filter((done) => done).length;
  }

  /**
   * Writes `board`'s entries as the index holds them now, answering whether they were written.
   * A write that fails (a full disk, the folder gone) leaves the board to be saved again after
   * its next change.
   */
  #save(board: string, memory: BoardMemory): Promise<boolean> {
    // A vault whose key cannot be used has no store: nothing is written, plain least of all.
    const store = this.#storeFor(memory.vault);
    const version = memory.version;
    if (store === null || version === null) return Promise.resolve(false);
    memory.dirty = false;
    const bytes = encodeSegment({
      board,
      schema: BOARD_SCHEMA,
      version,
      tags: memory.tags,
      connectors: [...memory.connectors],
      blocks: this.#index.entriesOf(board),
    });
    return this.#queueWrite(() => store.write(memory.vault, board, bytes)).then((written) => {
      const now = this.#boards.get(board);
      if (!written && now !== undefined) now.dirty = true;
      return written;
    });
  }

  /**
   * Runs `write` after every write asked for before it, answering whether it succeeded. A write
   * that failed leaves its board to be saved again, and why it failed is logged.
   */
  #queueWrite(write: () => Promise<void>): Promise<boolean> {
    return this.#queue(async () => {
      await write();
      return true;
    }, false);
  }

  /**
   * Runs `work` after every write asked for before it, answering what it answers, or `fallback`
   * when it failed; why it failed is logged.
   */
  #queue<Result>(work: () => Promise<Result>, fallback: Result): Promise<Result> {
    const done = this.#writing.then(work).then(
      (result) => result,
      (error) => loggedFallback(error, fallback, "search-worker"),
    );
    this.#writing = done.then(() => {});
    return done;
  }

  /**
   * Keeps `work` among the saves a caller can wait for.
   */
  #track(work: Promise<void>): void {
    const tracked = work.finally(() => this.#loading.delete(tracked));
    this.#loading.add(tracked);
  }

  #setAll(board: string, blocks: readonly SearchBlock[]): void {
    for (const block of blocks) this.#index.set({ ...block, board });
  }
}

/**
 * The blocks to read again: those changed since the version the index read, and those `only`
 * names. Null, for a whole read, when the changes cannot be told and nothing is named, or when the
 * board's tags root changed.
 */
function changedBlocks(
  changes: BoardChanges | null,
  only: readonly string[] | null,
): Set<string> | null {
  if (changes === null) return only === null ? null : new Set(only);
  const blocks = new Set([...changes.blocks, ...(only ?? [])]);
  return changes.roots.has("tags") ? null : blocks;
}

/**
 * True when two ways of keeping entries are the same: the same state and, for a sealed vault, the
 * same key. A vault that keeps them another way has its boards saved again.
 */
function sameKeeping(first: Keeping, second: Keeping): boolean {
  if (first.state === "sealed" && second.state === "sealed") {
    return first.key.checkHex === second.key.checkHex;
  }
  return first.state === second.state;
}
