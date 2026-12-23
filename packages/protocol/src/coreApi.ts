/**
 * @module
 * The Core API: the one contract between the headless core and its clients, the window's page
 * and later the MCP gateway (docs/architecture/core.md, The Core API; ADR-0041). Everything that
 * crosses it is plain data, so the core can move to its own thread, process or language
 * without a client noticing.
 *
 * A client sends three kinds of message, each with an id the reply carries back:
 *
 * - `request`: run a method once (`board.run`, `app.state`); answered with a `reply`.
 * - `subscribe`: start a topic (`board/<id>`); answered with a `reply`, then `event`s in order,
 *   numbered from 1 per subscription, the first being the topic's snapshot. `after` is the last
 *   number a reconnecting client saw.
 * - `unsubscribe`: stop a topic; answered with a `reply`.
 *
 * The core sends `reply` (`ok` with a value, or an error with a code) and `event` (a topic, its
 * number, a name such as `board.patch`, and its data). Each method's parameters and each
 * event's data are described once below, which reads them and writes their JSON Schema.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Client
 *   participant Core
 *   Client->>Core: request id 1, board.run
 *   Core-->>Client: reply id 1, ok
 *   Client->>Core: subscribe id 2, board/A
 *   Core-->>Client: reply id 2, ok
 *   Core-->>Client: event board/A seq 1, board.snapshot
 *   Core-->>Client: event board/A seq 2, board.patch
 *   Client->>Core: unsubscribe id 3, board/A
 *   Core-->>Client: reply id 3, ok
 * ```
 */
import * as validation from "@notorious/validation";
import {
  BOARD_ID_PATTERN,
  COMMAND_NAME_PATTERN,
  EDIT_GROUP_PATTERN,
  EDIT_PHASES,
  HISTORY_STEPS,
  ITEM_ID_PATTERN,
  MAX_COMMAND_NAME,
  MAX_LOCK_BLOCKS,
  MAX_NAME,
  MAX_NOTE,
  MAX_RUN_OPERATIONS,
  THREAD_ID_PATTERN,
  WRITER_KINDS,
} from "./collaboration.ts";
import { CORE_FACTS, MAX_CORE_ERROR } from "./coreRefusal.ts";
import {
  BOARD_LOCKS,
  BOARD_PATCH,
  BOARD_PRESENCE,
  BOARD_RESULTS,
  BOARD_SNAPSHOT,
  WRITE_RESULT,
} from "./coreBoard.ts";
import {
  MAX_TIMELINE_PAGE,
  REPLAY_AUTHOR_FILTER,
  REPLAY_CLOSE_REASONS,
  REPLAY_COMPARISON,
  REPLAY_FRAME,
  REPLAY_PLAYHEAD,
  REPLAY_SESSION,
  REPLAY_SESSION_PATTERN,
  REPLAY_THREAD_FILTER,
  REPLAY_TIMELINE,
} from "./replay.ts";
import {
  MAX_SEARCH_HITS,
  MAX_SEARCH_KINDS,
  MAX_SEARCH_QUERY,
  SEARCH_DESCRIBE_PARAMS,
  SEARCH_DESCRIBED,
  SEARCH_KIND,
  SEARCH_RESULTS,
} from "./search.ts";
import {
  ACTIVITY_ADDED,
  ACTIVITY_LISTED,
  ACTIVITY_SNAPSHOT,
  MAX_ACTIVITY_PAGE,
} from "./coreAppActivity.ts";
import {
  AGENT_APPROVALS,
  APP_SNAPSHOT,
  BOARDS_WORKING,
  VAULT_HEALTH_CHANGED,
  VAULT_PREVIEW,
  VAULT_REMOVED,
  VAULT_SHOWN,
  VAULT_SNAPSHOT,
  VAULT_SUMMARY,
  VAULT_TREE,
} from "./coreAppSnapshots.ts";
import { AGENT_REACHES, APPROVAL_ID_PATTERN, TREE_ENTRY_PATTERN } from "./coreAppEntries.ts";
import { CLOSE_CHECK, EXPORT_PROGRESS_COUNTS, FOLDER_WAITING } from "./coreAppExport.ts";
import { COMMAND_ANSWER, FOLDER_CHOSEN } from "./coreAppBoards.ts";
import {
  MAX_THREAD_MESSAGE,
  MAX_THREAD_PAGE,
  THREAD_MESSAGE,
  THREAD_MESSAGE_KINDS,
  THREAD_MESSAGE_POSTED,
  THREAD_PAGE,
  THREAD_SNAPSHOT,
} from "./coreAppThreads.ts";
import { CONNECTIONS_BATCH, CONNECTIONS_SNAPSHOT } from "./connectionEvents.ts";
import { MAX_TOPIC, type ParsedTopic, parseTopic, type TopicKind } from "./coreTopics.ts";
import {
  BRING,
  CHAT_TEXT,
  FOLLOWS,
  SUMMON_COUNT,
  TIMER,
  WRITER_VIEW,
} from "./collaborationMessages.ts";
import { FLOATING } from "./floatingEmoji.ts";
import { RUN_EVENT_KINDS } from "./runProgress.ts";
import { BOARD_VOTES, VOTE_STEP } from "./voteStep.ts";
import { IMAGE_ASSET_FIELDS, IMAGE_ASSET_PATTERN, IMAGE_DATA } from "./imageAsset.ts";
import { ROW_FILE_DATA, ROW_FILE_FIELDS, ROW_FILE_GIVEN_NAME } from "./tableData.ts";
import { NOTE_SUGGESTIONS_FIELDS, SUGGEST_REQUEST_FIELDS } from "./noteSuggestions.ts";
import { NOTE_TOKENS_FIELDS, TOKENS_REQUEST_FIELDS } from "./noteTokens.ts";
import { IMAGE_ANSWER, IMAGE_REQUEST } from "./boardImage.ts";
import { ok, type ParseResult, refuse } from "./result.ts";
import {
  anything,
  boolean,
  constant,
  InputError,
  list,
  nothing,
  nullable,
  number,
  object,
  oneOf,
  optional,
  type Schema,
  text,
} from "./schema.ts";

