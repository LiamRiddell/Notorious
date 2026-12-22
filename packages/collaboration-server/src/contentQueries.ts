/**
 * @module
 * The windows a content document's views read (ADR-0437, ADR-0406 §10, #1754), served beside the
 * document's actor. A view subscribes for its block with a window request, read as untrusted
 * input; the window query engine answers it, and every change to the document after that is sent
 * as a patch of the window's rows that changed, or as the whole window when its rows or total
 * moved. A subscription ends when its view closes it, when its block is removed or its board
 * closes (`closeBlock`), or when the document unloads (`dispose`). A live embed of content inside
 * content is one level deep: a deeper one, or one of the document inside itself, is refused as
 * `too_deep`, so the page draws a skeleton with an Open link and nothing loads in a loop.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page as ContentHost on the page
 *   participant Queries as ContentQueries
 *   participant Engine as ContentQueryEngine
 *   Page->>Queries: subscribe(viewer, request)
 *   Queries->>Engine: read(request), then answer(request)
 *   Engine-->>Queries: the window
 *   Queries-->>Page: window
 *   Engine-->>Queries: touched rows, after a change
 *   Queries-->>Page: patch, or the whole window
 *   Queries-->>Page: closed, when the block is removed
 * ```
 */
import {
  type ContentIndexCache,
  type ContentQueryAnswer,
  ContentQueryEngine,
  type ContentWindowMessage,
  type ContentWindowRequest,
} from "@notorious/model";
import { logFailure } from "@notorious/validation/errorReports";
import type { ContentActor } from "./contentActor.ts";

/**
 * Who a window is for: the block whose view reads it, on its board, and how deep inside other
 * content it is embedded (0 for a block on a board, 1 for a live embed inside content). `self`
 * marks an embed of the document inside itself.
 */
export interface ContentViewer {
  readonly board: string;
  readonly block: string;
  readonly depth?: number;
  readonly self?: boolean;
}

/**
 * What the windows are served with: the host's index cache, the document's name in it, and how
 * an index build slices its work.
 */
export interface ContentQueriesOptions {
  readonly cache?: ContentIndexCache;
  readonly name?: string;
  readonly sliceMs?: number;
  readonly pause?: () => Promise<void>;
}

/**
 * One live subscription.
 */
interface Subscription {
  readonly viewer: ContentViewer;
  readonly request: ContentWindowRequest;
  readonly listener: (message: ContentWindowMessage) => void;
  sequence: number;
  sent: Extract<ContentQueryAnswer, { ok: true }> | null;
  open: boolean;
}

/**
 * The deepest a live embed of content may be read.
 */
export const MAX_EMBED_DEPTH = 1;

/**
 * Whether two windows hold the same rows in the same places, under the same fields and columns.
 * The engine answers one columns list while the columns stand, so that list is compared by
 * identity; the fields are compared by value, at most a window's cap of them.
 */
function sameRows(
  left: Extract<ContentQueryAnswer, { ok: true }>,
  right: Extract<ContentQueryAnswer, { ok: true }>,
): boolean {
  if (left.total !== right.total || left.rows.length !== right.rows.length) return false;
  if (left.columns !== right.columns || left.fields.length !== right.fields.length) return false;
  if (!left.fields.every((field, index) => field === right.fields[index])) return false;
  return left.rows.every((row, index) => row.id === right.rows[index]?.id);
}

/**
 * The windows of one content document's views.
 */
export class ContentQueries {
  readonly #engine: ContentQueryEngine | null;
  readonly #actor: Pick<ContentActor, "readable">;
  readonly #subscriptions = new Set<Subscription>();
  #refreshQueued = false;
  #disposed = false;

  constructor(actor: ContentActor, options: ContentQueriesOptions = {}) {
    const joined = actor.joined;
    this.#actor = actor;
    this.#engine = joined === undefined
      ? null
      : new ContentQueryEngine(actor.document, joined.part, options);
    this.#engine?.onTouched(() => this.#queueRefresh());
  }

  /**
   * How many subscriptions are live.
   */
  get size(): number {
    return this.#subscriptions.size;
  }

