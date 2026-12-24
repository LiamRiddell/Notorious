/**
 * @module
 * Where agents come in: the MCP gateway, composed with a collaboration server so each agent
 * session is its own client of that server. The gateway listens on 127.0.0.1 only.
 *
 * In tests the gateway reaches the server in process. In the app each board's connection is
 * one connection on the core's link to the board worker that hosts it (`BoardPool.connect`,
 * `TransportLink`, ADR-0032), so a batch every agent on a board is sent crosses once.
 */
import type { CollaborationServer } from "@notorious/collaboration-server";
import {
  type Access,
  type AccessCheck,
  type AccessRequest,
  type BoardDirectory,
  type Connect,
  type ConnectionsRunner,
  type FindRunner,
  MAX_AGENT_ACTIVITY,
  type McpEndpoint,
  McpGateway,
  type RenderRunner,
  serveMcp,
  type SolveRunner,
  type ThreadRunner,
  type VaultRunner,
  type WindowRunner,
  type WriteLedgerStore,
} from "@notorious/mcp-gateway";
import type { CommandRegistry } from "@notorious/commands";
import { inProcessPair } from "@notorious/protocol";
import { InvalidOperationError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { openOnFirstFreePort } from "./agentPort.ts";
import { newId } from "@notorious/vault";
import type { AppCore } from "./appCore.ts";
import { APP_VERSION } from "./appCoreTypes.ts";

/**
 * What the agent endpoint needs.
 */
export interface AgentEndpointOptions {
  /**
   * Where each vault's ledger of what agents added is kept between runs (#1755); in memory only
   * when left out.
   */
  readonly writeLedger?: WriteLedgerStore;
  /**
   * The commands the gateway offers as tools, which follow the plugins that are on (ADR-0357);
   * every command when left out.
   */
  readonly registry?: CommandRegistry;
  /**
   * Opens a connection to the collaboration server that hosts a board.
   */
  readonly connect: Connect;
  readonly boards: BoardDirectory;
  /**
   * Who may connect. Unless given, every local client may, with full access to every board.
   */
  readonly access?: AccessCheck;
  readonly port?: number;
  readonly window?: WindowRunner;
  /**
   * Runs vault commands, so agents scoped to the whole vault can make and rename boards.
   */
  readonly vault?: VaultRunner;
  /**
   * Finds words on a board with the search index, for `board.find`.
   */
  readonly find?: FindRunner;
  /**
   * Works notes out with Solve, for `board.note.read` and `board.export.files`.
   */
  readonly solve?: SolveRunner;
  /**
   * Asks the person whether a connected agent may reach more; without it, agents cannot ask.
   */
  readonly requestAccess?: AccessRequest;
  /**
   * Tells agents what happened to a board's connectors (#531, ADR-0201); without it, the
   * `connections` resource refuses.
   */
  readonly connections?: ConnectionsRunner;
  /**
   * Makes the id of each agent session's thread (ADR-0053).
   */
  readonly newThread?: () => string;
  /**
   * Posts to and reads threads and the activity log, so agents can narrate their work
   * (ADR-0056); without it, the thread tools are not offered.
   */
  readonly threads?: ThreadRunner;
  /**
   * Asks the window showing a board for a picture of blocks on it (#660, ADR-0142); without it,
   * render commands are not offered.
   */
  readonly render?: RenderRunner;
}

/**
 * The runners of the core that every agent gateway takes, the outside agents' endpoint and the
 * built-in agent's alike: its boards, vaults, search, Solve, access, threads, pictures and
 * connections, so both reach the same things. The built-in agent's gateway is made `withThreads`
 * false: its run keeps its own thread, and it never posts to or reads another (agent chat step 7).
 */
export function agentRunners(
  core: AppCore,
  withThreads = true,
): Omit<AgentEndpointOptions, "access" | "port" | "registry" | "writeLedger"> {
  return {
    connect: (board, vault, scope) => core.connectAgent(board, vault, scope),
    boards: {
      list: (vault) => core.agentBoards(vault),
      projects: (vault) => core.agentProjects(vault),
      vaultBoards: (vault) => core.agentVaultBoards(vault),
    },
    vault: core.agentVaultRunner,
    find: (board, query, kinds, vault) => core.agentFind(board, query, kinds, vault),
    solve: (board, notes) => core.agentSolve(board, notes),
    requestAccess: core.agentWiden,
    newThread: () => newId(),
    ...(withThreads ? { threads: agentThreads(core) } : {}),
    render: core.agentRender,
    connections: {
      read: (board, vault) => core.agentConnections(board, vault),
      listen: (board, vault, listener) => core.agentListenConnections(board, vault, listener),
    },
  };
}

/**
 * Full access to every board: the default for a person's own computer.
 */
export const FULL_ACCESS: Access = Object.freeze({
  scope: Object.freeze({ readOnly: false, boards: "all" as const }),
});

/**
 * An access check from a table of tokens, each with the agent's name and scope.
 */
export function tokenAccess(tokens: ReadonlyMap<string, Access>): AccessCheck {
  return (token) => (token === null ? null : tokens.get(token) ?? null);
}

/**
 * Connections to a collaboration server in this thread. Each call is one new connection, so
 * each agent session is its own writer.
 */
export function inProcessConnect(server: CollaborationServer): Connect {
  return () => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    return clientEnd;
  };
}