/**
 * The Core API's version. A change a client must know about raises it.
 */
export const CORE_API_VERSION = 1;

/**
 * Why the core refused a message.
 */
export const CORE_ERROR_CODES = [
  "invalid_message",
  "unknown_method",
  "unknown_topic",
  "not_served",
  "refused",
  "unavailable",
  "timeout",
  "closed",
] as const;

/**
 * One reason the core refused a message.
 */
export type CoreErrorCode = (typeof CORE_ERROR_CODES)[number];

/**
 * A method's name: words joined by dots, as commands are named.
 */
export const METHOD_PATTERN = COMMAND_NAME_PATTERN;

/**
 * The longest title a folder dialog shows.
 */
export const MAX_DIALOG_TITLE = 200;

/**
 * The longest folder a folder dialog may start in (Windows' own limit on a long path).
 */
export const MAX_START_FOLDER = 32_767;

/**
 * A page bundle's build id: the base64 SHA-256 of its script, as its Content Security Policy
 * names it.
 */
export const PAGE_BUILD_PATTERN = /^[A-Za-z0-9+/]{43}=$/;

/**
 * The name of the `<meta>` element that carries a page's own build id, beside its script.
 */
export const PAGE_BUILD_META = "notorious-build";

/**
 * The name of the `<meta>` element that carries the hash a page's second script must have
 * (ADR-0167): the one script besides the app's own that its Content Security Policy names.
 */
export const PAGE_SECOND_SCRIPT_META = "notorious-second-script";

/**
 * The name of the `<meta>` element a development page carries (`deno task dev`, `deno task
 * page:dev`): such a page keeps the webview's reload keys and its right-click menu (ADR-0314).
 */
export const PAGE_DEVELOPMENT_META = "notorious-development";

/**
 * The name of the bound function the page calls to be handed its second script's text.
 */
export const PAGE_SECOND_SCRIPT_BINDING = "notoriousSecondScript";

/**
 * The data of an `app.build` event: the build of the page bundle the core serves now. A page
 * from another build reloads to pick it up.
 */
export const APP_BUILD = object({ build: text({ max: 64, pattern: PAGE_BUILD_PATTERN }) });

/**
 * Run a method once.
 */
export interface CoreRequest {
  readonly type: "request";
  readonly id: number;
  readonly method: string;
  readonly params: unknown;
}

/**
 * Start a topic. `after` is the last event number a reconnecting client saw, or null.
 */
