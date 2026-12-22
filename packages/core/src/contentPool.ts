/**
 * @module
 * The content worker pool (ADR-0436, ADR-0414 §3, #1666): content actors run in workers of their
 * own, never in a board worker, sharded by document id, so a query or a step on a dataset never
 * stalls a board's keystrokes, and a document shown on two boards has one actor and one live copy.
 * The pool counts which boards hold each document: the first board to show it opens it on its
 * worker, the rest join it, and the last to let it go closes it. A board that closes revokes every
 * edit token granted on its behalf, so a token is never used after its board let go.
 *
 * A worker that fails is restarted, by its supervisor when one watches, and the core is told which
 * documents it held and for which boards: each opens again from the vault worker, which has every
 * change the failed worker had kept before it stopped, since a writer is answered only once the
 * vault worker keeps its edit (ADR-0317). Tokens of a failed worker are gone with it; a board asks
 * again. Each worker keeps the board worker's fence: no file, network or native access.
 *
 * ```mermaid
 * flowchart LR
 *   A["board A"] -->|"open, grant"| POOL["Content pool"]
 *   B["board B"] -->|"open (joins), grant"| POOL
 *   POOL -->|"by document id"| W1["Content worker 1<br/>one actor per document"]
 *   POOL --> W2["Content worker 2"]
 *   W1 -.->|"fails"| POOL
 *   POOL -.->|"restarted; these documents, for these boards"| CORE["Core"]
 * ```
 */
import {
  CONTENT_WORKER_URL,
  ContentTokenRefused,
  type ContentWriter,
} from "@notorious/collaboration-server";
import { ContentEditError, type ContentRefusalReason } from "@notorious/model";
import { ProtocolError } from "@notorious/protocol";
import { GROUP_VERSION, type GroupLink } from "@notorious/protocol/documentGroup";
import { CONTENT_WINDOW_MESSAGE, type ContentWindowMessage } from "@notorious/plugins";
import {
  boolean,
  bytes,
  check,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  ownField,
  type Schema,
  text,
  union,
} from "@notorious/validation";
import { ArgumentError, InvalidOperationError } from "@notorious/validation/errors";
import { logFailure } from "./failureLog.ts";
import { type ContentSearchEntries, readSearchEntries } from "./contentSearchEntries.ts";
import { boardPoolSize, workerFor } from "./boardPool.ts";
import { type RunningThread, startThread, type ThreadSpecification } from "./threads.ts";
import type { Supervisor } from "./supervisor.ts";

/**
 * A document whose content worker is restarting or stopped: refused by name, the board shows the
 * block's content as it last read it until the document opens again.
 */
export class ContentUnavailable extends InvalidOperationError {
  constructor(document: string) {
    super({
      code: "content.unavailable",
      message: `This block's content is reopening. Try again in a moment (${
        document.slice(0, 26)
      }).`,
      part: "content-worker",
      context: { document: document.slice(0, 26) },
    });
    this.name = "ContentUnavailable";
  }
}

/**
 * The content worker as the thread layout specifies it: no folder, host, variable or library,
 * the same fence as a board worker.
 */
export const CONTENT_THREAD: ThreadSpecification = {
  role: "content",
  module: CONTENT_WORKER_URL,
  access: () => ({ read: [], write: [] }),
};

/**
 * Starts one content worker inside its fence.
 */
export type ContentWorkerStarter = () => Promise<RunningThread>;

/**
 * Starts the content worker as the thread layout specifies it; the app's composed entry, when it
 * gave one, is what loads (`workerEntries.ts`).
 */
export function startContentWorker(): Promise<RunningThread> {
  // The content worker reads and writes nothing, so the paths it is given are never used.
  return startThread(CONTENT_THREAD, { vault: ".", searchIndex: "." });
}

/**
 * The most content workers the pool starts, however many cores the machine has.
 */
export const MAX_CONTENT_WORKERS = 2;

/**
 * How long a content worker has to answer an open, a close or an edit.
 */
const CONTENT_CALL_MS = 30_000;

/**
 * What opening a document on its worker needs.
 */
