/**
 * @module
 * Each agent key's MCP mode (ADR-0413, #1770): `agentKeys` goes to version 2 with `mcpMode`, and
 * a version 1 value reads with every agent in `tools`, as it worked before, and is written as
 * version 2 at its next change. `app.agent.mcp_mode.set` is the person's alone: it moves the
 * agent's sessions to the new mode without ending them, `vault.agent.list` and `access` answer the
 * mode, and new agents start in `code`. Hostile: a mode that is no mode, an id shaped like an
 * inherited property, an agent of another vault, and an agent caller.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { AGENT_MCP_MODE_COMMAND, createRegistry } from "@notorious/commands";
import {
  type AgentPermissions,
  DEFAULT_MCP_MODE,
  KEPT_MCP_MODE,
  type McpMode,
} from "@notorious/protocol";
import { MemoryAppState } from "@notorious/vault";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { AgentKeys, PERSON } from "../src/agentKeys.ts";
import { AGENT_KEYS_SETTING, AgentKeyStore, readAgentKeys } from "../src/agentKeyStore.ts";
import type { AgentTreeEntry } from "../src/agentPermissions.ts";

const VAULT = "01JB8Q0000000000000000VAT1";
const OTHER_VAULT = "01JB8Q0000000000000000VAT2";
const TRIP = "01JB8Q00000000000000000BRD";
const TREE: readonly AgentTreeEntry[] = [
  { kind: "board", id: "3@1", parent: null, documentId: TRIP },
];
const WHOLE: AgentPermissions = { reach: "vault", write: true };

/**
 * Agent keys over app state in memory, recording the sessions moved and ended.
 */
function keysOver(state = new MemoryAppState()) {
  const store = new AgentKeyStore(state);
  const moved: { agent: string; mode: McpMode }[] = [];
  let ended = 0;
  const keys = new AgentKeys(store, {
    entries: (vault) =>
      vault === VAULT || vault === OTHER_VAULT
        ? Promise.resolve(TREE)
        : Promise.reject(new NotFoundError({ message: "no such vault" })),
    sessions: () => ({
      closeAgents: () => {
        ended += 1;
        return Promise.resolve(0);
      },
      setAgentMode: (agent, mode) => {
        moved.push({ agent, mode });
        return 1;
      },
    }),
  });
  return { keys, store, state, moved, ended: () => ended };
}

/**
 * A version 1 value, as a build before modes wrote it: one agent with a key and one without.
 */
function versionOne(): string {
  const agent = (id: string, name: string, keyed: boolean) => ({
    id,
    name,
    vault: VAULT,
    permissions: WHOLE,
    salt: keyed ? "0".repeat(32) : null,
    hash: keyed ? "1".repeat(64) : null,
    createdAt: "2026-11-01T09:00:00.000Z",
  });
  return JSON.stringify({
    version: 1,
    agents: [agent("0123456789abcdef", "Scout", true), agent("fedcba9876543210", "Planner", false)],
    revoked: [],
  });
}

Deno.test("agent mode: a version 1 value reads with every agent in tools, and is written as version 2", async () => {
  const read = readAgentKeys(versionOne());
  assertEquals(read.newer, false);
  assertEquals(read.value.agents.map((agent) => agent.mcpMode), ["tools", "tools"]);
  const { keys, state } = keysOver();
  await state.setSetting(AGENT_KEYS_SETTING, versionOne());
  const listed = await keys.run("vault.agent.list", {}, VAULT, PERSON);
  assert("agents" in listed);
  assertEquals(listed.agents.map((agent) => [agent.name, agent.mcpMode]), [
    ["Scout", "tools"],
    ["Planner", "tools"],
  ]);
  // The next change writes version 2, with each agent's mode, and loses no agent.
  await keys.run(
    AGENT_MCP_MODE_COMMAND,
    { agent: "0123456789abcdef", mode: "code" },
    VAULT,
    PERSON,
  );
  const kept = await state.getSetting(AGENT_KEYS_SETTING);
  assert(typeof kept === "string");
  const written = JSON.parse(kept);
  assertEquals(written.version, 2);
  assertEquals(written.agents.map((agent: { mcpMode: string }) => agent.mcpMode), [
    "code",
    "tools",
  ]);
});