  /**
   * Subscribes `viewer` to the window `request` asks for, answering the function that closes
   * it. A refusal is sent to `listener` as the only message: a request of no form or naming a
   * field the plugin does not declare, a type with no views, or an embed too deep.
   */
  subscribe(
    viewer: ContentViewer,
    request: unknown,
    listener: (message: ContentWindowMessage) => void,
  ): () => void {
    const depth = viewer.depth ?? 0;
    const engine = this.#engine;
    const refuse = (reason: Extract<ContentWindowMessage, { kind: "refused" }>["reason"]) => {
      this.#deliver(listener, { kind: "refused", reason });
      return () => {};
    };
    if (this.#disposed) return refuse("unreadable");
    // Content newer than this device reads (its floor or its own version) opens no window.
    if (!this.#actor.readable) return refuse("update_required");
    if (depth > MAX_EMBED_DEPTH || (depth > 0 && viewer.self === true)) return refuse("too_deep");
    if (engine === null || !engine.queryable) return refuse("no_query");
    const read = engine.read(request);
    if (!read.ok) return refuse(read.reason);
    const subscription: Subscription = {
      viewer,
      request: read.request,
      listener,
      sequence: 0,
      sent: null,
      open: true,
    };
    this.#subscriptions.add(subscription);
    void this.#answer(subscription);
    return () => this.#drop(subscription);
  }

  /**
   * Ends every subscription of `block` on `board`, as when the block is removed or the board
   * closes: each hears `closed` and receives nothing more, even a window still being worked out.
   */
  closeBlock(board: string, block?: string): void {
    for (const subscription of [...this.#subscriptions]) {
      const { viewer } = subscription;
      if (viewer.board !== board || (block !== undefined && viewer.block !== block)) continue;
      this.#drop(subscription);
      this.#deliver(subscription.listener, { kind: "closed" });
    }
  }

  /**
   * Ends every subscription with `update_required` once the document turned newer than this device
   * reads, as when the vault's floor rises or a newer device's change arrives: each view hears it
   * once and receives nothing more. Answers how many it ended.
   */
  recheck(): number {
    if (this.#actor.readable) return 0;
    const ended = [...this.#subscriptions];
    for (const subscription of ended) {
      this.#drop(subscription);
      this.#deliver(subscription.listener, { kind: "refused", reason: "update_required" });
    }
    return ended.length;
  }

  /**
   * Ends every subscription and stops hearing the document, as when it unloads.
   */
  dispose(): void {
    this.#disposed = true;
    for (const subscription of [...this.#subscriptions]) {
      this.#drop(subscription);
      this.#deliver(subscription.listener, { kind: "closed" });
    }
    this.#engine?.dispose();
  }

  /**
   * Takes a subscription out; nothing more reaches it.
   */
  #drop(subscription: Subscription): void {
    subscription.open = false;
    this.#subscriptions.delete(subscription);
  }

  /**
   * Works out a subscription's window, building the indexes it needs, and sends it unless the
   * subscription closed meanwhile.
   */
  async #answer(subscription: Subscription): Promise<void> {
    const engine = this.#engine;
    if (engine === null) return;
    let answer: ContentQueryAnswer;
    try {
      answer = await engine.answer(subscription.request);
    } catch (error) {
      logFailure(error, "board-worker");
      answer = { ok: false, reason: "unreadable" };
    }
    if (subscription.open) this.#send(subscription, answer);
  }

  /**
   * Sends `answer` to a subscription: the whole window when its rows moved, a patch of the rows
   * whose values changed, or nothing when nothing did.
   */
  #send(subscription: Subscription, answer: ContentQueryAnswer): void {
    // A refusal ends the answer; rows that moved send the window whole, under a new sequence; rows
    // that only changed their values send a patch under the sequence the page already holds.
    if (!answer.ok) {
      this.#deliver(subscription.listener, { kind: "refused", reason: answer.reason });
      return;
    }
    const sent = subscription.sent;
    subscription.sent = answer;
    const start = subscription.request.start;
    if (sent === null || !sameRows(sent, answer)) {
      subscription.sequence += 1;
      const window = {
        sequence: subscription.sequence,
        start,
        total: answer.total,
        fields: answer.fields,
        rows: answer.rows,
        ...(answer.columns === undefined ? {} : { columns: answer.columns }),
      };
      this.#deliver(subscription.listener, { kind: "window", window });
      return;
    }
    const rows = answer.rows
      .map((row, index) => ({ index, row }))
      .filter(({ row, index }) => {
        const before = sent.rows[index]?.values ?? [];
        return row.values.some((value, at) => value !== before[at]);
      });
    if (rows.length === 0) return;
    this.#deliver(subscription.listener, {
      kind: "patch",
      sequence: subscription.sequence,
      total: answer.total,
      rows,
    });
  }

  /**
   * Refreshes every subscription once after a batch of changes, in a microtask, so a change of
   * many keys sends one message per window.
   */
  #queueRefresh(): void {
    if (this.#refreshQueued) return;
    this.#refreshQueued = true;
    queueMicrotask(() => {
      this.#refreshQueued = false;
      const engine = this.#engine;
      // A change that made the document newer than this device reads ends its windows instead.
      if (engine === null || this.recheck() > 0) return;
      for (const subscription of [...this.#subscriptions]) {
        const answer = engine.answerNow(subscription.request);
        if (answer === null) void this.#answer(subscription);
        else this.#send(subscription, answer);
      }
    });
  }

  /**
   * Hands a message to a listener; one that throws is logged and never stops the others.
   */
  #deliver(listener: (message: ContentWindowMessage) => void, message: ContentWindowMessage): void {
    try {
      listener(message);
    } catch (error) {
      logFailure(error, "board-worker");
    }
  }
}
