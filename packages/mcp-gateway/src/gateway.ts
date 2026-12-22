/**
 * @module
 * The MCP gateway (docs/architecture/mcp.md): the one local endpoint agents connect to. It
 * speaks MCP over JSON-RPC, keeps one light session per agent, and turns tool calls and
 * resource reads into collaboration protocol requests on that agent's own connection to each
 * board, so every agent writes under its own name and within its own scope.
 *
 * The gateway does not know how messages reach it: the HTTP server (http.ts) and the stdio
 * shim (stdio.ts) hand it parsed messages and deliver what it answers.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Gateway
 *   participant Actor as Board actor
 *   Agent->>Gateway: initialize
 *   Gateway-->>Agent: session id, tools and resources offered
 *   Agent->>Gateway: tools/call board_block_move
 *   Gateway->>Actor: hello as the agent, subscribe (first use only)
 *   Gateway->>Actor: run board.block.move
 *   Actor-->>Gateway: done, change 12
 *   Gateway-->>Agent: Done. The board is at change 12.
 *   Actor-->>Gateway: changes (to every subscriber)
 *   Gateway-->>Agent: notifications/resources/updated, blocks touched
 * ```
 */
import { cutText } from "@notorious/mcp-code-mode";
import { type CommandRegistry, createRegistry } from "@notorious/commands";
import { type McpMode, type MentionedMessage, ReusedRequestId } from "@notorious/protocol";
import { outsideName, writerName } from "./agentNames.ts";
import { MentionLimit, mentionMeta, mentionText } from "./mentionDelivery.ts";
import { check, dictionary, ownField, unknownValue } from "@notorious/validation";
import { UnexpectedError } from "@notorious/validation/errors";
import { logError, loggedFallback } from "@notorious/validation/errorReports";
import {
  errorResponse,
  ERRORS,
  type Incoming,
  type Request,
  type Response,
  resultResponse,
} from "./jsonRpc.ts";
import { ConnectionsFollow, type ConnectionsRunner } from "./connectionsResource.ts";
import { PeopleWatch } from "./peopleResource.ts";
import {
  boardUri,
  linkTouched,
  listResources,
  readAddress,
  readResource,
  RESOURCE_TEMPLATES,
} from "./resources.ts";
import { type BoardConnection, ConnectionError } from "./boardConnection.ts";
import {
  AgentSession,
  type Budget,
  type Connect,
  DEFAULT_BUDGET,
  type Scope,
  scopeVault,
} from "./session.ts";
import type { RenderRunner } from "./renderTool.ts";
import {
  latestByBoard,
  NOTHING_MOVED,
  type ThreadDecision,
  type ThreadMove,
  withThreadNotice,
} from "./threadMove.ts";
import type { ThreadRunner } from "./threadTools.ts";
import {
  DEFAULT_WRITE_BUDGET,
  WriteBudget,
  type WriteBudgetLimits,
  type WriteLedgerStore,
} from "./writeBudget.ts";
import type { BoardDirectory } from "./boardDirectory.ts";
import {
  type AccessRequest,
  callTool,
  changesSomething,
  type FindRunner,
  listTools,
  mcpResult,
  refused,
  type Tool,
  type ToolContext,
  type VaultRunner,
  type WindowRunner,
} from "./tools.ts";
import { CANCEL_NOTIFICATION, canceledRequest, cancelRun } from "./runCancel.ts";
import { outsideAnswer } from "./outsideAnswer.ts";
import { idlestSession, sweepSessions } from "./sessionIdle.ts";
import { progressSinkFor } from "./runProgress.ts";
import { failedToolCall } from "./runKeys.ts";
import { GatewayRunTransaction } from "./runTransaction.ts";
import {
  API_URI,
  apiResources,
  APP_CODE_MODE,
  appliesRun,
  callCodeModeTool,
  CodeModeRunner,
  codeModeTools,
  readApiResource,
  sessionApi,
} from "./codeModeTools.ts";
import { GATEWAY_VERSION } from "./gatewayVersion.ts";

/**
 * The refusal for a tool the gateway does not offer: its name when it is text, at most 64
 * characters of it, and a plain word when it is not, never an object's `[object Object]` (#797).
 * A tool a held feature keeps out (ADR-0421) is answered with the words `held` gives, so the
 * agent is told the tool is held back until a later release, not that it never existed.
 */
export function unknownTool(name: unknown, held: string | null = null): string {
  if (typeof name !== "string") return "a tool name is text";
  return held ?? `unknown tool ${cutText(name, 64)}`;
}