export interface ContentOpenRequest {
  readonly document: string;
  readonly type: string;
  readonly state: Uint8Array;
  readonly installed: number;
  readonly floor: number;
  /**
   * Whether the floor's window is open (ADR-0408 §4); closed when not given.
   */
  readonly window?: boolean;
  /**
   * The version the document's chunks hold, as the vault worker loaded it; the state's own when
   * not given.
   */
  readonly saved?: Uint8Array | null;
  /**
   * The port its changes go out on, to the vault worker. A board that joins a document already
   * open hands none.
   */
  readonly changes?: MessagePort;
}

/**
 * What an edit or an undo through the pool answered: how many edits it made, or why not.
 */
export type ContentAnswer =
  | { readonly ok: true; readonly edits: number; readonly frontiers?: readonly string[] }
  | { readonly ok: false; readonly error: ContentEditError | ContentTokenRefused };

/**
 * A document a failed worker held, and the boards that held it.
 */
export interface LostDocument {
  readonly document: string;
  readonly boards: readonly string[];
}

const REFUSAL_REASONS: readonly ContentRefusalReason[] = [
  "not_owner",
  "header_field",
  "undeclared_root",
  "wrong_root",
  "outside_schema",
  "not_plain",
  "bad_edit",
  "too_many",
  "too_large",
  "missing_item",
  "newer_document",
  "across_update",
  "plan_failed",
  "update_required",
];

/**
 * A whole count in a worker's answer.
 */
const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A content worker's answer to an edit or an undo, read before it is trusted.
 */
const EDITED = union([
  object({
    type: literal("content.edited"),
    id: COUNT,
    ok: literal(true),
    edits: COUNT,
    frontiers: optional(GROUP_VERSION),
  }),
  object({
    type: literal("content.edited"),
    id: COUNT,
    ok: literal(false),
    reason: oneOf(["token", ...REFUSAL_REASONS]),
    message: text({ max: 2_000 }),
  }),
]);

/**
 * A worker's answer to a save: whether every edit is in a written chunk.
 */
const SAVED = object({ type: literal("content.saved"), id: COUNT, saved: boolean() });

const GRANTED = object({
  type: literal("content.granted"),
  id: COUNT,
  token: text({ min: 32, max: 32 }),
});

/**
 * A worker's count of what its documents decoded.
 */
const MEMORY = object({
  type: literal("content.memory"),
  id: COUNT,
  documents: list(object({ document: text({ max: 26 }), bytes: COUNT }), { max: 4_096 }),
  highWater: nullable(COUNT),
});

/**
 * The least WebAssembly high water a worker is recycled at: below it a fresh worker gives back
 * too little to be worth reopening its documents.
 */
export const RECYCLE_FLOOR_BYTES = 64 * 1024 * 1024;

/**
 * How many times what a worker's documents decoded its high water must reach before it is
 * recycled (ADR-0414 §5): memory never shrinks, so a worker that once held far more than it holds
 * now keeps that memory until it is started again.
 */
export const RECYCLE_RATIO = 2;

const OPENED = object({
  type: literal("content.opened"),
  id: COUNT,
  document: text({ max: 26 }),
  version: bytes({ max: 1_000_000 }),
});

/**
 * A content worker's notice of a window message (ADR-0437), read before it is handed on.
 */
const WINDOW_NOTICE = object({
  type: literal("content.window"),
  subscription: COUNT,
  message: CONTENT_WINDOW_MESSAGE,
});

/**
 * A block view a window is for: its board, which must hold the document, the block, and how deep
 * inside other content it is embedded.
 */
export interface ContentWindowViewer {
  readonly board: string;
  readonly document: string;
  readonly block: string;
  readonly depth?: number;
  readonly self?: boolean;
}

/**
 * One live window subscription through the pool.
 */
interface WindowRoute {
  readonly document: string;
  readonly listener: (message: ContentWindowMessage) => void;
}

/**
 * One worker of the pool and the documents open on it, with the boards that hold each.
 */