export interface CoreSubscribe {
  readonly type: "subscribe";
  readonly id: number;
  readonly topic: string;
  readonly after: number | null;
}

/**
 * Stop a topic.
 */
export interface CoreUnsubscribe {
  readonly type: "unsubscribe";
  readonly id: number;
  readonly topic: string;
}

/**
 * Every message a client sends.
 */
export type CoreClientMessage = CoreRequest | CoreSubscribe | CoreUnsubscribe;

/**
 * Why a message was refused.
 */
export interface CoreError {
  readonly code: CoreErrorCode;
  readonly message: string;
  /**
   * A finer reason a client can act on (a vault folder `missing`, a board `stopped`), or null.
   */
  readonly problem: string | null;
  /**
   * For `unavailable`: when to try again, in ms; null otherwise.
   */
  readonly retryAfter: number | null;
  /**
   * The safe facts of a typed refusal, numbers only (`CORE_FACTS`), such as the sizes of a full
   * drive; absent when the refusal has none.
   */
  readonly facts?: Readonly<Record<string, number>>;
}

/**
 * The answer to a request, a subscribe or an unsubscribe.
 */
export type CoreReply =
  | { readonly type: "reply"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "reply"; readonly id: number; readonly ok: false; readonly error: CoreError };

/**
 * One event on a subscribed topic.
 */
export interface CoreEvent {
  readonly type: "event";
  readonly topic: string;
  /**
   * Counts this subscription's events from 1, so a client can tell one it missed.
   */
  readonly seq: number;
  readonly name: string;
  readonly data: unknown;
}

/**
 * Every message the core sends.
 */
export type CoreServerMessage = CoreReply | CoreEvent;

const MESSAGE_ID = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });
const TOPIC = text({ max: MAX_TOPIC, description: "A topic, such as board/<board id>" });

/**
 * The envelope of each client message. A request's `params` are read by its method's schema.
 */
export const CORE_CLIENT_SCHEMAS = Object.freeze({
  request: object({
    type: constant("request"),
    id: MESSAGE_ID,
    method: text({ max: MAX_COMMAND_NAME, pattern: METHOD_PATTERN }),
    params: anything("The method's parameters, as its schema describes them"),
  }),
  subscribe: object({
    type: constant("subscribe"),
    id: MESSAGE_ID,
    topic: TOPIC,
    after: nullable(MESSAGE_ID),
  }),
  unsubscribe: object({ type: constant("unsubscribe"), id: MESSAGE_ID, topic: TOPIC }),
});

const CORE_ERROR = object({
  code: oneOf(CORE_ERROR_CODES),
  message: text({ max: MAX_CORE_ERROR }),
  problem: nullable(text({ max: 64, pattern: /^[a-z_]{1,64}$/ })),
  retryAfter: nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER })),
  facts: validation.optional(CORE_FACTS),
});

/**
 * The envelope of each message the core sends. An event's `data` is read by its event's schema.
 */
export const CORE_SERVER_SCHEMAS = Object.freeze({
  replied: object({
    type: constant("reply"),
    id: MESSAGE_ID,
    ok: constant(true),
    value: anything("What the method answers"),
  }),
  refused: object({
    type: constant("reply"),
    id: MESSAGE_ID,
    ok: constant(false),
    error: CORE_ERROR,
  }),
  event: object({
    type: constant("event"),
    topic: TOPIC,
    seq: number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true }),
    name: text({ max: MAX_COMMAND_NAME, pattern: METHOD_PATTERN }),
    data: anything("The event's data, as its schema describes it"),
  }),
});

/**
 * The most events one answer to the page's wait for events carries: the most the core keeps
 * for a page that falls behind.
 */
export const MAX_PAGE_EVENTS = 10_000;

/**
 * Where a page stands in the core's events: the number of the last event it was given, 0
 * before any. A page starting out sends something else (such as -1) and is told where events
 * stand now.
 */
export const PAGE_EVENT_CURSOR = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * What one wait for events answers the page: the cursor to send next time, the events since
 * the cursor it sent, and whether it must follow each topic again because it fell further
 * behind than the core keeps (or was starting out). Each event is read on its own against
 * `CORE_SERVER_SCHEMAS.event`, so one the page does not understand is dropped without losing
 * the others.
 */
