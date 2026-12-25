/**
 * @module
 * The bridge between the page and the core, spoken in the Core API (docs/architecture/core.md,
 * The Core API; ADR-0041). The page has no privileges: it reaches the core only through two
 * bound functions (docs/architecture/security.md, fence one):
 *
 * - `notoriousRequest(message)` carries one Core API client message: a `request` (run a method
 *   once), a `subscribe` (follow a topic such as `board/<id>`) or an `unsubscribe`. It answers
 *   the `reply`. Every message is read against its schema before the core sees it, so a
 *   malformed or hostile one is refused by name.
 * - `notoriousEvents(cursor)` waits for the `event`s of the page's topics since `cursor` and
 *   answers them with the next cursor. The page calls it again as soon as it answers, so the
 *   core can push without the page holding a socket.
 *
 * A subscription's first event is its topic's snapshot; the events after it are numbered from
 * there. The page follows only what is on screen: the app, the open vault, and the board it
 * shows. Agents keep working on every other board, and none of those boards' events reach it.
 *
 * The screen path (ADR-0032): until the page asks, a board's events wait coalesced, each block
 * and connector at its latest state (`PageEventQueue`, `BOARD_COALESCING`). While the window is
 * not on screen (`app.window.shown`), its board is sent only who is here, and when it is shown
 * again, one fresh snapshot of each board topic that missed something.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Bridge
 *   participant Core as App core
 *   Page->>Bridge: subscribe id 1, board/A
 *   Bridge->>Core: open board A
 *   Bridge-->>Page: reply id 1, ok
 *   Page->>Bridge: notoriousEvents(41)
 *   Bridge-->>Page: event board/A seq 1, board.snapshot
 *   Page->>Bridge: request id 2, board.run
 *   Core-->>Bridge: board.patch for A
 *   Bridge-->>Page: reply id 2, ok
 *   Bridge-->>Page: event board/A seq 2, board.patch
 * ```
 */
