/**
 * @module
 * The core's side of the search worker (ADR-0146): one typed method per request, each reply read
 * through `parseSearchReply` before it is trusted.
 */
import {
  parseSearchReply,
  ProtocolError,
  type SearchAnswerReply,
  type SearchBlock,
  type SearchContentIndexedReply,
  type SearchContentRequest,
  type SearchDescribeReply,
  type SearchIndexedReply,
  type SearchLoadedReply,
  type SearchMeasuredReply,
  type SearchPlacesReply,
  type SearchReply,
  type SearchSavedReply,
  type SearchSealedReply,
  type WorkerChannel,
} from "@notorious/protocol";

/**
 * How long reading a board's history may take: a large board's takes seconds.
 */
export const BOARD_TIMEOUT_MS = 60_000;

/**
 * What a query may narrow to and how many results it answers.
 */
export interface SearchQueryOptions {
  readonly limit: number;
  readonly boards: readonly string[] | null;
  readonly kinds: readonly string[] | null;
  /**
   * Match each word as written only (#1745); left out, as a person typed it.
   */
  readonly exact?: boolean;
}

/**
 * Talks to one search worker through its channel.
 */
export class SearchClient {
  readonly #channel: WorkerChannel;

  constructor(channel: WorkerChannel) {
    this.#channel = channel;
  }

  /**
   * Gives the worker the folder it keeps each board's entries in (ADR-0154).
   */
  async start(folder: string): Promise<void> {
    this.#expect(await this.#channel.call({ type: "search.start", folder }), "search.started");
  }

  /**
   * Tells the worker how `vault`'s saved entries are kept (#1485): as plain files, or, for an
   * `encrypted` vault, sealed under `key`, the vault's 32 bytes, which are copied to the worker
   * and kept nowhere else. An encrypted vault with no key (the key store failed) keeps nothing on
   * disk. Answers how the worker now keeps them, which is `off` for a key it cannot use. Sent
   * before the vault's boards are loaded or read.
   */
  async seal(
    vault: string,
    encrypted: boolean,
    key: Uint8Array | null = null,
  ): Promise<SearchSealedReply> {
    const reply = await this.#channel.call({ type: "search.seal", vault, encrypted, key });
    return this.#expect(reply, "search.sealed");
  }

  /**
   * Loads the entries saved for `boards` of `vault` that the index does not hold yet, answering
   * the boards it loaded. Reading the files of a large vault takes seconds.
   */
  async load(vault: string, boards: readonly string[]): Promise<SearchLoadedReply> {
    const reply = await this.#channel.call(
      { type: "search.load", vault, boards },
      [],
      BOARD_TIMEOUT_MS,
    );
    return this.#expect(reply, "search.loaded");
  }

  /**
   * Saves every board whose entries changed, now, answering once they are written.
   */
  async save(): Promise<SearchSavedReply> {
    const reply = await this.#channel.call({ type: "search.save" }, [], BOARD_TIMEOUT_MS);
    return this.#expect(reply, "search.saved");
  }

  /**
   * Reads a board of `vault` from its history into the index: what changed since the version the
   * index read, or every block when it read none, with `only` those blocks too, and the board's
   * connectors (ADR-0149, ADR-0154). The bytes are copied to the worker, so the caller keeps its
   * own.
   */
  async board(
    vault: string,
    board: string,
    state: Uint8Array,
    only: readonly string[] | null = null,
  ): Promise<SearchIndexedReply> {
    const reply = await this.#channel.call(
      { type: "search.board", board, vault, state, only },
      [],
      BOARD_TIMEOUT_MS,
    );
    return this.#expect(reply, "search.indexed");
  }

  /**
   * Sets the blocks a change made or changed on `board`, and removes the ones it removed.
   */
  async blocks(
    board: string,
    set: readonly SearchBlock[],
    removed: readonly string[],
  ): Promise<SearchIndexedReply> {
    const reply = await this.#channel.call({ type: "search.blocks", board, set, removed });
    return this.#expect(reply, "search.indexed");
  }

  /**
   * Forgets every block of `board`: its entries saved first when they changed, or with `discard`
   * its saved entries removed, as for a board removed from its vault.
   */
  async forget(board: string, discard = false): Promise<SearchIndexedReply> {
    return this.#expect(
      await this.#channel.call({ type: "search.forget", board, discard }),
      "search.indexed",
    );
  }

  /**
   * The memory the worker's index holds now, for the benchmark that holds it to its budget.
   */
  async measure(): Promise<SearchMeasuredReply> {
    const reply = await this.#channel.call({ type: "search.measure" }, [], BOARD_TIMEOUT_MS);
    return this.#expect(reply, "search.measured");
  }

  /**
   * The blocks that point at `asset`, from the derived pointer table (ADR-0435).
   */
  async places(asset: string): Promise<SearchPlacesReply> {
    const reply = await this.#channel.call({ type: "search.places", asset });
    return this.#expect(reply, "search.places.answer");
  }

  /**
   * The title and the start of the text of `blocks` on `board`, read from its history `state` as
   * the index reads a block, so a result can show where its words are. With no `state` only the
   * blocks the worker still holds current words of are answered, and the rest are named in
   * `missing` (ADR-0501).
   */
  async describe(
    board: string,
    state: Uint8Array | null,
    blocks: readonly string[],
  ): Promise<SearchDescribeReply> {
    const reply = await this.#channel.call(
      {
        type: "search.describe",
        board,
        ...(state === null ? {} : { state }),
        blocks: [...blocks],
      },
      [],
      BOARD_TIMEOUT_MS,
    );
    return this.#expect(reply, "search.describe.answer");
  }

  /**
   * Which of `assets` need their entries read again: each named with the version it is at now, an
   * asset whose saved entries were read at another version, or have none, is answered (#1675).
   */
  async contentStale(
    vault: string,
    assets: readonly { readonly asset: string; readonly version: string }[],
  ): Promise<readonly string[]> {
    const reply = await this.#channel.call({
      type: "search.contentStale",
      vault,
      assets: [...assets],
    });
    return this.#expect(reply, "search.stale").assets;
  }

  /**
   * Sets and removes an asset's entries (#1675, ADR-0414 §8).
   */
  async content(
    request: Omit<SearchContentRequest, "type" | "id">,
  ): Promise<SearchContentIndexedReply> {
    const reply = await this.#channel.call({ type: "search.content", ...request });
    return this.#expect(reply, "search.contentIndexed");
  }

  /**
   * The blocks matching `query`, best first.
   */
  async query(query: string, options: SearchQueryOptions): Promise<SearchAnswerReply> {
    const reply = await this.#channel.call({ type: "search.query", query, ...options });
    return this.#expect(reply, "search.answer");
  }

  #expect<T extends SearchReply["type"]>(
    value: unknown,
    type: T,
  ): Extract<SearchReply, { type: T }> {
    const parsed = parseSearchReply(value);
    if (!parsed.ok) throw new ProtocolError(parsed.problem.code, parsed.problem.message);
    const reply = parsed.value;
    if (!isReplyOf(reply, type)) {
      throw new ProtocolError("invalid_message", `the search worker did not answer ${type}`);
    }
    return reply;
  }
}

/**
 * True when `reply` is the kind of reply named `type`.
 */
function isReplyOf<T extends SearchReply["type"]>(
  reply: SearchReply,
  type: T,
): reply is Extract<SearchReply, { type: T }> {
  return reply.type === type;
}