export const PAGE_EVENTS_ANSWER = object({
  cursor: PAGE_EVENT_CURSOR,
  events: list(anything("One event, read on its own"), { max: MAX_PAGE_EVENTS }),
  restart: boolean(),
  core: optional(oneOf(["restarting", "recovered", "stopped"])),
});

/**
 * Reads one events answer as the page's bound function hands it over: the JSON text of
 * `PAGE_EVENTS_ANSWER` the core worker encodes (#1443), or the answer itself, as the host's own
 * answers, the development server and tests give it. Text that is not JSON, and an answer that does
 * not fit, are problems like any other.
 */
export function readPageEvents(
  raw: unknown,
): validation.ValidationResult<validation.Infer<typeof PAGE_EVENTS_ANSWER>> {
  if (typeof raw === "string") return validation.checkJson(PAGE_EVENTS_ANSWER, raw, "events");
  return validation.check(PAGE_EVENTS_ANSWER, raw, "events");
}

/**
 * One events answer as JSON text, the form the core worker sends it to the window in (#1443): a
 * string crosses the worker and the webview's bound function as one copy, where the same answer as
 * an object was converted field by field, about 60 ms for a 1,000-block board's snapshot.
 */
export function encodePageEvents(answer: PageEventsAnswer): string {
  return JSON.stringify(answer);
}

/**
 * What the shell host's watchdog says of the core in an events answer (#1273, ADR-0323): it is
 * being started again (`restarting`), it is back and the page follows every topic again
 * (`recovered`), or it failed too often and was left stopped (`stopped`). The core itself never
 * says it; an answer without it is an ordinary one.
 */
export type CoreRecoveryState = "restarting" | "recovered" | "stopped";

/**
 * What one wait for events answers, as the core builds it, and the watchdog's word on the core
 * when the host answers it.
 */
export interface PageEventsAnswer {
  readonly cursor: number;
  readonly events: CoreEvent[];
  readonly restart: boolean;
  readonly core?: CoreRecoveryState;
}

/**
 * One method a client may call. What it does, in words, is in `coreApiDescriptions.ts`.
 */
export interface CoreMethod {
  readonly params: Schema<unknown>;
  /**
   * What the method answers when it succeeds, as `value` in its reply.
   */
  readonly reply: Schema<unknown>;
  /**
   * Whether the core remembers the method's answer by request id, so a retry with the same id
   * is given the first answer and never applied twice: true for a method that changes
   * something, false for one that only reads, which a retry runs again.
   */
  readonly remembered: boolean;
}

const BOARD = text({ max: 26, pattern: BOARD_ID_PATTERN });

/**
 * A content window's subscription number, which the core gives as it opens one (#1754).
 */
const CONTENT_WINDOW_SUBSCRIPTION = number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * A replay session id, as the core gave it.
 */
const REPLAY_SESSION_ID = text({ max: 64, pattern: REPLAY_SESSION_PATTERN });
const COORDINATE = number({ min: -1e9, max: 1e9 });
const COMMAND_CALL = object({
  command: text({ max: MAX_COMMAND_NAME, pattern: COMMAND_NAME_PATTERN }),
  input: anything("The command's input; the board actor reads it against the command's schema"),
});

/**
 * Every method: what it does, and its parameters' schema, typed so that a core reading them
 * takes the type the schema infers.
 */