import { heldWhileHidden, type Routed, routeOf } from "./pageEventRoutes.ts";
import { RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import {
  AnswerMemory,
  type ConnectionsBatch,
  ConnectionThrottle,
  CORE_CLIENT_SCHEMAS,
  CORE_METHOD_TABLE,
  type CoreErrorCode,
  coreErrorReply,
  type CoreEvent,
  type CoreMethodName,
  type CoreReply,
  factsOfContext,
  MAX_PAGE_EVENTS,
  PAGE_EVENT_CURSOR,
  type PageEventsAnswer,
  type ParsedTopic,
  ProtocolError,
  readCoreClientMessage,
  ReusedRequestId,
  type Schema,
  THREAD_SNAPSHOT_PAGE,
  topicName,
} from "@notorious/protocol";
import { PROVIDER_EXISTS_PROBLEM } from "@notorious/protocol/providers";
import { EXPORT_PROBLEMS } from "@notorious/protocol/exportProblems";
import { check, fieldsOf, number, text, ValidationError } from "@notorious/validation";
import {
  CanceledError,
  ignoreExpected,
  InvalidOperationError,
  type NotoriousError,
  toNotoriousError,
} from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";
import { type AppCore } from "./appCore.ts";
import { type AppEvent } from "./appCoreTypes.ts";
import { FolderRefusal } from "./vaultStatus.ts";
import { PictureRefusal } from "./exportPicture.ts";
import { MAIN_WINDOW, WINDOW_GONE } from "./windowSession.ts";
import { BOARD_COALESCING, rememberPatch } from "./boardEventCoalescing.ts";
import { PageEventQueue } from "./pageEventQueue.ts";
import { BoardUnavailable, BoardWorkerRestarted } from "./boardPool.ts";
import { ReplayRefusal } from "./replayService.ts";
import { VaultRestarted } from "./vaultRefusals.ts";

/**
 * How many events the bridge keeps for a page that falls behind.
 */
export const MAX_QUEUED_EVENTS = MAX_PAGE_EVENTS;

/**
 * How many of each topic's last events the bridge keeps, so a page that follows a topic again
 * with the last event number it saw is sent only what it missed.
 */
export const RESUMABLE_EVENTS = 1_000;

/**
 * How long `notoriousEvents` waits for something to happen before it answers with nothing.
 */
export const EVENT_WAIT_MS = 25_000;

/**
 * The most topics one page may follow at once. A page follows three; the limit only stops a
 * hostile page from growing the core's routing without end.
 */
export const MAX_SUBSCRIPTIONS = 64;

/**
 * What a method may tell the bridge itself, beside the core: whether its window is on screen.
 */
interface PageControl {
  shown(shown: boolean): void;
}

/**
 * One method the page may call: it reads the parameters against the method's schema, then
 * runs it with them as read.
 */
interface BridgeMethod {
  handle(core: AppCore, params: unknown, window: string, page: PageControl): Promise<unknown>;
}

/**
 * A method whose parameters are read by `schema`, so `run` takes the type the schema infers.
 */
function method<Input>(
  schema: Schema<Input>,
  run: (core: AppCore, input: Input, window: string, page: PageControl) => Promise<unknown>,
): BridgeMethod {
  return {
    handle: (core, params, window, page) => run(core, schema.read(params, "params"), window, page),
  };
}

/**
 * A method on one board: the window must show a vault that holds the board, or it is refused as
 * if the board did not exist, so a window reaches no board of another window's vault.
 */
function onBoard<Input>(
  schema: Schema<Input>,
  boardOf: (input: Input) => string,
  run: (core: AppCore, input: Input, window: string) => Promise<unknown>,
): BridgeMethod {
  return {
    handle: (core, params, window) => {
      const input = schema.read(params, "params");
      core.checkBoard(window, boardOf(input));
      return run(core, input, window);
    },
  };
}

/**
 * Every method of the Core API, as this core runs it. The record's type makes leaving one out
 * a type error, so the contract and what the core serves cannot drift apart.
 */
const METHODS: Readonly<Record<CoreMethodName, BridgeMethod>> = Object.freeze({
  "app.state": method(
    CORE_METHOD_TABLE["app.state"].params,
    (core, _input, window) => core.snapshot(window),
  ),
  "app.close.check": method(
    CORE_METHOD_TABLE["app.close.check"].params,
    (core) => core.closeCheck(),
  ),
  "app.close.seen": method(
    CORE_METHOD_TABLE["app.close.seen"].params,
    (core) => Promise.resolve(core.closeAskSeen()),
  ),
  "app.window.shown": method(
    CORE_METHOD_TABLE["app.window.shown"].params,
    (_core, input, _window, page) => {
      page.shown(input.shown);
      return Promise.resolve(null);
    },
  ),
  "app.agent.answer": method(CORE_METHOD_TABLE["app.agent.answer"].params, (core, input) => {
    const { request: approval, ...answer } = input;
    return core.answerApproval(approval, answer);
  }),
  "app.folder.choose": method(
    CORE_METHOD_TABLE["app.folder.choose"].params,
    (core, input) => core.chooseFolder(input),
  ),
  "app.file.save": method(
    CORE_METHOD_TABLE["app.file.save"].params,
    (core, input) => core.chooseSaveFile(input),
  ),
  "command.run": method(
    CORE_METHOD_TABLE["command.run"].params,
    (core, input, window) => core.runCommand(input.command, input.input, null, window),
  ),
  "board.open": onBoard(
    CORE_METHOD_TABLE["board.open"].params,
    (input) => input.board,
    (core, input) => core.openBoard(input.board),
  ),
  "board.run": onBoard(
    CORE_METHOD_TABLE["board.run"].params,
    (input) => input.board,
    (core, input) =>
      core.run(input.board, input.commands, input.note, input.group ?? null, input.import === true),
  ),
  "board.history": onBoard(
    CORE_METHOD_TABLE["board.history"].params,
    (input) => input.board,
    (core, input) => core.history(input.board, input.step),
  ),
  "board.sync": onBoard(
    CORE_METHOD_TABLE["board.sync"].params,
    (input) => input.board,
    (core, input) => core.sync(input.board),
  ),
  "board.edit": onBoard(
    CORE_METHOD_TABLE["board.edit"].params,
    (input) => input.board,
    (core, input) => core.edit(input.board, input.block, input.phase),
  ),
  "board.break": onBoard(
    CORE_METHOD_TABLE["board.break"].params,
    (input) => input.board,
    (core, input) => core.breakLocks(input.board, input.blocks),
  ),
  "image.store": method(
    CORE_METHOD_TABLE["image.store"].params,
    (core, input, window) => core.storeImage(input.data, null, window),
  ),
  "image.read": method(
    CORE_METHOD_TABLE["image.read"].params,
    (core, input, window) => core.readImage(input.asset, window),
  ),
  "file.store": method(
    CORE_METHOD_TABLE["file.store"].params,
    (core, input, window) => core.storeRowFile(input.data, input.name, null, window),
  ),
  "board.image.answer": method(
    CORE_METHOD_TABLE["board.image.answer"].params,
    (core, input) => Promise.resolve(core.answerImage(input)),
  ),
  "board.vote": onBoard(
    CORE_METHOD_TABLE["board.vote"].params,
    (input) => input.board,
    (core, input) => core.vote(input),
  ),
  "board.presence": onBoard(
    CORE_METHOD_TABLE["board.presence"].params,
    (input) => input.board,
    (core, input) =>
      core.presence(
        input.board,
        input.cursor,
        input.selection,
        input.view,
        input.summon,
        input.bring,
        input.follows,
        input.chat,
        input.floating,
        input.timer,
      ),
  ),
  "solve.suggest": onBoard(
    CORE_METHOD_TABLE["solve.suggest"].params,
    (input) => input.board,
    (core, input) => core.suggest(input),
  ),
  "solve.tokens": onBoard(
    CORE_METHOD_TABLE["solve.tokens"].params,
    (input) => input.board,
    (core, input) => core.tokens(input),
  ),
  "activity.list": method(
    CORE_METHOD_TABLE["activity.list"].params,
    async (core, input, window) => {
      const { vault, ...filter } = input;
      core.checkVault(window, vault);
      const listed = await core.activityList(vault, filter);
      if (listed === null) throw new TopicRefusal("refused", "that vault is not open");
      return listed;
    },
  ),
  "thread.post": method(
    CORE_METHOD_TABLE["thread.post"].params,
    (core, input, window) => core.personPost(input.thread, input.text, input.kind, window),
  ),
  "thread.read": method(
    CORE_METHOD_TABLE["thread.read"].params,
    (core, input, window) =>
      core.threadRead(input.thread, input.before, input.limit, core.windowVault(window)),
  ),
  "replay.open": method(CORE_METHOD_TABLE["replay.open"].params, (core, input, window) => {
    // The first window replays a board of any vault the core holds, as it always did; a window
    // beyond it replays a board of its own vault alone.
    if (window !== MAIN_WINDOW) core.checkBoard(window, input.board);
    return core.replayOpen(input.board);
  }),
  "replay.seek": method(
    CORE_METHOD_TABLE["replay.seek"].params,
    (core, input) => core.replaySeek(input.session, input.at, input.full === true),
  ),
  "replay.timeline": method(
    CORE_METHOD_TABLE["replay.timeline"].params,
    (core, input) =>
      core.replayTimeline(
        input.session,
        input.from,
        input.limit,
        input.author,
        input.thread ?? null,
      ),
  ),
  "replay.compare": method(
    CORE_METHOD_TABLE["replay.compare"].params,
    (core, input) => core.replayCompare(input.session, input.from, input.to),
  ),
  "replay.close": method(
    CORE_METHOD_TABLE["replay.close"].params,
    (core, input) => core.replayClose(input.session),
  ),
  "content.window.open": method(
    CORE_METHOD_TABLE["content.window.open"].params,
    (core, input, window) => {
      core.checkBoard(window, input.board);
      return Promise.resolve(core.contentViews.open(input.board, input.block, input.request));
    },
  ),
  "content.window.close": method(
    CORE_METHOD_TABLE["content.window.close"].params,
    (core, input, window) => {
      core.checkBoard(window, input.board);
      return Promise.resolve(core.contentViews.close(input.board, input.subscription));
    },
  ),
  "search.query": method(
    CORE_METHOD_TABLE["search.query"].params,
    (core, input, window) =>
      core.pageSearch.query(
        input.query,
        input.limit,
        input.kinds ?? null,
        input.boards ?? null,
        window,
      ),
  ),
  "search.describe": method(
    CORE_METHOD_TABLE["search.describe"].params,
    async (core, input, window) => ({
      hits: await core.pageSearch.describe(input.hits, input.words, window),
    }),
  ),
});

/**
 * The only methods a render window may call (#564, ADR-0273): it reads the state of its vault and
 * its one board, and answers the pictures asked of it. Everything else, which would change the
 * board, the vault, the app or the person's settings, or act as a collaborator, is refused by name.
 */
export const RENDER_METHODS: ReadonlySet<string> = new Set([
  "app.state",
  // Said by every page; a render window draws whatever it is asked to, so it changes nothing.
  "app.window.shown",
  "board.open",
  "board.sync",
  "board.image.answer",
  "image.read",
]);

/**
 * The topics a render window may follow, besides its one board's: the app and its vault.
 */
const RENDER_TOPICS: ReadonlySet<string> = new Set(["app", "vault"]);

/**
 * Whether `name` is a method the Core API serves.
 */
function isMethodName(name: string): name is CoreMethodName {
  return Object.hasOwn(METHODS, name);
}

/**
 * A message's `type`, read without reading anything else in it.
 */
const TYPE_FIELD = fieldsOf({ type: text({ max: 100_000 }) });

/**
 * A message's `id`, read without reading anything else in it, for the answer to a window that is
 * not open.
 */
const ID_FIELD = fieldsOf({ id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }) });

