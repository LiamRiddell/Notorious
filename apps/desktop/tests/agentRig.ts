/**
 * @module
 * The core as the app composes it and the gateway its agent endpoint serves over the app's own
 * runners, for tests that ask what an agent asks: a session of a scope and a mode, its tool list and
 * its calls. The core can be started again on the same vault, on which nobody has opened a board.
 */
import { allowSlowThreadStart } from "@notorious/core/testing";
import "../plugins/modelJoin.ts";
import { assert } from "@std/assert";
import { join } from "@std/path";
import { removeWithRetry } from "#test-kit";
import type { Command } from "@notorious/commands";
import { agentRunners, AppCore, composeWorkerEntries, createAgentGateway } from "@notorious/core";
import { AgentSession, type McpGateway, type Scope } from "@notorious/mcp-gateway";
import { MemoryAppState, newId } from "@notorious/vault";
import { BOARD_WORKER_URL } from "../plugins/boardWorkerUrl.ts";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { APP_WORKER_ENTRIES } from "../workers/workerUrls.ts";

composeWorkerEntries(APP_WORKER_ENTRIES);
allowSlowThreadStart();

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Every line of text a tool's result holds.
 */
export function textOf(result: Record<string, unknown>): string {
  const content = Array.isArray(result["content"]) ? result["content"] : [];
  return content.filter(isRecord).map((part) => String(part["text"] ?? "")).join("\n");
}

/**
 * The core with a vault open, and what an agent asks of the gateway over it.
 */
export interface AgentRig {
  readonly core: AppCore;
  /**
   * A folder of the test's own, the vault's folder beside whatever the test writes in it.
   */
  readonly root: string;
  /**
   * A session in `mode` of an agent that may use every board, or the ones named.
   */
  open(mode: "tools" | "code", boards?: Scope["boards"]): AgentSession;
  /**
   * The tools a session is offered.
   */
  tools(session: AgentSession): Promise<Record<string, unknown>[]>;
  /**
   * A tool call's whole result, a refusal included.
   */
  asked(session: AgentSession, name: string, input: unknown): Promise<Record<string, unknown>>;
  /**
   * A tool call's result, failing the test when it is refused.
   */
  call(session: AgentSession, name: string, input: unknown): Promise<Record<string, unknown>>;
  /**
   * The command of a tool the app offers.
   */
  command(tool: string): Command | undefined;
}

/**
 * Asks the gateway one request of `session` and answers its result.
 */
async function ask(
  gateway: McpGateway,
  session: AgentSession,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const request = { id: crypto.randomUUID(), method, params };
  const response = await gateway.handle(session, { kind: "request", request });
  assert(response !== null && "result" in response, JSON.stringify(response));
  assert(isRecord(response.result));
  return response.result;
}

/**
 * What an agent asks of `gateway`, over `core`.
 */
function rigOver(core: AppCore, gateway: McpGateway, root: string): AgentRig {
  const asked: AgentRig["asked"] = (session, name, input) =>
    ask(gateway, session, "tools/call", { name, arguments: input });
  return {
    core,
    root,
    asked,
    command: (tool) => core.commands.fromTool(tool),
    open: (mode, boards = "all") => {
      const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Reader" } } };
      // Each scope and mode is a key of its own, so one session's calls never spend another's budget.
      const agent = `key-${mode}-${boards === "all" ? "all" : "some"}`;
      const access = { scope: { readOnly: false, boards }, mcpMode: mode, agent };
      const { session } = gateway.initialize(access, start);
      assert(session instanceof AgentSession);
      gateway.attach(session, () => {});
      return session;
    },
    tools: async (session) => {
      const listed = (await ask(gateway, session, "tools/list", {}))["tools"];
      return Array.isArray(listed) ? listed.filter(isRecord) : [];
    },
    call: async (session, name, input) => {
      const result = await asked(session, name, input);
      assert(result["isError"] !== true, `${name}: ${JSON.stringify(result).slice(0, 2_000)}`);
      return result;
    },
  };
}

/**
 * Runs a test over a core as the app composes it, every plugin's commands in, with an empty vault
 * open. `again` closes the core and starts another on the same vault.
 */
export async function withAgentRig(
  run: (rig: AgentRig, again: () => Promise<AgentRig>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-agent-rig-" }));
  const appState = new MemoryAppState();
  const start = async () => {
    const core = await AppCore.start(
      {
        appState,
        person: "Sam",
        defaultLocation: join(root, "Documents"),
        pluginCommands: CORE_PLUGIN_PACKAGES,
        boardWorker: BOARD_WORKER_URL,
      },
      () => newId(),
    );
    const gateway = createAgentGateway({ ...agentRunners(core), registry: core.commands });
    return { core, gateway };
  };
  // What `again` replaces, so whichever core runs last is the one that is closed.
  let now = await start();
  const stop = async () => {
    await now.gateway.closeAll();
    await now.core.close();
  };
  try {
    await now.core.createVault("Answers", join(root, "Documents"));
    await run(rigOver(now.core, now.gateway, root), async () => {
      await stop();
      now = await start();
      await now.core.reopenLast();
      return rigOver(now.core, now.gateway, root);
    });
  } finally {
    await stop();
    await removeWithRetry(root);
  }
}
