/**
 * @module
 * The core's side of the history worker: one typed method per request, each reply read
 * through `parseReplayReply` before it is trusted. A seek answers null when a newer seek on
 * the same session replaced it.
 */
import {
  type AuthorFilter,
  parseReplayReply,
  type Playhead,
  ProtocolError,
  type Reactor,
  type ReplayArchive,
  type ReplayAuthorUndoneReply,
  type ReplayChangedReply,
  type ReplayComparedReply,
  type ReplayDiscardedReply,
  type ReplayFrameReply,
  type ReplayOpenedReply,
  type ReplayReply,
  type ReplayRestoredReply,
  type ReplayTimelineReply,
  type WorkerChannel,
  type WriterKind,
} from "@notorious/protocol";
import type { ChangedQuestion } from "./changedSince.ts";

/**
 * How long opening a session may take: reading a long history of a large board takes
 * seconds, in slices that keep the worker answering.
 */
export const OPEN_TIMEOUT_MS = 60_000;

/**
 * Talks to one history worker through its channel.
 */
export class ReplayClient {
  readonly #channel: WorkerChannel;

  constructor(channel: WorkerChannel) {
    this.#channel = channel;
  }

  /**
   * Opens a session on a copy of a board's history, with a thinned board's archive when it has
   * one. The bytes are copied to the worker, so the caller keeps its own.
   */
  async open(
    session: string,
    board: string,
    state: Uint8Array,
    archive: ReplayArchive = [],
  ): Promise<ReplayOpenedReply> {
    const message = archive.length === 0
      ? { type: "replay.open", session, board, state }
      : { type: "replay.open", session, board, state, archive };
    return this.#expect(await this.#channel.call(message, [], OPEN_TIMEOUT_MS), "replay.opened");
  }

  /**
   * A page of the timeline, only `author`'s changes when given and only `thread`'s when given.
   */
  async timeline(
    session: string,
    from: number,
    limit: number,
    author: AuthorFilter | null = null,
    thread: string | null = null,
  ): Promise<ReplayTimelineReply> {
    const message = { type: "replay.timeline", session, from, limit, author, thread };
    return this.#expect(await this.#channel.call(message), "replay.timeline");
  }

  /**
   * Moves the playhead: the frame, or null when a newer seek replaced this one. With `full`
   * the frame is the whole board rather than what differs from the last frame.
   */
  async seek(session: string, at: Playhead, full = false): Promise<ReplayFrameReply | null> {
    const message = { type: "replay.seek", session, at, full };
    const reply = this.#read(await this.#channel.call(message));
    if (reply.type === "replay.superseded") return null;
    return this.#expect(reply, "replay.frame");
  }

  /**
   * How the board differs between two playheads.
   */
  async compare(session: string, from: Playhead, to: Playhead): Promise<ReplayComparedReply> {
    const message = { type: "replay.compare", session, from, to };
    return this.#expect(await this.#channel.call(message), "replay.compared");
  }

  /**
   * How to take a thread's work back off the session's board: the commands to run, and what
   * they put back and keep, leaving out each picture named in `gone`. Planning reads the whole
   * history, so it may take as long as opening did.
   */
  async discard(
    session: string,
    thread: string,
    self: Reactor | null = null,
    gone: readonly string[] = [],
  ): Promise<ReplayDiscardedReply> {
    const message = {
      type: "replay.discard",
      session,
      thread,
      ...(self === null ? {} : { self }),
      ...(gone.length === 0 ? {} : { gonePictures: [...gone] }),
    };
    const reply = await this.#channel.call(message, [], OPEN_TIMEOUT_MS);
    return this.#expect(reply, "replay.discarded");
  }

  /**
   * How to put the session's board back as it was at `at`: the commands to run, and what they
   * add, change and remove, leaving out each picture named in `gone`. Planning reads the whole
   * history, so it may take as long as opening did.
   */
  async restore(
    session: string,
    at: Playhead,
    self: Reactor | null = null,
    gone: readonly string[] = [],
  ): Promise<ReplayRestoredReply> {
    const message = {
      type: "replay.restore",
      session,
      at,
      ...(self === null ? {} : { self }),
      ...(gone.length === 0 ? {} : { gonePictures: [...gone] }),
    };
    const reply = await this.#channel.call(message, [], OPEN_TIMEOUT_MS);
    return this.#expect(reply, "replay.restored");
  }

  /**
   * How to take `author`'s changes on the session's board since `since` (ms since 1970) back off
   * it: the commands to run, and the counts for the preview, leaving out each picture named in
   * `gone`. Planning reads the whole history, so it may take as long as opening did.
   */
  async undoAuthor(
    session: string,
    author: { readonly kind: WriterKind; readonly name: string },
    since: number,
    self: Reactor | null = null,
    thread: string | null = null,
    gone: readonly string[] = [],
  ): Promise<ReplayAuthorUndoneReply> {
    const message = {
      type: "replay.undoAuthor",
      session,
      author,
      since,
      ...(thread === null ? {} : { thread }),
      ...(self === null ? {} : { self }),
      ...(gone.length === 0 ? {} : { gonePictures: [...gone] }),
    };
    const reply = await this.#channel.call(message, [], OPEN_TIMEOUT_MS);
    return this.#expect(reply, "replay.authorUndone");
  }

  /**
   * What others changed since a point on the board in `state`, with no session: one page, or
   * `unknown` or `older` for a point the board cannot answer. The bytes are copied to the
   * worker, so the caller keeps its own.
   */
  async changed(
    state: Uint8Array,
    question: ChangedQuestion,
  ): Promise<ReplayChangedReply["answer"]> {
    const message = { type: "replay.changed", state, ...question };
    const reply = await this.#channel.call(message, [], OPEN_TIMEOUT_MS);
    return this.#expect(reply, "replay.changed").answer;
  }

  /**
   * Closes a session. Closing one that is not open is not an error.
   */
  async close(session: string): Promise<void> {
    this.#expect(await this.#channel.call({ type: "replay.close", session }), "replay.closed");
  }

  #read(value: unknown): ReplayReply {
    const parsed = parseReplayReply(value);
    if (!parsed.ok) throw new ProtocolError(parsed.problem.code, parsed.problem.message);
    return parsed.value;
  }

  #expect<T extends ReplayReply["type"]>(
    value: unknown,
    type: T,
  ): Extract<ReplayReply, { type: T }> {
    const reply = this.#read(value);
    if (!isReplyOf(reply, type)) {
      throw new ProtocolError("invalid_message", `the history worker did not answer ${type}`);
    }
    return reply;
  }
}

/**
 * True when `reply` is the kind of reply named `type`.
 */
function isReplyOf<T extends ReplayReply["type"]>(
  reply: ReplayReply,
  type: T,
): reply is Extract<ReplayReply, { type: T }> {
  return reply.type === type;
}