/**
 * A topic the core will not serve to this page, with the reason a reply gives.
 */
class TopicRefusal extends InvalidOperationError {
  /**
   * The Core API's reason, as the reply gives it.
   */
  readonly reason: CoreErrorCode;

  constructor(reason: CoreErrorCode, message: string) {
    super({ code: "core.topic", message, context: { reason } });
    this.name = "TopicRefusal";
    this.reason = reason;
  }
}

/**
 * One topic the page follows: how many events it has been sent, and the events held back while
 * its snapshot is read (null once the snapshot is sent).
 */
interface Subscription {
  readonly parsed: ParsedTopic;
  seq: number;
  /**
   * True once an event was left unsent while the window was not on screen: the topic is sent a
   * fresh snapshot when it is shown, and never resumed from what it kept.
   */
  stale: boolean;
  pending: Routed[] | null;
  /**
   * Lets the board go, for a board topic: the core keeps a board loaded while a page follows
   * it (#257).
   */
  release: (() => void) | null;
  /**
   * The topic's last RESUMABLE_EVENTS events as sent, for a page that follows it again.
   */
  readonly recent: CoreEvent[];
  /**
   * For a connections topic, the page's share of connector events and the timer that delivers
   * those held back (#531, ADR-0201); null for every other topic.
   */
  throttle: ConnectionThrottle | null;
  timer: ReturnType<typeof setTimeout> | null;
}

