/**
 * @module
 * Revoke in Settings (`vault.agent.revoke`) disconnects the agent and removes it (#841, #1558,
 * ADR-0361): every session started with its key ends, its locks are let go, its next request is
 * told to initialize again, and connecting again with its key is refused as revoked. The agent is
 * picked by its key's id, never its name: a look-alike, an agent of the same name in another
 * vault, and other agents keep working. Hostile: names like prototype members.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  eventually,
  EVENTUALLY_LIMIT_MS,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { AGENT_MCP_MODE_COMMAND } from "@notorious/commands";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { MemoryAppState, newId } from "@notorious/vault";
import { AGENT_KEY_MADE } from "@notorious/protocol";
import { read } from "@notorious/validation";
import { openVaultOf, treeChangeOf } from "../testing.ts";
import { AppCore } from "../src/appCore.ts";
import { startAgentEndpoint } from "../src/agents.ts";

/**
 * One agent's conversation with the endpoint, keeping the session it was given.
 */
class Agent {
  session: string | null = null;
  #next = 1;

  /**
   * The agent's id and key, once it is added.
   */
  id = "";
  key = "";

  constructor(readonly endpoint: McpEndpoint, readonly name: string) {}

  /**
   * Sends one request, answering the status and the parsed answer.
   */
  async call(method: string, params: unknown = {}): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json",
    };
    if (this.key !== "") headers["authorization"] = `Bearer ${this.key}`;
    if (this.session !== null) headers["mcp-session-id"] = this.session;
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.#next++, method, params });
    const response = await fetch(this.endpoint.url, { method: "POST", headers, body });
    this.session = response.headers.get("mcp-session-id") ?? this.session;
    const text = await response.text();
    return { status: response.status, body: response.ok ? JSON.parse(text) : text };
  }

  /**
   * Starts the session with the agent's key.
   */
  initialize(): Promise<{ status: number; body: unknown }> {
    const client = { name: this.name };
    return this.call("initialize", { protocolVersion: "2025-06-18", clientInfo: client });
  }

  /**
   * Calls a tool.
   */
  tool(name: string, args: unknown): Promise<{ status: number; body: unknown }> {
    return this.call("tools/call", { name, arguments: args });
  }
}

/**
 * Adds `agent` to the vault on screen with every board and writes, and starts its session.
 */
async function letIn(core: AppCore, agent: Agent): Promise<void> {
  const made = await core.runCommand("vault.agent.create", {
    name: agent.name,
    permissions: { reach: "vault", write: true },
  });
  const { agent: added, key } = read(AGENT_KEY_MADE, made);
  agent.id = added.id;
  agent.key = key;
  // A new agent starts in Code Mode (ADR-0490 addendum); this test is about the one tool a command
  // makes, `board_block_add`, so the agent is moved to that mode before its session starts.
  await core.runCommand(AGENT_MCP_MODE_COMMAND, { agent: added.id, mode: "tools" });
  assertEquals((await agent.initialize()).status, 200, agent.name);
  assert(agent.session !== null);
}
/**
 * A core with a vault open, a board the person has open, and the agent endpoint wired to Revoke.
 */