interface Slot {
  thread: RunningThread;
  readonly holders: Map<string, Set<string>>;
  restarting: Promise<void> | null;
  report?: () => void;
  stopped: boolean;
}

/**
 * Reads a worker's answer through `schema`, or throws that the worker answered wrongly, which the
 * caller hears as the call failing.
 */
function readAnswer<Value>(schema: Schema<Value>, reply: unknown, what: string): Value {
  const read = check(schema, reply, what);
  if (!read.ok) {
    throw new ProtocolError("invalid_message", `a content worker answered ${what} wrongly`);
  }
  return read.value;
}

/**
 * A worker's answer to an edit, as the pool answers it.
 */
function answerOf(reply: unknown): ContentAnswer {
  const answer = readAnswer(EDITED, reply, "an edit");
  if (answer.ok) {
    const { edits, frontiers } = answer;
    return frontiers === undefined ? { ok: true, edits } : { ok: true, edits, frontiers };
  }
  if (answer.reason === "token") {
    return { ok: false, error: new ContentTokenRefused(answer.message) };
  }
  return { ok: false, error: new ContentEditError(answer.reason, answer.message) };
}

/**
 * What a worker's documents decoded, in all.
 */
function decodedOf(answer: { readonly documents: readonly { readonly bytes: number }[] }): number {
  return answer.documents.reduce((sum, { bytes }) => sum + bytes, 0);
}

/**
 * Whether a worker's high water is worth giving back: known, at the floor or past it, and at least the
 * ratio times what its documents decoded.
 */
export function wasteful(
  highWater: number | null,
  decoded: number,
  floor: number = RECYCLE_FLOOR_BYTES,
): boolean {
  return highWater !== null && highWater >= floor &&
    highWater >= RECYCLE_RATIO * decoded;
}

/**
 * The documents a slot held, with their boards, as the listeners are told them.
 */
function heldBy(slot: Slot): LostDocument[] {
  return [...slot.holders].map(([document, boards]) => ({ document, boards: [...boards] }));
}

/**
 * The pool of content workers.
 */
export class ContentPool {
  readonly #slots: Slot[];
  readonly #start: ContentWorkerStarter;
  readonly #lostListeners = new Set<(lost: readonly LostDocument[]) => void>();
  readonly #entriesListeners = new Set<(entries: ContentSearchEntries) => void>();
  /**
   * This device's replica id, sent with every document opened so its changes carry its tag and its
   * chunks hold only its own (ADR-0404 §4, #1750); null until the core says.
   */
  #writer: string | null = null;
  readonly #windows = new Map<number, WindowRoute>();
  #nextWindow = 1;
  #closed = false;