export const CORE_METHOD_TABLE = Object.freeze({
  "app.state": {
    remembered: false,
    reply: APP_SNAPSHOT,
    params: object({}),
  },
  "app.close.check": {
    remembered: false,
    reply: CLOSE_CHECK,
    params: object({}),
  },
  "app.close.seen": {
    remembered: true,
    reply: nothing("Nothing; the question is not asked again"),
    params: object({}),
  },
  "app.window.shown": {
    remembered: false,
    reply: nothing("Nothing; the board on screen is sent again in full when the window returns"),
    params: object({ shown: boolean() }),
  },
  "app.agent.answer": {
    remembered: true,
    reply: nothing("Nothing; the agent is let in or turned away"),
    params: object({
      request: text({ max: 64, pattern: APPROVAL_ID_PATTERN }),
      allow: boolean(),
      reach: oneOf(AGENT_REACHES),
      board: nullable(BOARD),
      project: nullable(text({ max: 32, pattern: TREE_ENTRY_PATTERN })),
      remember: boolean(),
    }),
  },
  "app.folder.choose": {
    remembered: true,
    reply: FOLDER_CHOSEN,
    params: object({
      title: text({ max: MAX_DIALOG_TITLE, pattern: /\S/ }),
      startIn: nullable(text({ max: MAX_START_FOLDER })),
    }),
  },
  "app.file.save": {
    remembered: true,
    reply: FOLDER_CHOSEN,
    params: object({
      title: text({ max: MAX_DIALOG_TITLE, pattern: /\S/ }),
      startIn: nullable(text({ max: MAX_START_FOLDER })),
      fileName: text({ max: 200, pattern: /\S/ }),
      extension: text({ max: 16, pattern: /^[a-z0-9]{1,16}$/ }),
      typeName: text({ max: 60, pattern: /\S/ }),
    }),
  },
  "command.run": {
    remembered: true,
    reply: COMMAND_ANSWER,
    params: COMMAND_CALL,
  },
  "board.open": {
    remembered: false,
    reply: BOARD_SNAPSHOT,
    params: object({ board: BOARD }),
  },
  "board.run": {
    remembered: true,
    reply: WRITE_RESULT,
    params: object({
      board: BOARD,
      commands: list(COMMAND_CALL, { max: MAX_RUN_OPERATIONS, min: 1 }),
      note: nullable(text({ max: MAX_NOTE })),
      group: optional(text({ max: 64, pattern: EDIT_GROUP_PATTERN })),
      // An import's run keeps blocks of a kind whose plugin is off (ADR-0362).
      import: optional(boolean()),
    }),
  },
  "board.history": {
    remembered: true,
    reply: WRITE_RESULT,
    params: object({ board: BOARD, step: oneOf(HISTORY_STEPS) }),
  },
  "board.sync": {
    remembered: false,
    reply: object({
      others: number({ min: 0, max: 1000, whole: true }),
      unsynced: list(text({ max: 100 }), { max: 10_000 }),
    }),
    params: object({ board: BOARD }),
  },
  "board.edit": {
    remembered: false,
    reply: WRITE_RESULT,
    params: object({
      board: BOARD,
      block: text({ max: 64, pattern: ITEM_ID_PATTERN }),
      phase: oneOf(EDIT_PHASES),
    }),
  },
  "board.break": {
    remembered: true,
    reply: WRITE_RESULT,
    params: object({
      board: BOARD,
      blocks: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), {
        min: 1,
        max: MAX_LOCK_BLOCKS,
        unique: true,
      }),
    }),
  },
  "activity.list": {
    remembered: false,
    params: object({
      vault: BOARD,
      board: nullable(BOARD),
      thread: nullable(text({ max: 64, pattern: THREAD_ID_PATTERN })),
      writer: nullable(oneOf(WRITER_KINDS)),
      name: nullable(text({ max: MAX_NAME })),
      before: nullable(number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true })),
      limit: number({ min: 1, max: MAX_ACTIVITY_PAGE, whole: true }),
    }),
    reply: ACTIVITY_LISTED,
  },
  "thread.post": {
    remembered: true,
    params: object({
      thread: BOARD,
      text: text({ min: 1, max: MAX_THREAD_MESSAGE }),
      kind: oneOf(THREAD_MESSAGE_KINDS),
    }),
    reply: THREAD_MESSAGE,
  },
  "thread.read": {
    remembered: false,
    params: object({
      thread: BOARD,
      before: nullable(BOARD),
      limit: number({ min: 1, max: MAX_THREAD_PAGE, whole: true }),
    }),
    reply: THREAD_PAGE,
  },
  "replay.open": {
    remembered: true,
    params: object({ board: BOARD }),
    reply: REPLAY_SESSION,
  },
  "replay.seek": {
    remembered: false,
    params: object({
      session: REPLAY_SESSION_ID,
      at: REPLAY_PLAYHEAD,
      full: optional(boolean("The whole board rather than what differs from the last frame")),
    }),
    reply: nothing("Nothing; the frame arrives on the replay topic, or none for a superseded seek"),
  },
  "replay.timeline": {
    remembered: false,
    params: object({
      session: REPLAY_SESSION_ID,
      from: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
      limit: number({ min: 1, max: MAX_TIMELINE_PAGE, whole: true }),
      author: nullable(REPLAY_AUTHOR_FILTER),
      thread: optional(nullable(REPLAY_THREAD_FILTER)),
    }),
    reply: REPLAY_TIMELINE,
  },
  "replay.compare": {
    remembered: false,
    params: object({ session: REPLAY_SESSION_ID, from: REPLAY_PLAYHEAD, to: REPLAY_PLAYHEAD }),
    reply: REPLAY_COMPARISON,
  },
  "replay.close": {
    remembered: true,
    params: object({ session: REPLAY_SESSION_ID }),
    reply: nothing("Nothing"),
  },
  "content.window.open": {
    // A window reads and changes nothing; a retry opens another, and the page closes the first.
    remembered: false,
    params: object({
      board: BOARD,
      block: text({ max: 64, pattern: ITEM_ID_PATTERN }),
      request: anything("The window request; the content worker reads it as untrusted"),
    }),
    reply: CONTENT_WINDOW_SUBSCRIPTION,
  },
  "content.window.close": {
    remembered: false,
    params: object({ board: BOARD, subscription: CONTENT_WINDOW_SUBSCRIPTION }),
    reply: nothing("Nothing; closing a window that is not open does nothing"),
  },
  "search.query": {
    // A query reads and changes nothing, so a retry asks again.
    remembered: false,
    params: object({
      query: text({ max: MAX_SEARCH_QUERY }),
      limit: number({ min: 1, max: MAX_SEARCH_HITS, whole: true }),
      kinds: optional(nullable(list(SEARCH_KIND, { max: MAX_SEARCH_KINDS }))),
      boards: optional(nullable(list(BOARD, { max: 10_000 }))),
    }),
    reply: SEARCH_RESULTS,
  },
  "search.describe": { remembered: false, params: SEARCH_DESCRIBE_PARAMS, reply: SEARCH_DESCRIBED },
  "image.store": {
    // Storing the same bytes again writes nothing, so a retry runs again; a 30 MB file is never
    // kept for one.
    remembered: false,
    reply: object(IMAGE_ASSET_FIELDS),
    params: object({ data: IMAGE_DATA }),
  },
  "image.read": {
    remembered: false,
    reply: object({ data: IMAGE_DATA }),
    params: object({ asset: text({ max: 69, pattern: IMAGE_ASSET_PATTERN }) }),
  },
  "file.store": {
    // Storing the same bytes again writes nothing, so a retry runs again; a 100 MB file is never
    // kept for one (#1411).
    remembered: false,
    reply: object(ROW_FILE_FIELDS),
    params: object({ data: ROW_FILE_DATA, name: ROW_FILE_GIVEN_NAME }),
  },
  "board.image.answer": {
    // A second answer to the same request finds it settled and changes nothing.
    remembered: false,
    reply: nothing("Nothing; the agent is answered"),
    params: IMAGE_ANSWER,
  },
  "board.vote": {
    remembered: false,
    reply: WRITE_RESULT,
    params: VOTE_STEP,
  },
  "board.presence": {
    remembered: false,
    reply: nothing("Nothing; the board's presence event carries it to everyone"),
    params: object({
      board: BOARD,
      cursor: nullable(object({ x: COORDINATE, y: COORDINATE })),
      selection: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_LOCK_BLOCKS }),
      view: optional(WRITER_VIEW),
      summon: optional(SUMMON_COUNT),
      bring: optional(BRING),
      follows: optional(FOLLOWS),
      chat: optional(CHAT_TEXT),
      floating: optional(FLOATING),
      timer: optional(TIMER),
    }),
  },
  "solve.suggest": {
    remembered: false,
    reply: object(NOTE_SUGGESTIONS_FIELDS),
    params: object(SUGGEST_REQUEST_FIELDS),
  },
  "solve.tokens": {
    remembered: false,
    reply: object(NOTE_TOKENS_FIELDS),
    params: object(TOKENS_REQUEST_FIELDS),
  },
});