async function withCore(
  run: (core: AppCore, endpoint: McpEndpoint, board: string, root: string) => Promise<void>,
  wired = true,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-revoke-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  // A vault with one board the person has open.
  await core.runCommand("app.vault.create", { name: "Research", location: root });
  const created = await runBoardCommand(core, { name: "Plan" });
  const board = present(treeChangeOf(created).board, "the new board");
  await core.openBoard(board);
  // The endpoint lets agents in by their keys and runs the agent commands for them, as the app's.
  const endpoint = startAgentEndpoint({
    connect: (asked, vault) => core.connectAgent(asked, vault),
    boards: { list: (vault) => core.agentBoards(vault) },
    access: core.agentAccess,
    vault: core.agentVaultRunner,
    port: 0,
  });
  if (wired) core.setAgentSessions(endpoint);
  try {
    await run(core, endpoint, board, root);
  } finally {
    await endpoint.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The agents the close check names as holding locks, once the person's view has heard: it is
 * asked until it names `expected`, however long that takes on a busy machine (#1223).
 */
async function holding(core: AppCore, expected: readonly string[]): Promise<readonly string[]> {
  return await eventually(
    async () => {
      const { agents } = await core.closeCheck();
      return agents.join() === expected.join() ? agents : null;
    },
    `the close check naming ${expected.join() || "no agent"}`,
    EVENTUALLY_LIMIT_MS,
    20,
  );
}

/**
 * Adds a note through `agent`, which holds the note while its lease runs.
 */
async function addNote(agent: Agent, board: string, id: string): Promise<number> {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "draft" };
  const answer = await agent.tool("board_block_add", { board, block });
  return answer.status;
}

Deno.test("revoke: the agent is disconnected, its locks let go, and its key refused as revoked", async () => {
  await withCore(async (core, endpoint, board) => {
    const scout = new Agent(endpoint, "Scout");
    await letIn(core, scout);
    assertEquals(await addNote(scout, board, "n1"), 200);
    assertEquals(await holding(core, ["Scout"]), ["Scout"]);
    await core.runCommand("vault.agent.revoke", { agent: scout.id });
    const listed = await core.runCommand("vault.agent.list", {});
    assertEquals(listed, { agents: [] }, "the agent is removed");
    assertEquals(await holding(core, []), [], "its locks are let go");
    assertEquals((await scout.call("ping")).status, 404, "its session has ended");
    // Connecting again with its key is refused, and says why.
    scout.session = null;
    const again = await scout.initialize();
    assertEquals(again.status, 401);
    assert(String(again.body).startsWith("revoked_key:"), String(again.body));
  });
});

Deno.test("revoke: the agent is picked by its key, and a look-alike keeps working", async () => {
  await withCore(async (core, endpoint, board) => {
    const scout = new Agent(endpoint, "Scout");
    const lookAlike = new Agent(endpoint, "\u0405cout");
    const other = new Agent(endpoint, "Other");
    for (const agent of [scout, lookAlike, other]) await letIn(core, agent);
    await core.runCommand("vault.agent.revoke", { agent: scout.id });
    assertEquals((await scout.call("ping")).status, 404);
    assertEquals((await lookAlike.call("ping")).status, 200);
    assertEquals((await other.call("ping")).status, 200);
    assertEquals(await addNote(other, board, "n2"), 200);
  });
});

Deno.test("revoke: an agent of the same name in another vault keeps its session", async () => {
  await withCore(async (core, endpoint, _board, root) => {
    const inResearch = new Agent(endpoint, "Scout");
    await letIn(core, inResearch);
    // The person opens another vault and adds a Scout there too.
    const made = await core.runCommand("app.vault.create", { name: "Personal", location: root });
    assertEquals(core.openVaultId, openVaultOf(made).id);
    const inPersonal = new Agent(endpoint, "Scout");
    await letIn(core, inPersonal);
    await core.runCommand("vault.agent.revoke", { agent: inPersonal.id });
    assertEquals((await inPersonal.call("ping")).status, 404);
    assertEquals((await inResearch.call("ping")).status, 200, "Research's Scout still works");
  });
});

Deno.test("revoke: boundary: an agent not in the vault is refused, and a core with no endpoint revokes", async () => {
  await withCore(async (core, endpoint) => {
    const scout = new Agent(endpoint, "Scout");
    await letIn(core, scout);
    let refused = false;
    await core.runCommand("vault.agent.revoke", { agent: "0000000000000000" }).catch(() => {
      refused = true;
    });
    assert(refused, "an agent the vault does not have is refused by name");
    assertEquals((await scout.call("ping")).status, 200);
  });
  await withCore(async (core, endpoint) => {
    const scout = new Agent(endpoint, "Scout");
    await letIn(core, scout);
    await core.runCommand("vault.agent.revoke", { agent: scout.id });
    assertEquals(await core.runCommand("vault.agent.list", {}), { agents: [] });
  }, false);
});

Deno.test("revoke: hostile: agents named like prototype members are each disconnected alone", async () => {
  await expectPrototypeUntouched(async () => {
    await withCore(async (core, endpoint) => {
      const words = PROTOTYPE_WORDS.filter((word) => word.trim() !== "").slice(0, 4);
      const agents = words.map((word) => new Agent(endpoint, word));
      for (const agent of agents) await letIn(core, agent);
      for (const [at, agent] of agents.entries()) {
        await core.runCommand("vault.agent.revoke", { agent: agent.id });
        assertEquals((await agent.call("ping")).status, 404, agent.name);
        for (const later of agents.slice(at + 1)) {
          assertEquals((await later.call("ping")).status, 200, later.name);
        }
      }
    });
  });
});