/**
 * The finer reason an export's failure carries to the page as its `problem` (ADR-0321): the
 * person's Cancel, a full drive, or the reason of a picture refusal, for a provider that is
 * already set up, that it is (the page then uses it, ADR-0546), and for a model the provider stopped
 * listing or an agent that is turned off, that code (ADR-0547); null for any other error, so the
 * page says generic words and the core's English message stays in the log.
 */
export function exportProblemOf(typed: NotoriousError): string | null {
  if (typed instanceof CanceledError) return EXPORT_PROBLEMS.canceled;
  if (typed.code === "export.no-space") return EXPORT_PROBLEMS.noSpace;
  if (typed.code === "provider.exists") return PROVIDER_EXISTS_PROBLEM;
  // A choice of a model the provider stopped listing, and a send to an agent that is turned off:
  // the page says which, and offers the one way forward (ADR-0547).
  if (typed.code === "model.not-listed" || typed.code === "agent.disabled") return typed.code;
  if (!(typed instanceof PictureRefusal)) return null;
  const known: readonly string[] = Object.values(EXPORT_PROBLEMS);
  return known.includes(typed.reason) ? typed.reason : null;
}

/**
 * The reply for a request that failed: a folder refused for a vault, or a board stopped after
 * failing, says which problem, so the page can offer what to do.
 */
export function refusalOf(id: number, error: unknown): CoreReply {
  const message = error instanceof Error ? error.message.slice(0, 500) : "refused";
  if (error instanceof FolderRefusal) return coreErrorReply(id, "refused", message, error.problem);
  // A request the board's worker held when it started again says so, so the request can be made
  // again (#1436, #3898).
  if (error instanceof BoardWorkerRestarted) return coreErrorReply(id, "unavailable", message);
  if (error instanceof BoardUnavailable) {
    return coreErrorReply(id, "unavailable", message, error.problem);
  }
  // A board made by a newer Notorious is said as such, so the page opens it read-only (#237).
  if (error instanceof ProtocolError && error.reason === "newer_format") {
    return coreErrorReply(id, "refused", message, "newer_format");
  }
  // A vault worker restarted before it answered says so, so the request can be made again.
  if (error instanceof VaultRestarted) return coreErrorReply(id, "unavailable", message);
  if (error instanceof TopicRefusal) return coreErrorReply(id, error.reason, message);
  if (error instanceof ReplayRefusal) return coreErrorReply(id, error.reason, message);
  if (error instanceof ValidationError) return coreErrorReply(id, "invalid_message", message);
  // Anything else is refused to the page, and logged unless it was an honest refusal, so a
  // failure behind a refusal is never lost (ADR-0321).
  const typed = toNotoriousError(error, "core");
  if (typed.severity !== "refusal") logError(typed);
  const facts = factsOfContext(typed.context);
  return coreErrorReply(id, "refused", message, exportProblemOf(typed), null, facts);
}

/**
 * What a page bridge needs besides the core.
 */