/**
 * The name of a method the Core API serves.
 */
export type CoreMethodName = keyof typeof CORE_METHOD_TABLE;

/**
 * What a method answers when it succeeds, typed from its `reply` schema: what a client reads
 * the reply's `value` as.
 */
export type CoreMethodReply<Name extends CoreMethodName> = validation.Infer<
  (typeof CORE_METHOD_TABLE)[Name]["reply"]
>;

/**
 * Every method, by name.
 */
export const CORE_METHODS: ReadonlyMap<string, CoreMethod> = new Map<string, CoreMethod>(
  Object.entries(CORE_METHOD_TABLE),
);

/**
 * One event a topic may send. What it is, in words, is in `coreApiDescriptions.ts`.
 */
export interface CoreEventKind {
  readonly topic: TopicKind;
  readonly data: Schema<unknown>;
}

/**
 * Every event, by name. A topic's first event is its snapshot.
 */
export const CORE_EVENTS: ReadonlyMap<string, CoreEventKind> = new Map<string, CoreEventKind>([
  ["board.snapshot", { topic: "board", data: BOARD_SNAPSHOT }],
  ["board.patch", { topic: "board", data: BOARD_PATCH }],
  ["board.locks", {
    topic: "board",
    data: BOARD_LOCKS,
  }],
  ["board.votes", {
    topic: "board",
    data: BOARD_VOTES,
  }],
  ["board.presence", {
    topic: "board",
    data: BOARD_PRESENCE,
  }],
  ["board.results", { topic: "board", data: BOARD_RESULTS }],
  ["board.content.window", {
    topic: "board",
    data: object({
      board: BOARD,
      subscription: CONTENT_WINDOW_SUBSCRIPTION,
      message: anything("A window, a patch, a refusal or the end; the page reads it"),
    }),
  }],
  ["board.image.request", {
    topic: "board",
    data: IMAGE_REQUEST,
  }],
  ["board.reloaded", {
    topic: "board",
    data: object({ board: BOARD }),
  }],
  ["connections.snapshot", {
    topic: "connections",
    data: CONNECTIONS_SNAPSHOT,
  }],
  ["connections.changed", {
    topic: "connections",
    data: CONNECTIONS_BATCH,
  }],
  ["app.snapshot", { topic: "app", data: APP_SNAPSHOT }],
  ["app.changed", {
    topic: "app",
    data: object({}),
  }],
  ["app.build", {
    topic: "app",
    data: APP_BUILD,
  }],
  ["agent.approvals", {
    topic: "app",
    data: AGENT_APPROVALS,
  }],
  ["vault.shown", {
    topic: "app",
    data: VAULT_SHOWN,
  }],
  ["export.progress", {
    topic: "app",
    data: EXPORT_PROGRESS_COUNTS,
  }],
  ["folder.waiting", {
    topic: "app",
    data: FOLDER_WAITING,
  }],
  ["vault.snapshot", {
    topic: "vault",
    data: VAULT_SNAPSHOT,
  }],
  ["vault.tree", { topic: "vault", data: VAULT_TREE }],
  ["vault.summary", { topic: "vault", data: VAULT_SUMMARY }],
  ["vault.preview", {
    topic: "vault",
    data: VAULT_PREVIEW,
  }],
  ["vault.removed", { topic: "vault", data: VAULT_REMOVED }],
  ["vault.health", {
    topic: "vault",
    data: VAULT_HEALTH_CHANGED,
  }],
  ["boards.working", {
    topic: "vault",
    data: BOARDS_WORKING,
  }],
  ["activity.snapshot", {
    topic: "activity",
    data: ACTIVITY_SNAPSHOT,
  }],
  ["activity.added", {
    topic: "activity",
    data: ACTIVITY_ADDED,
  }],
  ["thread.snapshot", {
    topic: "thread",
    data: THREAD_SNAPSHOT,
  }],
  ["thread.message", {
    topic: "thread",
    data: THREAD_MESSAGE_POSTED,
  }],
  ...RUN_EVENT_KINDS,
  ["replay.snapshot", {
    topic: "replay",
    data: REPLAY_SESSION,
  }],
  ["replay.frame", {
    topic: "replay",
    data: REPLAY_FRAME,
  }],
  ["replay.closed", {
    topic: "replay",
    data: object({ session: REPLAY_SESSION_ID, reason: oneOf(REPLAY_CLOSE_REASONS) }),
  }],
]);