/**
 * The MCP versions the gateway speaks, newest first.
 */
export const MCP_VERSIONS = Object.freeze(["2025-11-25", "2025-06-18", "2025-03-26"]);

/**
 * The JSON-RPC error MCP uses for a resource that does not exist.
 */
const RESOURCE_NOT_FOUND = -32002;

/**
 * The most sessions one gateway keeps.
 */
export const MAX_AGENT_SESSIONS = 200;

/**
 * The most resources one session may follow at once (#793). Each is checked on every batch of
 * changes to a board the session holds, so the count is kept small.
 */
export const MAX_SUBSCRIPTIONS = 256;

/**
 * Who an agent is and what it may reach, decided by whoever lets it connect.
 */
export interface Access {
  /**
   * The name shown beside the agent's changes; the client's own name when not given.
   */
  readonly name?: string;
  readonly scope: Scope;
  /**
   * The id of the agent the person added whose key this is (ADR-0361); the session is named by
   * that agent, never by what its client reports.
   */
  readonly agent?: string;
  /**
   * How the agent is offered the commands (ADR-0413); one tool per command when not given.
   */
  readonly mcpMode?: McpMode;
}

/**
 * Who a session is for, as the host knows the agent: the name it works under, the vault its
 * scope names (null when it names none and works in the vault on screen), and the id of the
 * agent whose key started it (null for one let in another way).
 */
export interface SessionAgent {
  readonly name: string;
  readonly vault: string | null;
  readonly agent: string | null;
}

/**
 * What a gateway needs.
 */
export interface GatewayOptions extends Pick<ToolContext, "solve"> {
  readonly boards: BoardDirectory;
  /**
   * Where Code Mode's scripts run (ADR-0413); the app's one runner, APP_CODE_MODE, unless given.
   */
  readonly codeMode?: CodeModeRunner;
  readonly connect: Connect;
  /**
   * The app's version, reported in `serverInfo` when an agent connects; GATEWAY_VERSION unless given.
   */
  readonly version?: string;
  readonly registry?: CommandRegistry;
  /**
   * Runs window commands; without it, they are not offered as tools.
   */
  readonly window?: WindowRunner;
  /**
   * Runs vault commands; without it, they are not offered as tools.
   */
  readonly vault?: VaultRunner;
  /**
   * Finds words on a board with the search index, for `board.find`; without it, that tool
   * refuses.
   */
  readonly find?: FindRunner;
  /**
   * Asks the person whether an agent may reach more; without it, agents cannot ask.
   */
  readonly requestAccess?: AccessRequest;
  readonly budget?: Budget;
  /**
   * The limits of each vault's agent write budget (#1755); the defaults when not given.
   */
  readonly writeBudget?: WriteBudgetLimits;
  /**
   * Where each vault's ledger of what agents added is kept between runs (#1755); in memory only
   * when not given.
   */
  readonly writeLedger?: WriteLedgerStore;
  readonly now?: () => number;
  /**
   * Posts to and reads threads and the activity log for agents; without it, the thread tools
   * are not offered.
   */
  readonly threads?: ThreadRunner;
  /**
   * Asks the window showing a board for a picture of blocks on it (#660, ADR-0142); without it,
   * render commands are not offered.
   */
  readonly render?: RenderRunner;
  /**
   * Tells agents what happened to a board's connectors, as the board's `connections` resource
   * (#531, ADR-0201); without it, that resource refuses.
   */
  readonly connections?: ConnectionsRunner;
  /**
   * Makes the id of each new session's thread; a random UUID unless given. The core gives
   * vault ids, so a thread's id can name its own document in the vault later (ADR-0053).
   */
  readonly newThread?: () => string;
  /**
   * True for the gateway the core runs the built-in agent through (#1441, ADR-0337): its sessions
   * keep BUILT_IN_MARK in their names. Every other gateway takes the mark off a name that claims
   * it, so an outside agent never reads as the built-in one.
   */
  readonly builtIn?: boolean;
}

/**
 * Sends a notification to an agent: a JSON-RPC message without an id.
 */
export type Notify = (message: Readonly<Record<string, unknown>>) => void;

/**
 * The name an `initialize` request's client reports: its title, else its name, else nothing.
 */