export interface PageBridgeOptions {
  /**
   * The build of the page the core serves now (ADR-0047), told to a page as it follows the
   * app topic so a page from another build reloads. None when the core serves no page.
   */
  readonly build?: () => string;
  /**
   * How many of each topic's last events are kept for a page that follows it again;
   * RESUMABLE_EVENTS unless a test gives fewer.
   */
  readonly resumable?: number;
  /**
   * The window this bridge serves (#246, ADR-0271): its requests are answered for that window's
   * session, and its subscriptions reach that window's vault alone. The first window unless a
   * name is given; a window the core holds no session for is refused by name.
   */
  readonly window?: string;
}

/**
 * The bridge for one window's page.
 */
export class PageBridge {
  readonly #core: AppCore;
  readonly #events = new PageEventQueue(MAX_QUEUED_EVENTS, BOARD_COALESCING);
  readonly #waiters = new Set<() => void>();
  readonly #topics = new Map<string, Subscription>();
  /**
   * The answers to the page's last requests that change something, by request id.
   */
  readonly #answers = new AnswerMemory<CoreReply>();
  #closed = false;
  readonly #stop: () => void;
  readonly #build: (() => string) | undefined;
  readonly #resumable: number;
  readonly #window: string;
  /**
   * Whether the window is on screen, as its page last said (`app.window.shown`).
   */
  #shown = true;
  readonly #control: PageControl = { shown: (shown) => this.#setShown(shown) };
  #nextId = 1;

  constructor(core: AppCore, options: PageBridgeOptions = {}) {
    this.#core = core;
    this.#window = options.window ?? MAIN_WINDOW;
    this.#build = options.build;
    const resumable = options.resumable ?? RESUMABLE_EVENTS;
    this.#resumable = Number.isSafeInteger(resumable) && resumable >= 0
      ? resumable
      : RESUMABLE_EVENTS;
    this.#stop = core.listen((event) => this.#route(event));
  }

  /**
   * Tells a page that follows the app topic that the core now serves another build, so a page
   * from an older bundle reloads rather than talking to a core it no longer matches.
   */
  announceBuild(build: string): void {
    this.#send({ topic: "app", name: "app.build", data: { build } });
  }

  /**
   * Reads one Core API message from the page and answers its reply.
   */
  async receive(raw: unknown): Promise<CoreReply> {
    // A window that closed (or never opened) is answered by name, whatever it asks.
    if (this.#closed || !this.#core.hasWindow(this.#window)) {
      const id = check(ID_FIELD, raw);
      return coreErrorReply(id.ok ? id.value.id : 0, "closed", WINDOW_GONE);
    }
    const type = check(TYPE_FIELD, raw);
    if (type.ok && type.value.type === "request") return await this.#request(raw);
    const read = readCoreClientMessage(raw);
    if (!read.ok) {
      return coreErrorReply(read.refusal.id ?? 0, read.refusal.code, read.refusal.message);
    }
    const message = read.value;
    try {
      if (message.type === "subscribe") await this.#subscribe(message.parsed, message.after);
      if (message.type === "unsubscribe") this.#unsubscribe(topicName(message.parsed));
      return { type: "reply", id: message.id, ok: true, value: null };
    } catch (error) {
      return refusalOf(message.id, error);
    }
  }