/**
 * A client message as read: a request with its parameters read by its method, or a
 * subscription change with its topic read.
 */
export type ReadClientMessage =
  | (CoreRequest & { readonly method: string })
  | (CoreSubscribe & { readonly parsed: ParsedTopic })
  | (CoreUnsubscribe & { readonly parsed: ParsedTopic });

/**
 * A refusal while reading, with the request id when one could be read.
 */
export interface CoreRefusal {
  readonly id: number | null;
  readonly code: CoreErrorCode;
  readonly message: string;
}

/**
 * A message's `id`, read without reading anything else in it.
 */
const ID_FIELD = validation.fieldsOf({
  id: validation.number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A message's `type`, read without reading anything else in it.
 */
const TYPE_FIELD = validation.fieldsOf({ type: validation.text({ max: 100_000 }) });

/**
 * A reply's `ok` flag, which says which of its two shapes it has.
 */
const OK_FIELD = validation.fieldsOf({ ok: validation.boolean() });

/**
 * The id of an untrusted message, or null when it has no valid one.
 */
function readId(value: unknown): number | null {
  const read = validation.check(ID_FIELD, value);
  return read.ok ? read.value.id : null;
}

/**
 * The type of an untrusted message, or null when it has no text type.
 */
function readType(value: unknown): string | null {
  const read = validation.check(TYPE_FIELD, value);
  return read.ok ? read.value.type : null;
}

/**
 * Reads an untrusted client message: its envelope, then a request's parameters against its
 * method or a subscription's topic. Anything else is refused with a code and a message.
 */
export function readCoreClientMessage(
  value: unknown,
): { ok: true; value: ReadClientMessage } | { ok: false; refusal: CoreRefusal } {
  const id = readId(value);
  const refusal = (code: CoreErrorCode, message: string) =>
    ({ ok: false, refusal: { id, code, message: message.slice(0, MAX_CORE_ERROR) } }) as const;
  const type = readType(value);
  if (type !== "request" && type !== "subscribe" && type !== "unsubscribe") {
    return refusal("invalid_message", "a message is a request, a subscribe or an unsubscribe");
  }
  try {
    // The envelope first, then what depends on it: the method's parameters, or the topic.
    if (type === "request") {
      const request = CORE_CLIENT_SCHEMAS.request.read(value, "message");
      const method = CORE_METHODS.get(request.method);
      if (method === undefined) return refusal("unknown_method", `no method ${request.method}`);
      const params = method.params.read(request.params, "params");
      return { ok: true, value: { ...request, params } };
    }
    const message = type === "subscribe"
      ? CORE_CLIENT_SCHEMAS.subscribe.read(value, "message")
      : CORE_CLIENT_SCHEMAS.unsubscribe.read(value, "message");
    const parsed = parseTopic(message.topic);
    if (parsed === null) return refusal("unknown_topic", `no topic ${message.topic}`);
    const read: ReadClientMessage = { ...message, parsed };
    return { ok: true, value: read };
  } catch (error) {
    if (error instanceof InputError) return refusal("invalid_message", error.message);
    throw error;
  }
}

/**
 * Reads an untrusted message from the core: a reply, or an event whose data is read against
 * its event's schema (an event this build does not know is refused, never guessed at).
 */
export function readCoreServerMessage(value: unknown): ParseResult<CoreServerMessage> {
  try {
    const type = readType(value);
    if (type === "event") {
      const event = CORE_SERVER_SCHEMAS.event.read(value, "event");
      const kind = CORE_EVENTS.get(event.name);
      if (kind === undefined) return refuse("unknown_type", `no event ${event.name}`);
      const topic = parseTopic(event.topic);
      if (topic === null || topic.kind !== kind.topic) {
        return refuse("invalid_message", `${event.name} is not sent on ${event.topic}`);
      }
      return ok({ ...event, type: "event", data: kind.data.read(event.data, "data") });
    }
    if (type !== "reply") return refuse("invalid_message", "a message is a reply or an event");
    return ok(readReply(value));
  } catch (error) {
    if (error instanceof InputError) return refuse("invalid_message", error.message);
    throw error;
  }
}

/**
 * Reads a reply, whose `ok` says which of the two shapes it has.
 */
function readReply(value: unknown): CoreReply {
  const flag = validation.check(OK_FIELD, value);
  if (flag.ok && flag.value.ok) {
    const reply = CORE_SERVER_SCHEMAS.replied.read(value, "reply");
    return { type: "reply", id: reply.id, ok: true, value: reply.value };
  }
  const reply = CORE_SERVER_SCHEMAS.refused.read(value, "reply");
  return { type: "reply", id: reply.id, ok: false, error: reply.error };
}