  private constructor(threads: readonly RunningThread[], start: ContentWorkerStarter) {
    this.#start = start;
    this.#slots = threads.map((thread) => ({
      thread,
      holders: new Map<string, Set<string>>(),
      restarting: null,
      stopped: false,
    }));
    this.#slots.forEach((slot) => this.#watch(slot));
  }

  /**
   * Starts `size` content workers, by default sized to this machine (`contentPoolSize`).
   */
  static async start(
    size: number = contentPoolSize(navigator.hardwareConcurrency),
    start: ContentWorkerStarter = startContentWorker,
  ): Promise<ContentPool> {
    if (!Number.isSafeInteger(size) || size < 1) {
      throw new ArgumentError({ code: "worker.setup", message: "a pool has at least one worker" });
    }
    const results = await Promise.allSettled(Array.from({ length: size }, () => start()));
    const threads = results.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : []
    );
    const failed = results.find((result) => result.status === "rejected");
    if (failed !== undefined && failed.status === "rejected") {
      threads.forEach((thread) => thread.channel.close());
      throw failed.reason;
    }
    return new ContentPool(threads, start);
  }

  /**
   * How many content workers the pool runs.
   */
  get size(): number {
    return this.#slots.length;
  }

  /**
   * Names this device's replica id as the writer of every document opened from now on, as the
   * board pool names it for boards.
   */
  useWriter(replica: string): void {
    this.#writer = replica;
  }

  /**
   * The worker a document is placed on: the same stable hash a board's is placed by.
   */
  workerOf(document: string): number {
    return workerFor(document, this.#slots.length);
  }

  /**
   * The boards that hold a document; none while it is not open.
   */
  holdersOf(document: string): readonly string[] {
    return [...(this.#slotOf(document).holders.get(document) ?? [])];
  }

  /**
   * Tells `listener` the documents a failed worker held, with their boards, once it has been
   * restarted, so each opens again from the vault. Answers how to stop.
   */
  onLost(listener: (lost: readonly LostDocument[]) => void): () => void {
    this.#lostListeners.add(listener);
    return () => this.#lostListeners.delete(listener);
  }

  /**
   * Hears each hosted document's search entries, as its worker reads them when it opens and after
   * its edits (#1675). Answers how to stop.
   */
  onSearchEntries(listener: (entries: ContentSearchEntries) => void): () => void {
    this.#entriesListeners.add(listener);
    return () => this.#entriesListeners.delete(listener);
  }

  /**
   * Opens a document for `board`: the first board opens it on its worker, from its state, with
   * the port its changes go out on; a board that joins one already open adds itself, and the
   * port it handed, unused, is closed. Answers whether this call opened it.
   */
  async open(board: string, request: ContentOpenRequest): Promise<boolean> {
    const slot = await this.#ready(request.document);
    const holders = slot.holders.get(request.document);
    if (holders !== undefined) {
      holders.add(board);
      request.changes?.close();
      return false;
    }
    // Held from the start, so a board that joins while the open is on its way joins this one.
    const opening = new Set<string>([board]);
    slot.holders.set(request.document, opening);
    const message = {
      type: "content.open",
      document: request.document,
      contentType: request.type,
      state: request.state,
      installed: request.installed,
      floor: request.floor,
      window: request.window ?? false,
      saved: request.saved ?? null,
      writer: this.#writer,
    };
    const ports = request.changes === undefined ? [] : [request.changes];
    try {
      readAnswer(OPENED, await this.#call(request.document, message, ports), "an open");
    } catch (error) {
      if (slot.holders.get(request.document) === opening) slot.holders.delete(request.document);
      throw error;
    }
    return true;
  }

  /**
   * An edit token for `writer` on `document`, on behalf of `board`, which must hold it, for
   * editing `block` when one is named (`contentEditing.ts` takes the block's editing lease first).
   */
  async grant(
    document: string,
    board: string,
    writer: ContentWriter,
    block: string | null = null,
  ): Promise<string> {
    const slot = await this.#ready(document);
    if (slot.holders.get(document)?.has(board) !== true) {
      throw new ContentTokenRefused("a board that does not show this document has no token for it");
    }
    const message = {
      type: "content.grant",
      document,
      board,
      writer: writer.id,
      agent: writer.agent,
      block,
    };
    return readAnswer(GRANTED, await this.#call(document, message), "a grant").token;
  }

  /**
   * Revokes the tokens granted for editing `block` on `board`, as that editing ends.
   */
  async revokeEditing(document: string, board: string, block: string): Promise<void> {
    await this.#call(document, { type: "content.revoke", board, block });
  }

  /**
   * Applies `edits` as the `planner` plugin's plan, for the writer `token` names; answers once
   * the vault worker keeps the change. With `link`, as the content half of a command that
   * writes several documents (ADR-0404 §5): the answer carries the document's frontiers after it.
   */
  async edit(
    token: string,
    document: string,
    planner: string | null,
    edits: unknown,
    link: GroupLink | null = null,
  ): Promise<ContentAnswer> {
    const message = {
      type: "content.edit",
      token,
      document,
      planner,
      edits,
      ...(link === null ? {} : { link }),
    };
    return answerOf(await this.#call(document, message));
  }

  /**
   * Runs the `planner` plugin's plan `plan` on `document` for the writer `token` names, inside the
   * document's actor (#1668): the plan reads the document as it is and answers the edits that
   * make the change, which the edit set checks. Answers once the vault worker keeps the change.
   * With `step`, the plan is one undo step with the writer's latest plan of the same step.
   */
  async run(
    token: string,
    document: string,
    planner: string | null,
    plan: string,
    input: unknown,
    step: string | null = null,
  ): Promise<ContentAnswer> {
    const message = {
      type: "content.run",
      token,
      document,
      planner,
      plan,
      input,
      ...(step === null ? {} : { step }),
    };
    return answerOf(await this.#call(document, message));
  }

  /**
   * Undoes the writer's half of `group` on `document`: a grouped command's undo, or its rollback.
   */
  async undoGroup(token: string, document: string, group: string): Promise<ContentAnswer> {
    const message = { type: "content.undo.group", token, document, group };
    return answerOf(await this.#call(document, message));
  }

  /**
   * Makes the writer's undone half of `group` on `document` again: a grouped command's redo.
   */
  async redoGroup(token: string, document: string, group: string): Promise<ContentAnswer> {
    const message = { type: "content.redo.group", token, document, group };
    return answerOf(await this.#call(document, message));
  }

  /**
   * Saves `document`'s edits now; answers whether every one is in a chunk on disk, which a
   * group's index half waits for (ADR-0404 §5).
   */
  async save(document: string): Promise<boolean> {
    const reply = await this.#call(document, { type: "content.save", document });
    return readAnswer(SAVED, reply, "a save").saved;
  }

  /**
   * Undoes the last plan of the writer `token` names on `document`.
   */
  async undo(token: string, document: string): Promise<ContentAnswer> {
    const message = { type: "content.undo", token, document };
    return answerOf(await this.#call(document, message));
  }

  /**
   * Tells the worker of `document` the vault's floor for its plugin now (ADR-0408), and whether its
   * window is open, closed when not given.
   */
  async setFloor(document: string, floor: number, window = false): Promise<void> {
    await this.#call(document, { type: "content.floor", document, floor, window });
  }

  /**
   * Gives an open document a new vault worker's port, after the last one failed, with the state
   * that worker loaded; the content worker sends it every change past that state.
   */
  async reattach(document: string, changes: MessagePort, state: Uint8Array): Promise<void> {
    const slot = await this.#ready(document);
    if (!slot.holders.has(document)) return;
    await this.#call(document, { type: "content.reattach", document, state }, [changes]);
  }

  /**
   * Subscribes a block view to a window of `viewer.document` (ADR-0437): the request goes to the
   * document's worker, read there as untrusted, and every window, patch, refusal and close comes
   * back to `listener`, read here through its schema first. A board that does not hold the
   * document, or a worker that is down, hears `unreadable`; a worker that restarts ends every
   * window it served with `closed`, so the view subscribes again. Answers how to close it.
   */
  window(
    viewer: ContentWindowViewer,
    request: unknown,
    listener: (message: ContentWindowMessage) => void,
  ): () => void {
    const subscription = this.#nextWindow++;
    this.#windows.set(subscription, { document: viewer.document, listener });
    void this.#ready(viewer.document).then((slot) => {
      if (!this.#windows.has(subscription)) return;
      if (slot.holders.get(viewer.document)?.has(viewer.board) !== true) {
        this.#tellWindow(subscription, { kind: "refused", reason: "unreadable" });
        return;
      }
      slot.thread.channel.post({
        type: "content.window.subscribe",
        subscription,
        document: viewer.document,
        board: viewer.board,
        block: viewer.block,
        depth: viewer.depth ?? 0,
        self: viewer.self ?? false,
        request,
      });
    }).catch((error: unknown) => {
      if (!(error instanceof ContentUnavailable || error instanceof ProtocolError)) {
        logFailure(error, "core");
      }
      this.#tellWindow(subscription, { kind: "refused", reason: "unreadable" });
    });
    return () => this.#closeWindow(subscription);
  }

  /**
   * Ends one window subscription, telling its worker when it is still running.
   */
  #closeWindow(subscription: number): void {
    const route = this.#windows.get(subscription);
    if (route === undefined) return;
    this.#windows.delete(subscription);
    const channel = this.#slotOf(route.document).thread.channel;
    if (channel.closed) return;
    try {
      channel.post({ type: "content.window.close", subscription });
    } catch (error) {
      // The worker stopped between the check and the post: its windows end with it.
      if (!(error instanceof ProtocolError)) throw error;
    }
  }

  /**
   * Hands a window message to its subscription; a refusal or a close ends it, and a listener
   * that throws is logged.
   */
  #tellWindow(subscription: number, message: ContentWindowMessage): void {
    const route = this.#windows.get(subscription);
    if (route === undefined) return;
    if (message.kind === "refused" || message.kind === "closed") this.#windows.delete(subscription);
    try {
      route.listener(message);
    } catch (error) {
      logFailure(error, "core");
    }
  }

  /**
   * A notice a worker posted: a window message, read through its schema, one that does not read
   * logged and dropped. Notices of other kinds are the channel's.
   */
  #notice(data: unknown): void {
    if (ownField(data, "type") === "content.searchEntries") return this.#entries(data);
    if (ownField(data, "type") !== "content.window") return;
    const read = check(WINDOW_NOTICE, data, "a window notice");
    if (!read.ok) {
      logFailure(
        new ProtocolError("invalid_message", "a content worker posted a notice of no form"),
        "core",
      );
      return;
    }
    this.#tellWindow(read.value.subscription, read.value.message);
  }

  /**
   * A document's search entries a worker posted, handed to each listener; a notice that does not
   * read, or a listener that throws, is logged, and the rest still hear it.
   */
  #entries(data: unknown): void {
    const read = readSearchEntries(data);
    if (read === null) {
      logFailure(
        new ProtocolError("invalid_message", "a content worker posted search entries of no form"),
        "core",
      );
      return;
    }
    for (const listener of this.#entriesListeners) {
      try {
        listener(read);
      } catch (error) {
        logFailure(error, "core");
      }
    }
  }

  /**
   * Ends with `closed` every window the worker in `slot` served.
   */
  #endWindowsOf(slot: Slot): void {
    for (const [subscription, route] of [...this.#windows]) {
      if (this.#slotOf(route.document) === slot) this.#tellWindow(subscription, { kind: "closed" });
    }
  }

  /**
   * Lets `board` go of every document it held, as the board closes: every token granted on its
   * behalf is revoked, and a document no board holds any more is closed, its last changes and the
   * end marker on their way to the vault worker. A worker that does not answer is the
   * supervisor's to restart; it is logged, and the others still let go.
   */
  async release(board: string): Promise<void> {
    await Promise.all(this.#slots.map(async (slot) => {
      await slot.restarting;
      if (slot.stopped || this.#closed) return;
      const emptied: string[] = [];
      for (const [document, holders] of slot.holders) {
        if (holders.delete(board) && holders.size === 0) emptied.push(document);
      }
      for (const document of emptied) slot.holders.delete(document);
      const channel = slot.thread.channel;
      try {
        await channel.call({ type: "content.revoke", board, block: null }, [], CONTENT_CALL_MS);
        await Promise.all(
          emptied.map((document) =>
            channel.call({ type: "content.close", document }, [], CONTENT_CALL_MS)
          ),
        );
      } catch (error) {
        logFailure(error, "core");
      }
    }));
  }

  /**
   * What each open document has decoded, in bytes, as its worker counts it (#1667). A worker
   * that does not answer is left out and logged; it is the supervisor's to restart.
   */
  async decoded(): Promise<{ readonly document: string; readonly bytes: number }[]> {
    const answers = await Promise.all(this.#slots.map((slot) => this.#memoryOf(slot)));
    return answers.flatMap((answer) => answer?.documents ?? []);
  }

  /**
   * Each running worker's WebAssembly high water and what its documents decoded, in bytes; null
   * for a high water the worker could not read.
   */
  async memory(): Promise<{ readonly highWater: number | null; readonly decoded: number }[]> {
    const answers = await Promise.all(this.#slots.map((slot) => this.#memoryOf(slot)));
    return answers.flatMap((answer) =>
      answer === null ? [] : [{ highWater: answer.highWater, decoded: decodedOf(answer) }]
    );
  }

  /**
   * Starts again each worker that is idle (no window of its documents is open) and whose high
   * water is at least `RECYCLE_RATIO` times what its documents decoded and at least
   * `floor`, `RECYCLE_FLOOR_BYTES` unless a test names its own (ADR-0414 §5, #1667). Its documents are saved first, then reopen from
   * the vault for the boards that held them, as after a failure. Answers how many were recycled.
   */
  async recycleIdle(floor: number = RECYCLE_FLOOR_BYTES): Promise<number> {
    let recycled = 0;
    for (const slot of this.#slots) {
      if (!this.#idle(slot)) continue;
      const answer = await this.#memoryOf(slot);
      if (answer === null || !wasteful(answer.highWater, decodedOf(answer), floor)) continue;
      // A document whose save is not confirmed keeps its worker: its journal holds it, but a
      // recycle is never worth a reopen from the journal alone.
      const saved = await Promise.all(
        [...slot.holders.keys()].map((document) => this.save(document)),
      );
      if (!saved.every(Boolean) || !this.#idle(slot)) continue;
      await this.#restart(slot);
      recycled += 1;
    }
    return recycled;
  }

  /**
   * Whether a slot is running and no window of a document on it is open.
   */
  #idle(slot: Slot): boolean {
    if (slot.stopped || slot.restarting !== null || this.#closed || slot.thread.channel.closed) {
      return false;
    }
    return ![...this.#windows.values()].some((route) => slot.holders.has(route.document));
  }

  /**
   * A running worker's memory answer, or null when it is down or answers wrongly (logged).
   */
  async #memoryOf(slot: Slot) {
    if (slot.stopped || this.#closed || slot.thread.channel.closed) return null;
    try {
      const reply = await slot.thread.channel.call({ type: "content.memory" }, [], CONTENT_CALL_MS);
      return readAnswer(MEMORY, reply, "a memory count");
    } catch (error) {
      logFailure(error, "core");
      return null;
    }
  }

  /**
   * Unloads `document` from its worker for every board that holds it, to keep the content within
   * its budget (#1667): its last changes and the end marker go to the vault worker, and the boards
   * are told, as for a document a failed worker held, so their next view opens it again from the
   * vault.
   */
  async unload(document: string): Promise<boolean> {
    const slot = await this.#ready(document);
    const holders = slot.holders.get(document);
    if (holders === undefined) return true;
    slot.holders.delete(document);
    await this.#call(document, { type: "content.close", document });
    this.#tellLost([{ document, boards: [...holders] }]);
    return true;
  }

  /**
   * Hands every worker to a supervisor, which pings it, restarts it when it fails and stops it
   * when it keeps failing.
   */
  supervise(supervisor: Supervisor): void {
    this.#slots.forEach((slot, index) => {
      slot.report = supervisor.watch({
        name: `content worker ${index + 1}`,
        vitals: () => slot.thread.channel.vitals(),
        ping: async (timeoutMs) => {
          const thread = slot.thread;
          await thread.channel.alive(timeoutMs).catch((error: unknown) => {
            // A ping to a worker replaced meanwhile says nothing about the one running now.
            if (slot.thread === thread && slot.restarting === null) throw error;
            return null;
          });
        },
        restart: async () => {
          await this.#restart(slot);
        },
        stop: () => this.#stop(slot),
      });
    });
  }

  /**
   * Stops the worker hosting `document` at once, as a crash would, and starts it again; answers
   * the documents it held. The fault-injection tests use it.
   */
  async crashWorkerOf(document: string): Promise<readonly LostDocument[]> {
    const slot = this.#slotOf(document);
    slot.thread.channel.close();
    return await this.#restart(slot);
  }

  /**
   * Ends the worker hosting `document` as its own failure would, and answers at once: its
   * supervisor is told, or without one it is started again. The fault-injection tests use it.
   */
  failWorkerOf(document: string): void {
    const slot = this.#slotOf(document);
    if (this.#closed || slot.stopped || slot.restarting !== null) return;
    if (slot.thread.channel.closed) return;
    slot.thread.channel.close();
    this.#failed(slot);
  }

  /**
   * Stops every worker. Their last batches are already on their way to the vault worker.
   */
  close(): void {
    this.#closed = true;
    for (const slot of this.#slots) slot.thread.channel.close();
  }

  /**
   * The slot of `document` once it is running, or the refusal while its worker is stopped.
   */
  async #ready(document: string): Promise<Slot> {
    const slot = this.#slotOf(document);
    await slot.restarting;
    if (slot.stopped || this.#closed || slot.thread.channel.closed) {
      throw new ContentUnavailable(document);
    }
    return slot;
  }

  /**
   * Sends one message about `document` to its worker and answers the reply. A worker that stops
   * before it answers is heard as the document being unavailable, by name: the caller was never
   * told its edit was done, so nothing it was told is lost.
   */
  async #call(
    document: string,
    message: Readonly<Record<string, unknown>> & { readonly type: string },
    ports: readonly Transferable[] = [],
  ): Promise<Readonly<Record<string, unknown>>> {
    const slot = await this.#ready(document);
    try {
      return await slot.thread.channel.call(message, ports, CONTENT_CALL_MS);
    } catch (error) {
      if (error instanceof ProtocolError && error.reason === "closed") {
        throw new ContentUnavailable(document);
      }
      throw error;
    }
  }

  #slotOf(document: string): Slot {
    const slot = this.#slots[workerFor(document, this.#slots.length)];
    if (slot === undefined) {
      throw new ArgumentError({ code: "worker.setup", message: "the content pool has no workers" });
    }
    return slot;
  }

  /**
   * Hears a worker fail on its own.
   */
  #watch(slot: Slot): void {
    const thread = slot.thread;
    thread.channel.onNotice((data) => {
      if (slot.thread === thread) this.#notice(data);
    });
    thread.channel.onFailure(() => {
      if (this.#closed || slot.thread !== thread) return;
      this.#failed(slot);
    });
  }

  /**
   * A worker that failed: its supervisor decides when, and whether, to restart it; without one,
   * it is restarted at once.
   */
  #failed(slot: Slot): void {
    if (slot.report !== undefined) slot.report();
    else void this.#restart(slot).catch((error: unknown) => logFailure(error));
  }

  /**
   * Starts a fresh worker in a slot and tells the listeners the documents the old one held.
   */
  async #restart(slot: Slot): Promise<readonly LostDocument[]> {
    if (slot.restarting !== null) await slot.restarting;
    const lost = heldBy(slot);
    slot.holders.clear();
    slot.thread.channel.close();
    this.#endWindowsOf(slot);
    let done = () => {};
    slot.restarting = new Promise<void>((resolve) => (done = resolve));
    try {
      slot.thread = await this.#start();
      this.#watch(slot);
    } finally {
      slot.restarting = null;
      done();
    }
    this.#tellLost(lost);
    return lost;
  }

  /**
   * Stops a worker for good after it failed too often; its documents are lost until reopened.
   */
  #stop(slot: Slot): void {
    slot.stopped = true;
    const lost = heldBy(slot);
    slot.holders.clear();
    slot.thread.channel.close();
    this.#endWindowsOf(slot);
    this.#tellLost(lost);
  }

  /**
   * Tells every listener what was lost; one that throws is logged and the rest still hear.
   */
  #tellLost(lost: readonly LostDocument[]): void {
    if (lost.length === 0) return;
    for (const listener of [...this.#lostListeners]) {
      try {
        listener(lost);
      } catch (error) {
        logFailure(error, "core");
      }
    }
  }
}

/**
 * How many content workers to start on a machine with `cores` logical cores: one for every two
 * board workers the machine runs, at least one and at most `MAX_CONTENT_WORKERS`.
 */
export function contentPoolSize(cores: number): number {
  return Math.max(1, Math.min(MAX_CONTENT_WORKERS, Math.floor(boardPoolSize(cores) / 2)));
}