  /**
   * Runs a method in process, as the page would through `receive`: for tools and tests that
   * hold the bridge itself.
   */
  call(name: string, params: unknown = {}): Promise<CoreReply> {
    return this.receive({ type: "request", id: this.#nextId++, method: name, params });
  }

  /**
   * Reads a request's envelope, then its parameters against its method's schema, and runs it.
   */
  async #request(raw: unknown): Promise<CoreReply> {
    const envelope = check(CORE_CLIENT_SCHEMAS.request, raw, "message");
    if (!envelope.ok) {
      // The protocol's reader words the refusal, so every client hears it the same way.
      const read = readCoreClientMessage(raw);
      if (read.ok) return coreErrorReply(read.value.id, "invalid_message", "message: unreadable");
      return coreErrorReply(read.refusal.id ?? 0, read.refusal.code, read.refusal.message);
    }
    const { id, method: name, params } = envelope.value;
    if (!isMethodName(name)) return coreErrorReply(id, "unknown_method", `no method ${name}`);
    // A render window only reads: nothing that writes is run for it (#564).
    if (this.#core.renderBoardOf(this.#window) !== null && !RENDER_METHODS.has(name)) {
      return coreErrorReply(id, "refused", "a render window only reads its board");
    }
    const run = () => this.#run(id, name, params);
    if (!CORE_METHOD_TABLE[name].remembered) return await run();
    // A method that changes something is answered once per id: a retry gets the first answer.
    let content: string;
    try {
      content = JSON.stringify([name, params]);
    } catch (error) {
      // Parameters JSON cannot hold (a cycle, a big integer) are run without being remembered.
      ignoreExpected(error, TypeError);
      return await run();
    }
    try {
      return await this.#answers.answer(id, content, run);
    } catch (error) {
      if (error instanceof ReusedRequestId) return coreErrorReply(id, "refused", error.message);
      return refusalOf(id, error);
    }
  }

  /**
   * Runs a method and answers its reply, or the refusal saying why it failed.
   */
  async #run(id: number, name: CoreMethodName, params: unknown): Promise<CoreReply> {
    try {
      const value = await METHODS[name].handle(this.#core, params, this.#window, this.#control);
      return { type: "reply", id, ok: true, value: value ?? null };
    } catch (error) {
      return refusalOf(id, error);
    }
  }

  /**
   * Starts following a topic, or sends a fresh snapshot of one already followed. Events that
   * arrive while the snapshot is read are held, and sent after it, so none is lost.
   */
  async #subscribe(parsed: ParsedTopic, after: number | null = null): Promise<void> {
    const topic = topicName(parsed);
    this.#checkRenderTopic(parsed);
    const existing = this.#topics.get(topic);
    // Followed again with the last event the page saw: only what it missed, when that is kept.
    if (existing !== undefined && after !== null && this.#resume(existing, after)) return;
    if (existing === undefined && this.#topics.size >= MAX_SUBSCRIPTIONS) {
      throw new TopicRefusal("refused", `a page follows at most ${MAX_SUBSCRIPTIONS} topics`);
    }
    const subscription: Subscription = existing ?? {
      parsed,
      seq: 0,
      stale: false,
      pending: null,
      release: null,
      recent: [],
      throttle: null,
      timer: null,
    };
    subscription.pending = subscription.pending ?? [];
    // The snapshot read now holds everything before it; only what is left unsent after it makes
    // the topic stale again.
    subscription.stale = false;
    this.#topics.set(topic, subscription);
    // A board followed stays loaded, from before its snapshot is read until it is let go. A
    // window follows boards of its own vault alone.
    if (parsed.kind === "board" && parsed.id !== null && subscription.release === null) {
      try {
        this.#core.checkBoard(this.#window, parsed.id);
      } catch (error) {
        if (existing === undefined) this.#unsubscribe(topic);
        else subscription.pending = null;
        throw error;
      }
      subscription.release = this.#core.watchBoard(parsed.id, this.#window);
    }
    let snapshot: Routed;
    try {
      snapshot = await this.#snapshotOf(parsed);
    } catch (error) {
      if (existing === undefined) this.#unsubscribe(topic);
      else subscription.pending = null;
      throw error;
    }
    // Unsubscribed while the snapshot was read: nothing more is sent.
    if (this.#topics.get(topic) !== subscription) return;
    const held = subscription.pending ?? [];
    subscription.pending = null;
    this.#push(subscription, snapshot);
    // The app topic says which build the core serves right after its snapshot.
    const build = parsed.kind === "app" ? this.#build?.() : undefined;
    if (build !== undefined) {
      this.#push(subscription, { topic, name: "app.build", data: { build } });
    }
    for (const routed of held) this.#push(subscription, routed);
  }

  /**
   * Refuses a topic a render window has no use for: it follows the app, its vault, and its one
   * board with that board's connections, and nothing else (#564).
   */
  #checkRenderTopic(parsed: ParsedTopic): void {
    const board = this.#core.renderBoardOf(this.#window);
    if (board === null || RENDER_TOPICS.has(parsed.kind)) return;
    if ((parsed.kind === "board" || parsed.kind === "connections") && parsed.id === board) return;
    throw new TopicRefusal("refused", "a render window follows only its own board");
  }

  /**
   * Sends a page that follows a topic again the events after `after` it missed, as they were
   * numbered the first time. Answers false when they are no longer all kept, or `after` is
   * past the last event sent (a number from the future), so a fresh snapshot is sent instead.
   */
  #resume(subscription: Subscription, after: number): boolean {
    // A topic that left events unsent while the window was hidden has no full record to resume.
    if (subscription.stale) return false;
    if (subscription.pending !== null || after > subscription.seq) return false;
    const first = subscription.recent[0]?.seq ?? subscription.seq + 1;
    if (after + 1 < first) return false;
    for (const event of subscription.recent) if (event.seq > after) this.#queue(event);
    return true;
  }

