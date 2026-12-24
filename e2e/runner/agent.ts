/**
 * @module
 * The agent of a scenario (#4159): a small MCP client that speaks to the core's agent endpoint
 * over HTTP on this computer, as an agent's own client does. It holds nothing of the core, so
 * what it is answered is what any agent is answered.
 */
import { tokenAccess } from "@notorious/core";
import type { Access, AccessCheck } from "@notorious/mcp-gateway";
import { ScenarioError } from "./gherkin.ts";

/**
 * How long the endpoint has to answer one call before the step fails.
 */
const ANSWER_MS = 30_000;

/**
 * The keys a scenario's agents come with: one that may change boards, one that may only read, one
 * in Code Mode, and one that may use a single board.
 */
export const AGENT_KEYS = {
  writer: "scenario-writer",
  reader: "scenario-reader",
  coder: "scenario-coder",
  limited: "scenario-limited",
} as const;

/**
 * What an agent of a scenario may do, by its key.
 */
export type AgentKind = keyof typeof AGENT_KEYS;

/**
 * The access check of a scenario's endpoint: the keys above, and nobody else. `onlyBoard` answers
 * the one board of the limited agent, which is not let in while there is none.
 */
export function scenarioAccess(onlyBoard: () => string | null): AccessCheck {
  const scopes: [string, Access][] = [
    [AGENT_KEYS.writer, { scope: { readOnly: false, boards: "all" }, mcpMode: "tools" }],
    [AGENT_KEYS.reader, { scope: { readOnly: true, boards: "all" }, mcpMode: "tools" }],
    [AGENT_KEYS.coder, { scope: { readOnly: false, boards: "all" }, mcpMode: "code" }],
  ];
  const everyBoard = tokenAccess(new Map(scopes));
  return (token, client) => {
    if (token !== AGENT_KEYS.limited) return everyBoard(token, client);
    const board = onlyBoard();
    return board === null
      ? null
      : { scope: { readOnly: false, boards: [board] }, mcpMode: "tools" };
  };
}

/**
 * What an agent was answered: whether it was refused, and the answer as text.
 */
export interface AgentAnswer {
  readonly refused: boolean;
  readonly text: string;
}

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * One agent's session with the endpoint at `url`.
 */
export class ScenarioAgent {
  readonly #url: string;
  readonly #key: string;
  #session: string | null = null;
  #next = 1;

  private constructor(url: string, key: string) {
    this.#url = url;
    this.#key = key;
  }

  /**
   * Connects the agent `name` to the endpoint at `url` with `key`. Throws `scenario.invalid`
   * when the endpoint does not let it in.
   */
  static async connect(url: string, key: string, name: string): Promise<ScenarioAgent> {
    const agent = new ScenarioAgent(url, key);
    const reply = await agent.#call("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name },
    });
    if (agent.#session === null || !isRecord(reply["result"])) {
      throw new ScenarioError("scenario.invalid", `The agent ${name} was not let in`);
    }
    await agent.#post({ jsonrpc: "2.0", method: "notifications/initialized" });
    return agent;
  }

  /**
   * Sends `body` and reads the whole answer. Throws `scenario.step.failed` when the endpoint is
   * gone or does not answer in time.
   */
  async #post(body: unknown): Promise<string> {
    try {
      const response = await fetch(this.#url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          authorization: `Bearer ${this.#key}`,
          ...(this.#session === null ? {} : { "mcp-session-id": this.#session }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(ANSWER_MS),
      });
      this.#session = response.headers.get("mcp-session-id") ?? this.#session;
      return await response.text();
    } catch (error) {
      throw new ScenarioError("scenario.step.failed", "The agent endpoint did not answer", error);
    }
  }

  /**
   * Makes the request `method` and answers the reply. Throws `scenario.step.failed` when the
   * reply is not a JSON object.
   */
  async #call(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const said = await this.#post({ jsonrpc: "2.0", id: this.#next++, method, params });
    let reply: unknown;
    try {
      reply = JSON.parse(said);
    } catch (error) {
      throw new ScenarioError("scenario.step.failed", "The agent endpoint answered no JSON", error);
    }
    if (!isRecord(reply)) {
      throw new ScenarioError("scenario.step.failed", "The agent endpoint answered no object");
    }
    return reply;
  }

  /**
   * Calls the tool `name` and answers what the endpoint said.
   */
  async calls(name: string, args: Record<string, unknown>): Promise<AgentAnswer> {
    const reply = await this.#call("tools/call", { name, arguments: args });
    const result = reply["result"];
    if (result === undefined && reply["error"] === undefined) {
      throw new ScenarioError("scenario.step.failed", `The endpoint did not say how ${name} went`);
    }
    const refused = reply["error"] !== undefined ||
      (isRecord(result) && result["isError"] === true);
    return { refused, text: JSON.stringify(result ?? reply["error"]) };
  }
}