Deno.test("agent mode: new agents start in Code Mode, kept ones in tools, and access answers the mode", async () => {
  const { keys, store } = keysOver();
  const made = await store.create(VAULT, "Scout", WHOLE);
  // The owner's decision of 20 November 2026 (ADR-0490 addendum): a new agent starts in Code Mode.
  assertEquals(made.agent.mcpMode, "code");
  assertEquals(DEFAULT_MCP_MODE, "code");
  // An agent that already existed, and a session given no mode, keep one tool per command.
  assertEquals(KEPT_MCP_MODE, "tools");
  const before = await keys.access(made.key);
  assertEquals("mcpMode" in before ? before.mcpMode : null, "code");
  await keys.run(AGENT_MCP_MODE_COMMAND, { agent: made.agent.id, mode: "tools" }, VAULT, PERSON);
  const after = await keys.access(made.key);
  assertEquals("mcpMode" in after ? after.mcpMode : null, "tools");
});

Deno.test("agent mode: a change moves the agent's sessions and ends none", async () => {
  const { keys, store, moved, ended } = keysOver();
  const { agent } = await store.create(VAULT, "Scout", WHOLE);
  const answer = await keys.run(
    AGENT_MCP_MODE_COMMAND,
    { agent: agent.id, mode: "tools" },
    VAULT,
    PERSON,
  );
  assertEquals("agent" in answer ? answer.agent.mcpMode : null, "tools");
  assertEquals(moved, [{ agent: agent.id, mode: "tools" }]);
  assertEquals(ended(), 0);
  // Back to Code Mode, the same way.
  await keys.run(AGENT_MCP_MODE_COMMAND, { agent: agent.id, mode: "code" }, VAULT, PERSON);
  assertEquals(moved.at(-1), { agent: agent.id, mode: "code" });
  assertEquals(ended(), 0);
});

Deno.test("agent mode: it is the person's alone, and no agent is offered it", async () => {
  const { keys, store } = keysOver();
  const { agent } = await store.create(VAULT, "Scout", WHOLE);
  // An agent with a key of its own over the whole vault still may not choose a mode.
  await assertRejects(
    () =>
      keys.run(AGENT_MCP_MODE_COMMAND, { agent: agent.id, mode: "tools" }, VAULT, {
        agent: agent.id,
      }),
    InvalidOperationError,
  );
  assertEquals((await store.get(agent.id, VAULT)).mcpMode, "code");
  assertEquals(createRegistry().get(AGENT_MCP_MODE_COMMAND)?.kind, "app");
});

Deno.test("agent mode: hostile modes, ids and vaults are refused and change nothing", async () => {
  const { keys, store, moved } = keysOver();
  const { agent } = await store.create(VAULT, "Scout", WHOLE);
  for (const mode of ["hybrid", "", "CODE", "code ", 1, null, { code: true }]) {
    await assertRejects(() =>
      keys.run(AGENT_MCP_MODE_COMMAND, { agent: agent.id, mode }, VAULT, PERSON)
    );
  }
  for (const id of ["__proto__", "constructor", "0123456789ABCDEF", "x".repeat(17)]) {
    await assertRejects(() =>
      keys.run(AGENT_MCP_MODE_COMMAND, { agent: id, mode: "code" }, VAULT, PERSON)
    );
  }
  // An agent of another vault is not found from this one.
  await assertRejects(
    () => keys.run(AGENT_MCP_MODE_COMMAND, { agent: agent.id, mode: "code" }, OTHER_VAULT, PERSON),
    NotFoundError,
  );
  assertEquals((await store.get(agent.id, VAULT)).mcpMode, "code");
  assertEquals(moved, []);
});

Deno.test("agent mode: a kept agent whose mode is no mode drops only itself (a newer mode comes with a newer version)", () => {
  const value = JSON.parse(versionOne());
  value.version = 2;
  value.agents[0].mcpMode = "code";
  value.agents[1].mcpMode = "hybrid";
  const read = readAgentKeys(JSON.stringify(value));
  assertEquals(read.value.agents.map((agent) => [agent.name, agent.mcpMode]), [["Scout", "code"]]);
});