  /**
   * Stops following a topic, letting its board go when it is one.
   */
  #unsubscribe(topic: string): void {
    const subscription = this.#topics.get(topic);
    if (subscription !== undefined && subscription.timer !== null) {
      clearTimeout(subscription.timer);
    }
    subscription?.release?.();
    this.#topics.delete(topic);
  }

  /**
   * A topic's snapshot, its first event: the app's state, the open vault's, a board's, or a
   * vault's latest activity, or an open replay.
   */
  async #snapshotOf(parsed: ParsedTopic): Promise<Routed> {
    const topic = topicName(parsed);
    // Each kind the core serves answers its own snapshot; the rest are refused by name.
    if (parsed.kind === "app") {
      return { topic, name: "app.snapshot", data: await this.#core.snapshot(this.#window) };
    }
    if (parsed.kind === "board" && parsed.id !== null) {
      return { topic, name: "board.snapshot", data: await this.#core.openBoard(parsed.id) };
    }
    if (parsed.kind === "connections" && parsed.id !== null) {
      const snapshot = this.#core.connectionsSnapshot(parsed.id, this.#window);
      if (snapshot === null) throw new TopicRefusal("refused", "that board is not open");
      return { topic, name: "connections.snapshot", data: snapshot };
    }
    if (parsed.kind === "activity" && parsed.id !== null) {
      const entries = this.#core.activitySnapshot(parsed.id, this.#window);
      if (entries === null) throw new TopicRefusal("refused", "that vault is not open");
      return { topic, name: "activity.snapshot", data: { vault: parsed.id, entries } };
    }
    if (parsed.kind === "replay" && parsed.id !== null) {
      const replay = this.#core.replaySnapshot(parsed.id);
      if (replay === null) throw new TopicRefusal("refused", "that replay is not open");
      return { topic, name: "replay.snapshot", data: replay };
    }
    if (parsed.kind === "thread" && parsed.id !== null) {
      const vault = this.#core.windowVault(this.#window);
      const page = await this.#core.threadRead(parsed.id, null, THREAD_SNAPSHOT_PAGE, vault);
      return { topic, name: "thread.snapshot", data: { thread: parsed.id, ...page } };
    }
    // A run's topic starts with the version it speaks, so a page that does not know it says so
    // before any word arrives (ADR-0538).
    if (parsed.kind === "run" && parsed.id !== null) {
      return {
        topic,
        name: "run.snapshot",
        data: { run: parsed.id, version: RUN_PROGRESS_VERSION, at: 0 },
      };
    }
    if (parsed.kind !== "vault") {
      throw new TopicRefusal("not_served", `${parsed.kind} topics are not served yet`);
    }
    if (parsed.id === null || parsed.id !== this.#core.windowVault(this.#window)) {
      throw new TopicRefusal("refused", "that vault is not open");
    }
    const app = await this.#core.snapshot(this.#window);
    const { entries, summaries, removed, working, health } = app;
    const data = { vault: parsed.id, entries, summaries, removed, working, health };
    return { topic, name: "vault.snapshot", data };
  }

  /**
   * Sends an event from the core to the topic it belongs to, when the page follows it.
   */
  #route(event: AppEvent): void {
    if (event.type === "board.connections") {
      this.#sendConnections(event.batch);
      return;
    }
    // The queue merges a patch as the patch it is (BOARD_COALESCING).
    if (event.type === "board.patch") rememberPatch(event.patch);
    // A run's progress is the window's that asked for it, and no other window's (ADR-0538).
    if (event.type === "run.event" && event.window !== this.#window) return;
    const routed = routeOf(event);
    this.#send(routed);
    // A run's topic closes with the run: its end is the last event it sends.
    if (routed.name === "run.end") this.#unsubscribe(routed.topic);
  }

  /**
   * Sends a board's connector events to the page when it follows them, within the page's share:
   * a batch over the rate is held and merged with those after it, delivered as the share allows,
   * so a page that cannot keep up is sent fewer, larger batches and never a growing queue.
   */
  #sendConnections(batch: ConnectionsBatch): void {
    const subscription = this.#topics.get(`connections/${batch.board}`);
    if (subscription === undefined) return;
    subscription.throttle ??= new ConnectionThrottle();
    const out = subscription.throttle.offer(batch, Date.now());
    if (out !== null) this.#send(routeOf({ type: "board.connections", batch: out }));
    else this.#holdConnections(subscription, batch.board);
  }

  /**
   * Delivers a held batch once the page's share allows, and again while more are held.
   */
  #holdConnections(subscription: Subscription, board: string): void {
    const throttle = subscription.throttle;
    if (subscription.timer !== null || throttle === null) return;
    const wait = throttle.waitMs(Date.now()) ?? 0;
    subscription.timer = setTimeout(() => {
      subscription.timer = null;
      if (this.#topics.get(`connections/${board}`) !== subscription || this.#closed) return;
      const out = throttle.release(Date.now());
      if (out !== null) this.#send(routeOf({ type: "board.connections", batch: out }));
      if (throttle.holding) this.#holdConnections(subscription, board);
    }, wait);
  }

  /**
   * Queues an event for its topic when the page follows it, holding it back while the topic's
   * snapshot is read.
   */
  #send(routed: Routed): void {
    const subscription = this.#topics.get(routed.topic);
    if (subscription === undefined) return;
    // A window not on screen is not drawn for: its board hears who is here, and the rest waits
    // for one snapshot when it is shown (ADR-0032).
    if (!this.#shown && heldWhileHidden(routed)) {
      subscription.stale = true;
      return;
    }
    if (subscription.pending !== null) subscription.pending.push(routed);
    else this.#push(subscription, routed);
  }

  /**
   * Numbers an event in its subscription and queues it for the page.
   */
  #push(subscription: Subscription, routed: Routed): void {
    subscription.seq++;
    const event: CoreEvent = {
      type: "event",
      topic: routed.topic,
      seq: subscription.seq,
      name: routed.name,
      data: routed.data,
    };
    subscription.recent.push(event);
    if (subscription.recent.length > this.#resumable) subscription.recent.shift();
    this.#queue(event);
  }

  /**
   * Queues a numbered event for the page and wakes a page waiting for events.
   */
  #queue(event: CoreEvent): void {
    this.#events.push(event);
    for (const wake of [...this.#waiters]) wake();
  }

  /**
   * Takes the window as on screen or not, as its page says. A render window draws whatever it
   * is asked to, so it is always on screen. Shown again, each topic that left events unsent is
   * sent one fresh snapshot.
   */
  #setShown(shown: boolean): void {
    if (this.#core.renderBoardOf(this.#window) !== null || shown === this.#shown) return;
    this.#shown = shown;
    if (!shown) return;
    for (const subscription of this.#topics.values()) {
      if (subscription.stale) void this.#refresh(subscription);
    }
  }

  /**
   * Sends a stale topic its fresh snapshot. A board that cannot be read now is told reloaded,
   * so the page reads it again and hears why; the topic stays stale for the next return.
   */
  async #refresh(subscription: Subscription): Promise<void> {
    const { parsed } = subscription;
    try {
      await this.#subscribe(parsed);
    } catch (error) {
      subscription.stale = true;
      const typed = toNotoriousError(error, "core");
      if (typed.severity !== "refusal") logError(typed);
      if (parsed.kind === "board" && parsed.id !== null) {
        this.#send({
          topic: topicName(parsed),
          name: "board.reloaded",
          data: { board: parsed.id },
        });
      }
    }
  }

  /**
   * Whether the window is on screen, as its page last said.
   */
  get shown(): boolean {
    return this.#shown;
  }

  /**
   * The topics the page follows now.
   */
  get topics(): readonly string[] {
    return [...this.#topics.keys()];
  }

  /**
   * Everything that happened after `cursor`, waiting up to EVENT_WAIT_MS for something.
   * A page that fell behind further than the queue reaches is told to start over, which it
   * does by subscribing again to each topic for a fresh snapshot.
   */
  async next(rawCursor: unknown): Promise<PageEventsAnswer> {
    const read = check(PAGE_EVENT_CURSOR, rawCursor);
    // A page starting out (or sending nonsense, or a cursor from a core that has since
    // restarted) is told where events stand now.
    if (!read.ok || read.value > this.#events.cursor) {
      return { cursor: this.#events.cursor, events: [], restart: true };
    }
    // A closed bridge answers at once, so no call is left waiting while the window closes.
    if (this.#closed) {
      throw new InvalidOperationError({ code: "core.closing", message: "the app is closing" });
    }
    const cursor = read.value;
    if (this.#events.cursor === cursor) await this.#wait();
    const { events, restart } = this.#events.after(cursor);
    return { cursor: this.#events.cursor, events, restart };
  }

  /**
   * Waits until an event arrives, the bridge closes, or EVENT_WAIT_MS pass.
   */
  #wait(): Promise<void> {
    const waiters = this.#waiters;
    return new Promise<void>((resolve) => {
      const timer = setTimeout(done, EVENT_WAIT_MS);
      function done() {
        clearTimeout(timer);
        waiters.delete(done);
        resolve();
      }
      waiters.add(done);
    });
  }

  /**
   * Wakes every waiting call and stops listening to the core.
   */
  close(): void {
    this.#closed = true;
    this.#stop();
    for (const topic of [...this.#topics.keys()]) this.#unsubscribe(topic);
    for (const wake of [...this.#waiters]) wake();
  }
}

/**
 * Every method the page may call.
 */
export const BRIDGE_METHODS: readonly string[] = Object.keys(METHODS);