/**
 * The thread tools' runner over the core: an agent posts as itself, an agent, and reads the
 * activity log in pages of at most MAX_AGENT_ACTIVITY.
 */
export function agentThreads(
  core: Pick<AppCore, "threadPost" | "threadRead" | "agentActivity" | "agentMessage">,
): ThreadRunner {
  // A failure reaches the agent without the person's folders (#800).
  const told = async (error: unknown): Promise<never> => {
    throw new InvalidOperationError({
      code: "agent.refused",
      message: await core.agentMessage(error),
      cause: error,
    });
  };
  return {
    post: (thread, text, kind, author, vault) =>
      core.threadPost({ thread, text, kind, author: { kind: "agent", name: author } }, vault)
        .catch(told),
    read: (thread, before, limit, vault) =>
      core.threadRead(thread, before, limit, vault).catch(told),
    activity: (query, vault) =>
      core.agentActivity({
        board: query.board,
        thread: query.thread,
        writer: null,
        name: null,
        before: query.before,
        limit: Math.min(query.limit, MAX_AGENT_ACTIVITY),
      }, vault).catch(told),
  };
}

/**
 * A gateway over the given runners, not yet serving anyone: the endpoint serves one to outside
 * agents, and the core runs the built-in agent through another (`builtIn`, #1441).
 */
export function createAgentGateway(
  options: Omit<AgentEndpointOptions, "access" | "port"> & { readonly builtIn?: boolean },
): McpGateway {
  return new McpGateway({
    boards: options.boards,
    connect: options.connect,
    version: APP_VERSION,
    ...(options.window === undefined ? {} : { window: options.window }),
    ...(options.vault === undefined ? {} : { vault: options.vault }),
    ...(options.find === undefined ? {} : { find: options.find }),
    ...(options.solve === undefined ? {} : { solve: options.solve }),
    ...(options.requestAccess === undefined ? {} : { requestAccess: options.requestAccess }),
    ...(options.newThread === undefined ? {} : { newThread: options.newThread }),
    ...(options.threads === undefined ? {} : { threads: options.threads }),
    ...(options.render === undefined ? {} : { render: options.render }),
    ...(options.connections === undefined ? {} : { connections: options.connections }),
    ...(options.builtIn === true ? { builtIn: true } : {}),
    ...(options.registry === undefined ? {} : { registry: options.registry }),
    ...(options.writeLedger === undefined ? {} : { writeLedger: options.writeLedger }),
  });
}

/**
 * Starts the agent endpoint and answers it.
 */
export function startAgentEndpoint(options: AgentEndpointOptions): McpEndpoint {
  const gateway = createAgentGateway(options);
  return serveMcp({
    gateway,
    access: options.access ?? (() => FULL_ACCESS),
    ...(options.port === undefined ? {} : { port: options.port }),
  });
}

/**
 * Starts the agent endpoint on the first of `ports` that can be listened on (`openOnFirstFreePort`),
 * one gateway over all of them, so a port that is held leaves nothing behind. Answers the endpoint,
 * or null when every port was passed over, ending the gateway; any other failure is thrown on after
 * the gateway ended.
 */
export function startAgentEndpointOn(
  options: Omit<AgentEndpointOptions, "port">,
  ports: readonly number[],
): McpEndpoint | null {
  const gateway = createAgentGateway(options);
  const ended = () => gateway.closeAll().catch((error: unknown) => logFailure(error, "agent"));
  try {
    const endpoint = openOnFirstFreePort(
      ports,
      (port) => serveMcp({ gateway, access: options.access ?? (() => FULL_ACCESS), port }),
    );
    if (endpoint === null) void ended();
    return endpoint;
  } catch (error) {
    void ended();
    throw error;
  }
}