export function reportedClientName(params: Readonly<Record<string, unknown>>): string {
  const client = objectField(params, "clientInfo");
  for (const key of ["title", "name"]) {
    const value = ownField(client, key);
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "";
}

/**
 * An object field of the params, such as a tool call's `arguments`: a plain object whose field
 * names are not known ahead.
 */
const OBJECT_FIELD = dictionary(unknownValue(), { max: 1_000 });

/**
 * Reads a plain object field of the params, or an empty object when it is missing or is not
 * one (a list, a value made from another prototype, or one with a field named `__proto__`).
 */
function objectField(
  params: Readonly<Record<string, unknown>>,
  key: string,
): Readonly<Record<string, unknown>> {
  const read = check(OBJECT_FIELD, ownField(params, key));
  return read.ok ? read.value : {};
}

/**
 * The answer to `initialize`: the version both sides speak, what the gateway offers, and a
 * few lines telling the agent where to start.
 */
function welcome(
  params: Readonly<Record<string, unknown>>,
  codeInstructions: string | null,
  version: string,
): Readonly<Record<string, unknown>> {
  const asked = params["protocolVersion"];
  return {
    protocolVersion: MCP_VERSIONS.find((known) => known === asked) ?? MCP_VERSIONS[0],
    capabilities: {
      tools: { listChanged: true },
      resources: { subscribe: true, listChanged: false },
    },
    serverInfo: { name: "notorious", title: "Notorious", version },
    // A key in Code Mode is told the API's preamble; any other, where the tools start.
    instructions: codeInstructions ??
      "Notorious boards hold notes, stickies and frames joined by connectors. " +
        "Call board_list for the boards you may use, read one with board_block_read, and " +
        "change it with the board_ tools or many edits at once with board_batch. Lock " +
        "blocks with board_lock_acquire before long work on them.",
  };
}

/**
 * The local MCP gateway.
 */
export class McpGateway {
  readonly #context: ToolContext;
  readonly #connect: Connect;
  readonly #budget: Budget;
  readonly #writeLimits: WriteBudgetLimits;
  readonly #writeBudgets = new Map<string, WriteBudget>();
  readonly #writeLedger: WriteLedgerStore | null;
  readonly #now: () => number;
  readonly #newThread: () => string;
  readonly #builtIn: boolean;
  readonly #version: string;
  readonly #connections: ConnectionsRunner | undefined;
  /**
   * Each session's follows of boards' connections (#531) and watches of boards' people (#1254),
   * by session and resource address.
   */
  readonly #follows = new Map<string, Map<string, ConnectionsFollow | PeopleWatch>>();
  readonly #sessions = new Map<string, AgentSession>();
  readonly #mentionLimits = new Map<string, MentionLimit>();
  readonly #notify = new Map<string, Notify>();
  /**
   * Who hears when a session ends, however it ended (#798).
   */
  readonly #closedListeners = new Set<(session: AgentSession) => void>();
  /**
   * Where Code Mode's scripts run, its loader made at the first run (ADR-0413).
   */
  readonly #codeMode: CodeModeRunner;
  #codeModeReleased = false;

  constructor(options: GatewayOptions) {
    this.#context = {
      registry: options.registry ?? createRegistry(),
      boards: options.boards,
      window: options.window,
      vault: options.vault,
      find: options.find,
      solve: options.solve,
      requestAccess: options.requestAccess,
      threads: options.threads,
      render: options.render,
      // A scope that grew changes the tools: the client is told to list them again.
      toolsChanged: (session) =>
        this.#notify.get(session.id)?.({
          jsonrpc: "2.0",
          method: "notifications/tools/list_changed",
        }),
    };
    // A plugin turned on or off changes the tools: every client is told to list them again.
    this.#context.registry.onChange(() => {
      for (const notify of this.#notify.values()) {
        notify({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      }
    });
    this.#connect = options.connect;
    this.#connections = options.connections;
    this.#budget = options.budget ?? DEFAULT_BUDGET;
    this.#writeLimits = options.writeBudget ?? DEFAULT_WRITE_BUDGET;
    this.#writeLedger = options.writeLedger ?? null;
    this.#now = options.now ?? Date.now;
    this.#newThread = options.newThread ?? (() => crypto.randomUUID());
    this.#builtIn = options.builtIn === true;
    this.#version = options.version ?? GATEWAY_VERSION;
    this.#codeMode = (options.codeMode ?? APP_CODE_MODE).use();
  }

  /**
   * Starts a session from an `initialize` request. Answers the session and the response, or
   * undefined for the session when the gateway holds no more.
   */
  initialize(
    access: Access,
    request: Request,
  ): { readonly session: AgentSession | undefined; readonly response: Response } {
    const refuse = (code: number, message: string) => ({
      session: undefined,
      response: errorResponse(request.id, code, message),
    });
    if (request.method !== "initialize") return refuse(ERRORS.invalidRequest, "initialize first");
    // Idle sessions go first, so a full gateway makes room before it turns anyone away.
    this.sweep();
    if (this.#sessions.size >= MAX_AGENT_SESSIONS) {
      // The session unused the longest goes first, but only one that has let go already.
      const idlest = idlestSession(this.#sessions.values(), this.#now());
      if (idlest === undefined) {
        return refuse(ERRORS.internal, "the gateway holds no more sessions");
      }
      void this.close(idlest);
    }
    const session = this.#newSession(access, objectField(request.params, "clientInfo"));
    this.#sessions.set(session.id, session);
    const code = session.mcpMode === "code" ? sessionApi(this.#context, session).preamble : null;
    return {
      session,
      response: resultResponse(request.id, welcome(request.params, code, this.#version)),
    };
  }

  /**
   * A session for an agent, named by its access or, failing that, by its client.
   */
  /**
   * The agent write budget of `vault` on this device (#1755), one for every agent working in it;
   * a session with no vault in its scope shares one of its own.
   */
  writeBudgetOf(vault: string | null): WriteBudget {
    const key = vault ?? "";
    const known = this.#writeBudgets.get(key);
    if (known !== undefined) return known;
    const made = new WriteBudget(this.#writeLimits, this.#now);
    this.#writeBudgets.set(key, made);
    // What agents added before the app last stopped counts again, and each charge is kept.
    if (this.#writeLedger !== null) made.keepIn(this.#writeLedger, vault);
    return made;
  }

  #newSession(access: Access, client: Readonly<Record<string, unknown>>): AgentSession {
    const name = writerName(access.name, ownField(client, "title"), ownField(client, "name"));
    return new AgentSession({
      name: this.#builtIn ? name : outsideName(name),
      ...(access.agent === undefined ? {} : { agent: access.agent }),
      ...(access.mcpMode === undefined ? {} : { mcpMode: access.mcpMode }),
      scope: access.scope,
      budget: this.#budget,
      writeBudgets: (vault) => this.writeBudgetOf(vault),
      connect: this.#connect,
      events: {
        // A batch updates the board's contents and its activity; a lock change, its locks.
        changed: (owner, board, seq, blocks) => {
          const meta = { "notorious/seq": seq, "notorious/blocks": blocks };
          this.#updated(owner, boardUri(board), meta);
          this.#updated(owner, boardUri(board, "activity"), meta);
          // A block link the agent follows hears of a batch that touched one of its blocks.
          for (const uri of owner.subscriptions) {
            if (linkTouched(uri, board, blocks)) this.#updated(owner, uri, meta);
          }
        },
        locksChanged: (owner, board) => this.#updated(owner, boardUri(board, "locks"), {}),
        commentsChanged: (owner, board) => this.#updated(owner, boardUri(board, "comments"), {}),
        // Presence reaches only a people watch, which tells the agent what matters (#1254).
        presenceChanged: (owner, board, presence, own) => {
          const watch = this.#follows.get(owner.id)?.get(boardUri(board, "people"));
          if (watch instanceof PeopleWatch) watch.hear(presence, own);
        },
        mentioned: (owner, message) => this.#mentioned(owner, message),
        wants: (owner, board) =>
          [...owner.subscriptions].some((uri) => readAddress(uri)?.board === board),
      },
      now: this.#now(),
      thread: this.#newThread(),
    });
  }

  /**
   * Whether an `initialize` would be given a session now: idle sessions are ended first, as an
   * `initialize` does, so a full gateway is known before anyone is asked about an agent (#796).
   */
  admits(): boolean {
    this.sweep();
    return this.#sessions.size < MAX_AGENT_SESSIONS ||
      idlestSession(this.#sessions.values(), this.#now()) !== undefined;
  }

  /**
   * Notes that a session's event stream closed, so the time it is away counts from now (ADR-0665).
   */
  streamClosed(session: AgentSession): void {
    session.streaming = false;
    session.streamClosedAt = this.#now();
  }

  /**
   * Calls `listener` with each session as it ends: closed by its client, swept as idle, or
   * closed with the gateway. Answers the function that stops it (#798).
   */
  onClosed(listener: (session: AgentSession) => void): () => void {
    this.#closedListeners.add(listener);
    return () => {
      this.#closedListeners.delete(listener);
    };
  }

  /**
   * A session by id, or undefined.
   */
  session(id: string | null): AgentSession | undefined {
    return id === null ? undefined : this.#sessions.get(id);
  }

  /**
   * A new run transaction for one Code Mode run of `session` (ADR-0413): its bindings run the
   * agent's scoped commands as a tool call does, and its writes land in one change on one board.
   */
  runTransaction(session: AgentSession): GatewayRunTransaction {
    return new GatewayRunTransaction(this.#context, session);
  }

  /**
   * Where the session's notifications go; null stops them.
   */
  attach(session: AgentSession, notify: Notify | null): void {
    if (notify === null) this.#notify.delete(session.id);
    else this.#notify.set(session.id, notify);
  }

  /**
   * Tells an agent whose event stream was gone too long to be sent what it missed that every
   * resource it follows changed, so it reads each again (#269).
   */
  resumed(session: AgentSession): void {
    for (const uri of session.subscriptions) {
      this.#updated(session, uri, { "notorious/resumed": true });
    }
  }

  /**
   * Tells an agent a comment mentions it: a message on its thread, and a resource notification
   * when it follows the board's comments. Within MENTION_BURST a minute; the rest are left to
   * `board.comment.list`.
   */
  #mentioned(session: AgentSession, message: MentionedMessage): void {
    let limit = this.#mentionLimits.get(session.id);
    if (limit === undefined) {
      limit = new MentionLimit();
      this.#mentionLimits.set(session.id, limit);
    }
    if (!limit.allow(this.#now())) return;
    this.#updated(session, boardUri(message.board, "comments"), mentionMeta(message));
    // The thread message is best effort: a thread that cannot be posted to loses only this copy.
    // A refusal is passed over; anything else is logged.
    void this.#context.threads
      ?.post(
        session.thread,
        mentionText(message),
        "message",
        message.author.name,
        scopeVault(session.scope),
      )
      .catch((error) => loggedFallback(error, undefined, "agent"));
  }

  #updated(session: AgentSession, uri: string, meta: Readonly<Record<string, unknown>>): void {
    if (!session.subscriptions.has(uri)) return;
    this.#notify.get(session.id)?.({
      jsonrpc: "2.0",
      method: "notifications/resources/updated",
      params: { uri, _meta: meta },
    });
  }

  /**
   * Handles one message from a session's client. Answers the response to send, or null for
   * a notification or a response, which get none.
   */
  async handle(session: AgentSession, incoming: Incoming): Promise<Response | null> {
    session.lastActive = this.#now();
    switch (incoming.kind) {
      case "invalid":
        return incoming.response;
      case "response":
        return null;
      case "notification":
        if (incoming.notification.method === "notifications/initialized") {
          session.initialized = true;
        }
        // The client gave up on a request: a run it asked for ends and applies nothing.
        if (incoming.notification.method === CANCEL_NOTIFICATION) {
          const requestId = canceledRequest(incoming.notification.params);
          if (requestId !== undefined) cancelRun(session, requestId);
        }
        return null;
      case "request":
        try {
          return await this.#request(session, incoming.request);
        } catch (error) {
          // A failure the gateway did not foresee is answered, never left to hang the agent, and
          // logged with what it was, which the agent is not told.
          logError(UnexpectedError.from(error, "agent"));
          return errorResponse(
            incoming.request.id,
            ERRORS.internal,
            "the gateway could not do this",
          );
        }
    }
  }

  /**
   * The tools a session is offered. A key in Code Mode is offered Code Mode's tools alone; there
   * is no mix (ADR-0413).
   */
  #toolsOf(session: AgentSession): Tool[] {
    return session.mcpMode === "code"
      ? codeModeTools(this.#context, session)
      : listTools(this.#context, session);
  }

  /**
   * What an outside MCP client is sent for `response`, the answer to `incoming`: a refusal from a
   * tool that advertises an `outputSchema` without its `structuredContent` (outsideAnswer.ts).
   * `handle` keeps the refusal's fields, which the built-in agent reads.
   */
  forOutside(
    session: AgentSession,
    incoming: Incoming,
    response: Response | null,
  ): Response | null {
    return outsideAnswer(incoming, response, () => this.#toolsOf(session));
  }

  async #request(session: AgentSession, request: Request): Promise<Response> {
    const { id, method } = request;
    switch (method) {
      case "ping":
        return resultResponse(id, {});
      case "initialize":
        return errorResponse(id, ERRORS.invalidRequest, "this session is already initialized");
      // Tools: what the agent can do, and doing it.
      case "tools/list":
        return resultResponse(id, { tools: this.#toolsOf(session) });
      case "tools/call":
        return await this.#callTool(session, request);
      // Resources: what the agent can read and follow.
      case "resources/list": {
        const resources = await listResources(this.#context.boards, session);
        const api = session.mcpMode === "code" ? apiResources() : [];
        return resultResponse(id, { resources: [...resources, ...api] });
      }
      case "resources/templates/list":
        return resultResponse(id, { resourceTemplates: RESOURCE_TEMPLATES });
      case "resources/read":
        return await this.#readResource(session, request);
      case "resources/subscribe":
      case "resources/unsubscribe":
        return await this.#subscription(session, request, method === "resources/subscribe");
      default:
        return errorResponse(id, ERRORS.methodNotFound, `no method ${cutText(method, 64)}`);
    }
  }

  /**
   * Runs a tool. A call that changes something is answered once per request id: an agent that
   * lost the reply and sends the call again gets the first answer, and an id sent again with
   * other content is refused (#269).
   */
  async #callTool(session: AgentSession, request: Request): Promise<Response> {
    const { id, params } = request;
    // A retry answered from memory costs nothing: only a call that changes something, whose id
    // was answered before (#792). Anything else takes a call from the budget, a read sent again
    // with an id already used included, and a call refused for the budget is not remembered, so
    // it can be sent again.
    const changes = id !== null &&
      (changesSomething(this.#context, params["name"]) || appliesRun(session, params));
    if (!changes || !session.answers.has(id)) {
      const wait = session.spend(this.#now());
      if (wait !== null) {
        const tooMany = refused("rate_limited", "too many calls; wait and call again", [], wait);
        return resultResponse(id, tooMany);
      }
    }
    if (!changes) {
      return await this.#runTool(session, request);
    }
    let content: string;
    try {
      content = JSON.stringify(params);
    } catch (error) {
      // JSON.stringify throws a TypeError for a value it cannot write (a cycle, a BigInt): such a
      // call is run without being remembered. Anything else is not expected and goes on up.
      if (!(error instanceof TypeError)) throw error;
      return await this.#runTool(session, request);
    }
    try {
      const response = await session.answers.answer(
        id,
        content,
        () => this.#runTool(session, request),
      );
      // A run that failed applied nothing, so the same request id may run again.
      if (appliesRun(session, params) && failedToolCall(response)) session.answers.forget(id);
      return response;
    } catch (error) {
      if (!(error instanceof ReusedRequestId)) throw error;
      return errorResponse(id, ERRORS.invalidRequest, error.message);
    }
  }

  /**
   * Runs a tool and answers its result.
   */
  async #runTool(session: AgentSession, request: Request): Promise<Response> {
    const { id, params } = request;
    const args = ownField(params, "arguments") ?? {};
    const result = session.mcpMode === "code"
      ? await callCodeModeTool(
        this.#context,
        this.#codeMode,
        session,
        params["name"],
        args,
        id,
        progressSinkFor(params, this.#notify.get(session.id)),
      )
      : await callTool(this.#context, session, params["name"], args);
    if (result === undefined) {
      const held = this.#context.registry.held(params["name"]);
      return errorResponse(id, ERRORS.invalidParams, unknownTool(params["name"], held));
    }
    // The first answer after the person decided the session's thread says so (ADR-0173).
    const notice = session.takeMoveNotice();
    return resultResponse(
      id,
      mcpResult(notice === null ? result : withThreadNotice(result, notice)),
    );
  }

  /**
   * Reads a resource, after taking a call from the session's budget.
   */
  async #readResource(session: AgentSession, request: Request): Promise<Response> {
    const { id, params } = request;
    const uri = params["uri"];
    if (session.mcpMode === "code" && typeof uri === "string" && uri.startsWith(API_URI)) {
      return this.#readApi(session, id, uri);
    }
    const address = readAddress(uri);
    if (address === undefined) return errorResponse(id, RESOURCE_NOT_FOUND, "no such resource");
    if (session.spend(this.#now()) !== null) {
      return errorResponse(id, ERRORS.internal, "too many calls; wait and read again");
    }
    const read = await readResource(
      this.#context.boards,
      session,
      address,
      this.#context.threads,
      this.#connections,
    );
    if ("json" in read) {
      return resultResponse(id, {
        contents: [{ uri, mimeType: "application/json", text: JSON.stringify(read.json) }],
      });
    }
    return errorResponse(id, RESOURCE_NOT_FOUND, read.content[0]?.text ?? "refused");
  }

  /**
   * Reads a Code Mode resource (ADR-0413), after taking a call from the session's budget.
   */
  #readApi(session: AgentSession, id: Request["id"], uri: string): Response {
    if (session.spend(this.#now()) !== null) {
      return errorResponse(id, ERRORS.internal, "too many calls; wait and read again");
    }
    const read = readApiResource(this.#context, session, uri);
    if (read === null) return errorResponse(id, RESOURCE_NOT_FOUND, "no such resource");
    return resultResponse(id, { contents: [{ uri, mimeType: read.mimeType, text: read.text }] });
  }

  /**
   * Subscribes to or unsubscribes from a resource. Subscribing to a board's resource connects
   * to the board, so its changes start to arrive.
   */
  async #subscription(session: AgentSession, request: Request, on: boolean): Promise<Response> {
    const { id, params } = request;
    const uri = params["uri"];
    const address = readAddress(uri);
    if (address === undefined || typeof uri !== "string") {
      return errorResponse(id, RESOURCE_NOT_FOUND, "no such resource");
    }
    if (!on) {
      session.subscriptions.delete(uri);
      this.#unfollow(session, uri);
      return resultResponse(id, {});
    }
    // A subscribe takes a call from the budget, and a session follows a bounded number (#793).
    if (session.spend(this.#now()) !== null) {
      return errorResponse(id, ERRORS.internal, "too many calls; wait and subscribe again");
    }
    if (!session.subscriptions.has(uri) && session.subscriptions.size >= MAX_SUBSCRIPTIONS) {
      const most = `you follow ${MAX_SUBSCRIPTIONS} resources already; unsubscribe from one first`;
      return errorResponse(id, ERRORS.invalidRequest, most);
    }
    // A board outside the agent's scope is refused; one inside it is connected to now.
    if (address.board !== null) {
      if (!session.mayUse(address.board)) {
        return errorResponse(id, RESOURCE_NOT_FOUND, `you may not use board ${address.board}`);
      }
      try {
        const connection = await session.connection(address.board);
        if (address.part === "people") this.#watchPeople(session, uri, connection);
      } catch (error) {
        // Only the board's own refusal is the agent's to read; any other failure names nothing
        // of the host, such as a vault's folder (#797).
        const message = error instanceof ConnectionError
          ? error.message
          : `board ${address.board} is not available to you`;
        return errorResponse(id, RESOURCE_NOT_FOUND, message);
      }
    }
    if (address.part === "connections" && address.board !== null) {
      if (!await this.#follow(session, address.board, uri)) {
        return errorResponse(id, RESOURCE_NOT_FOUND, "connector events are not available here");
      }
    }
    session.subscriptions.add(uri);
    return resultResponse(id, {});
  }

  /**
   * Starts telling a session about a board's connector events at `uri`, replacing a follow it
   * had. Answers false when the core serves none or the board is outside the session's vault.
   * The session's share of notifications is its own: one busy board never slows another.
   */
  async #follow(session: AgentSession, board: string, uri: string): Promise<boolean> {
    const connections = this.#connections;
    if (connections === undefined) return false;
    const follow = new ConnectionsFollow((batch) =>
      this.#updated(session, uri, {
        "notorious/seq": batch.seq,
        "notorious/events": batch.events.length + batch.omitted,
      }), this.#now);
    const stop = await connections.listen(
      board,
      scopeVault(session.scope),
      (batch) => follow.hear(batch),
    ).catch((error) => loggedFallback(error, null, "agent"));
    // A session that ended while the core was asked follows nothing.
    if (stop === null || this.#sessions.get(session.id) !== session) {
      stop?.();
      return false;
    }
    follow.attach(stop);
    this.#unfollow(session, uri);
    let held = this.#follows.get(session.id);
    if (held === undefined) {
      held = new Map();
      this.#follows.set(session.id, held);
    }
    held.set(uri, follow);
    return true;
  }

  /**
   * Starts telling a session when who is on `connection`'s board, or who brings the agent, changes
   * (#1254), replacing a watch it had of `uri`. The watch starts from the presence the connection
   * holds now, which the agent is taken to know, since it can read it.
   */
  #watchPeople(session: AgentSession, uri: string, connection: BoardConnection): void {
    // A session that ended while its board was connected to watches nothing.
    if (this.#sessions.get(session.id) !== session) return;
    this.#unfollow(session, uri);
    const watch = new PeopleWatch(
      {
        send: (meta) =>
          this.#updated(session, uri, {
            "notorious/bringingYou": meta.bringingYou,
            "notorious/people": meta.people,
          }),
        now: this.#now,
        after: (ms, run) => {
          const timer = setTimeout(run, ms);
          return () => clearTimeout(timer);
        },
      },
      connection.presence,
      connection.session,
    );
    let held = this.#follows.get(session.id);
    if (held === undefined) {
      held = new Map();
      this.#follows.set(session.id, held);
    }
    held.set(uri, watch);
  }

  /**
   * Stops telling a session about the connector events or the people at `uri`.
   */
  #unfollow(session: AgentSession, uri: string): void {
    const held = this.#follows.get(session.id);
    held?.get(uri)?.stop();
    held?.delete(uri);
    if (held?.size === 0) this.#follows.delete(session.id);
  }

  /**
   * Ends a session, releasing its locks.
   */
  async close(session: AgentSession): Promise<void> {
    // A run under way ends with its session, whoever ended it: a revoked key keeps no core busy.
    cancelRun(session);
    // So does the script session the conversation kept (ADR-0413 decision 16).
    this.#codeMode.endSessions({ session: session.id }, "ended");
    // Only a session the gateway still holds is heard of as ending, so it is heard of once.
    if (this.#sessions.get(session.id) === session) {
      this.#sessions.delete(session.id);
      this.#mentionLimits.delete(session.id);
      this.#notify.delete(session.id);
      for (const follow of this.#follows.get(session.id)?.values() ?? []) follow.stop();
      this.#follows.delete(session.id);
      // A listener that throws is passed over, so one never keeps the session's locks held.
      for (const listener of [...this.#closedListeners]) {
        try {
          listener(session);
        } catch (error) {
          // The other listeners still hear of it, and the failure is logged.
          logError(UnexpectedError.from(error, "agent"));
        }
      }
    }
    await session.close();
  }

  /**
   * Lets go of the locks and presence of every session unused for longer than SESSION_IDLE_MS,
   * and ends the ones unused for SESSION_END_MS with no event stream open (ADR-0665).
   */
  sweep(): void {
    sweepSessions(this.#sessions.values(), this.#now(), (session) => void this.close(session));
  }

  /**
   * How many sessions are open.
   */
  get size(): number {
    return this.#sessions.size;
  }

  /**
   * Ends every session whose agent `revoked` picks, releasing its locks and its event stream:
   * the person took back what they let that agent reach (#841). The sessions are picked before
   * any ends, so a pick that fails ends none. Answers how many ended.
   */
  async closeAgents(revoked: (agent: SessionAgent) => boolean): Promise<number> {
    const ending = [...this.#sessions.values()].filter((session) =>
      revoked({ name: session.name, vault: scopeVault(session.scope), agent: session.agent })
    );
    // A script session of a key the person took back is told as revoked, not as ended.
    for (const session of ending) this.#codeMode.endSessions({ session: session.id }, "revoked");
    await Promise.all(ending.map((session) => this.close(session)));
    return ending.length;
  }

  /**
   * Moves every session of agent `agent` to MCP mode `mode` (ADR-0413) and tells each client to
   * list its tools again; the sessions stay connected, with the scope and the locks they had.
   * Answers how many moved.
   */
  setAgentMode(agent: string, mode: McpMode): number {
    const moving = [...this.#sessions.values()].filter((session) =>
      session.agent === agent && session.mcpMode !== mode
    );
    for (const session of moving) {
      session.mcpMode = mode;
      // The run under way was asked for in the old mode, so it ends and applies nothing, and the
      // script session it kept goes with it.
      cancelRun(session);
      this.#codeMode.endSessions({ session: session.id }, "revoked");
      this.#notify.get(session.id)?.({
        jsonrpc: "2.0",
        method: "notifications/tools/list_changed",
      });
    }
    return moving.length;
  }

  /**
   * Moves every session working in `thread` to one new thread, after the person decided
   * `thread` (ADR-0173), so the work they do from now on can be accepted or discarded on its
   * own. Answers when each moved session's connections of `thread` have answered what was
   * already sent and closed, with the last change each board took on them. A session that
   * ends meanwhile moves nothing more.
   */
  async moveThread(thread: string, decision: ThreadDecision): Promise<ThreadMove> {
    const moving = [...this.#sessions.values()].filter((session) => session.thread === thread);
    if (moving.length === 0) return NOTHING_MOVED;
    // One new thread for all of them: work that read as one piece goes on as one piece.
    const next = this.#newThread();
    const landed = await Promise.all(moving.map((session) => session.moveThread(next, decision)));
    return { moved: moving.length, thread: next, landed: latestByBoard(landed.flat()) };
  }

  /**
   * Ends every session.
   */
  async closeAll(): Promise<void> {
    await Promise.all([...this.#sessions.values()].map((session) => this.close(session)));
    // The isolates Code Mode ran scripts in end with the last gateway that used them.
    if (this.#codeModeReleased) return;
    this.#codeModeReleased = true;
    await this.#codeMode.release();
  }
}
