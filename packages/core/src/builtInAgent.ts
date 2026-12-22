/**
 * @module
 * The built-in agent's session (#1441, ADR-0337): an MCP agent session of a gateway the core runs
 * in this thread, reached by calling the gateway as an MCP client's messages would, never over
 * HTTP. It starts with `initialize`, lists its tools with `tools/list` and runs each with
 * `tools/call`, so the command registry, the input schemas, the scope, the budget, the board
 * connections, the locks and the thread are exactly an MCP agent's. The gateway is its own, so
 * no outside client can reach the session by its id.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Agent run
 *   participant Session as BuiltInSession
 *   participant Gateway as Built-in gateway
 *   participant Actor as Board actor
 *   Run->>Session: open(name, scope)
 *   Session->>Gateway: initialize, notifications/initialized
 *   Run->>Session: tools()
 *   Session->>Gateway: tools/list
 *   Run->>Session: call(board_block_add, arguments)
 *   Session->>Gateway: tools/call
 *   Gateway->>Actor: hello as the agent in its thread, run
 *   Actor-->>Gateway: done, or refused
 *   Gateway-->>Session: the tool result
 *   Run->>Session: close()
 *   Session->>Gateway: close: connections close, locks let go
 * ```
 */
import {
  type AgentSession,
  BUILT_IN_MARK,
  MCP_VERSIONS,
  type McpGateway,
  type Scope,
  writerName,
} from "@notorious/mcp-gateway";
import { MAX_NAME, type McpMode } from "@notorious/protocol";
import {
  boolean,
  check,
  dictionary,
  fieldsOf,
  list,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";
import { InvalidOperationError } from "@notorious/validation/errors";
import type { AgentRunSession } from "./agentRun.ts";
import { type OfferedTool, refusal, type ToolAnswer } from "./agentToolCalls.ts";

/**
 * The name the built-in agent writes under for a model: the model's name, cut to leave room, then
 * BUILT_IN_MARK, within the MAX_NAME every writer's name fits.
 */
export function builtInName(model: string): string {
  const room = MAX_NAME - BUILT_IN_MARK.length - 1;
  const plain = writerName(model);
  // A cut never splits a character in two: a lone surrogate half is dropped.
  const cut = [...plain].reduce(
    (kept, character) => kept.length + character.length <= room ? kept + character : kept,
    "",
  );
  return `${cut.trim()} ${BUILT_IN_MARK}`;
}

/**
 * The scope of a run in `vault`, which the window shows (null when it shows none): the board asked
 * about when the vault holds it (`held`), which the run may change; with no board named (a chat on
 * Home, a project or Settings, agent chat step 7, ADR-0537) every board of the vault, read only, the
 * scope an MCP key that only reads has, so the tools, refusals and locks are an MCP agent's; and
 * nothing for a board that is named but is not the vault's, or a window with no vault, so the run
 * can only answer.
 */
export function builtInScope(vault: string | null, board: string | null, held: boolean): Scope {
  const reads = board === null && vault !== null;
  return {
    readOnly: !held,
    boards: held && board !== null ? [board] : reads ? "all" : [],
    ...(vault === null ? {} : { vault }),
  };
}

/**
 * What `tools/list` answers, as far as the session reads it.
 */
const TOOL_LIST = fieldsOf({
  tools: list(
    fieldsOf({
      name: text({ max: 200 }),
      title: optional(text({ max: 1_000 })),
      description: optional(text({ max: 100_000 })),
      inputSchema: unknownValue(),
      annotations: optional(fieldsOf({ readOnlyHint: optional(boolean()) })),
    }),
    { max: 1_000 },
  ),
});

/**
 * One part of a tool result's content: its text, when it has one.
 */
const CONTENT = list(fieldsOf({ type: text({ max: 64 }), text: optional(text({ max: 1e8 })) }), {
  max: 1_000,
});

/**
 * A refusal's structured content: its code and message.
 */
const REFUSAL = fieldsOf({ code: text({ max: 64 }), message: text({ max: 10_000 }) });

/**
 * A write's structured content, as far as the session reads it: the ids of the blocks it made.
 */
const WRITE_RESULT = fieldsOf({
  created: optional(list(text({ min: 1, max: 64 }), { max: 10_000 })),
});

/**
 * A JSON-RPC answer, as far as the session reads it.
 */
const ANSWER = fieldsOf({
  result: optional(dictionary(unknownValue(), { max: 64 })),
  error: optional(fieldsOf({ message: text({ max: 10_000 }) })),
});

/**
 * What a tool result says to the model: its text parts, and a line for each picture or file it
 * carried, which the model is not sent.
 */
function resultText(content: unknown): string {
  const read = check(CONTENT, content);
  if (!read.ok) return "Done.";
  return read.value.map((part) =>
    part.type === "text" ? part.text ?? "" : `(a ${part.type} part, not shown)`
  ).join("\n");
}

/**
 * The built-in agent's session of the gateway.
 */
export class BuiltInSession implements AgentRunSession {
  readonly board: string | null;
  readonly #gateway: McpGateway;
  readonly #session: AgentSession;
  #nextId = 1;

  private constructor(gateway: McpGateway, session: AgentSession, board: string | null) {
    this.#gateway = gateway;
    this.#session = session;
    this.board = board;
  }

  /**
   * Starts a session named `name` with `scope`, as an MCP client's `initialize` would, offering the
   * tools of `mcpMode` (one tool a command when left out). Throws when the gateway holds no more
   * sessions.
   */
  static async open(
    gateway: McpGateway,
    name: string,
    scope: Scope,
    mcpMode?: McpMode,
  ): Promise<BuiltInSession> {
    const access = mcpMode === undefined ? { name, scope } : { name, scope, mcpMode };
    const started = gateway.initialize(access, {
      id: 0,
      method: "initialize",
      params: { protocolVersion: MCP_VERSIONS[0], clientInfo: { name } },
    });
    if (started.session === undefined) {
      throw new InvalidOperationError({
        code: "agent.refused",
        message: "The agent could not start: too many agents are working.",
      });
    }
    const notification = { method: "notifications/initialized", params: {} };
    await gateway.handle(started.session, { kind: "notification", notification });
    const board = scope.boards === "all" ? null : scope.boards[0] ?? null;
    return new BuiltInSession(gateway, started.session, board);
  }

  get name(): string {
    return this.#session.name;
  }

  /**
   * The mode the session's tools are offered in (ADR-0413): `tools` offers each command as a tool,
   * `code` offers the run tool and the API search.
   */
  get mcpMode(): McpMode {
    return this.#session.mcpMode;
  }

  /**
   * Moves the session to `mode` at once, as `setAgentMode` moves every session of a key: its tools
   * are listed anew and a call already running finishes as it began. The evaluation of Code Mode
   * (#1772) uses it to undo a run with the tool the other mode offers.
   */
  setMode(mode: McpMode): void {
    this.#session.mcpMode = mode;
  }

  get thread(): string {
    return this.#session.thread;
  }

  /**
   * The tools the session offers, as `tools/list` answers them.
   */
  async tools(): Promise<readonly OfferedTool[]> {
    const answer = await this.#request("tools/list", {});
    const read = check(TOOL_LIST, answer.result);
    if (!read.ok) return [];
    return read.value.tools.map((tool) => ({
      name: tool.name,
      title: tool.title ?? tool.name,
      description: tool.description ?? "",
      inputSchema: tool.inputSchema,
      // Only a tool that says it reads is let past the approval hold.
      readOnly: tool.annotations?.readOnlyHint === true,
    }));
  }

  /**
   * Runs one tool through `tools/call`: its result's text, or a refusal in the gateway's words.
   */
  async call(name: string, args: unknown): Promise<ToolAnswer> {
    const answer = await this.#request("tools/call", { name, arguments: args });
    if (answer.error !== undefined) return refusal(name, answer.error.message);
    const result = answer.result ?? {};
    if (result["isError"] === true) {
      const why = check(REFUSAL, result["structuredContent"]);
      return refusal(name, why.ok ? why.value.message : resultText(result["content"]));
    }
    // The blocks the call made have no id in its arguments (the board names them as it makes them),
    // so the turn learns them here, for the person's Show.
    const wrote = check(WRITE_RESULT, result["structuredContent"]);
    const created = wrote.ok ? wrote.value.created : undefined;
    return {
      text: resultText(result["content"]),
      refusal: null,
      ...(created === undefined || created.length === 0 ? {} : { created }),
    };
  }

  /**
   * Sends one request to the gateway and reads its answer.
   */
  async #request(
    method: string,
    params: Readonly<Record<string, unknown>>,
  ): Promise<{ result?: Readonly<Record<string, unknown>>; error?: { message: string } }> {
    const id = this.#nextId++;
    const response = await this.#gateway.handle(this.#session, {
      kind: "request",
      request: { id, method, params },
    });
    const read = check(ANSWER, response);
    return read.ok ? read.value : { error: { message: "the gateway did not answer" } };
  }

  /**
   * Ends the session: its board connections close, which lets go of its locks.
   */
  async close(): Promise<void> {
    await this.#gateway.close(this.#session);
  }
}
