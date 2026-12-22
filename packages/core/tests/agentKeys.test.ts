/**
 * @module
 * The agent commands and the endpoint's access check (#1558, ADR-0361): the person may make and
 * change any agent, an agent only ones that reach no further than its own permissions, every
 * change ends the agent's sessions, and a connection is let in by its key alone.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import type { AgentPermissions, AgentView } from "@notorious/protocol";
import type { SessionAgent } from "@notorious/mcp-gateway";
import { MemoryAppState } from "@notorious/vault";
import { InvalidOperationError, NotFoundError } from "@notorious/validation/errors";
import { type AgentCommandAnswer, AgentKeys, DEFAULT_AGENT_URL, PERSON } from "../src/agentKeys.ts";
import { AgentKeyStore } from "../src/agentKeyStore.ts";
import type { AgentTreeEntry } from "../src/agentPermissions.ts";

const VAULT = "01JB8Q0000000000000000VAT1";
const TRIP = "01JB8Q00000000000000000BRD";
const NOTES = "01JB8Q00000000000000000NTS";

const TREE: readonly AgentTreeEntry[] = [
  { kind: "project", id: "1@1", parent: null, documentId: null },
  { kind: "board", id: "3@1", parent: "1@1", documentId: TRIP },
  { kind: "board", id: "5@1", parent: null, documentId: NOTES },
];

const WHOLE: AgentPermissions = { reach: "vault", write: true };
const READER: AgentPermissions = { reach: "vault", write: false };
const PROJECT: AgentPermissions = { reach: "project", project: "1@1", write: true };

/**
 * Agent keys over app state in memory, with the sessions each change ended.
 */
function keysOver() {
  const store = new AgentKeyStore(new MemoryAppState());
  const ended: SessionAgent[][] = [];
  const sessions: SessionAgent[] = [];
  const keys = new AgentKeys(store, {
    entries: (vault) =>
      vault === VAULT
        ? Promise.resolve(TREE)
        : Promise.reject(new NotFoundError({ message: "no such vault" })),
    sessions: () => ({
      closeAgents: (revoked) => {
        ended.push(sessions.filter(revoked));
        return Promise.resolve(0);
      },
    }),
  });
  return { keys, store, ended, sessions };
}

/**
 * The agent and key a creation answered.
 */
function made(answer: AgentCommandAnswer): { agent: AgentView; key: string } {
  if (!("key" in answer)) throw new NotFoundError({ message: "no key answered" });
  return answer;
}

/**
 * The agents a listing answered, by name.
 */
function names(answer: AgentCommandAnswer): string[] {
  return "agents" in answer ? answer.agents.map((agent) => agent.name) : [];
}

Deno.test("AgentKeys: the person adds an agent and is answered its key and the endpoint", async () => {
  const { keys } = keysOver();
  const answer = made(
    await keys.run("vault.agent.create", { name: "Scout", permissions: WHOLE }, VAULT, PERSON),
  );
  assertEquals(answer.agent.name, "Scout");
  assert(answer.key.startsWith(`notorious_${answer.agent.id}_`));
  assertEquals("url" in answer ? answer.url : null, DEFAULT_AGENT_URL);
  assertEquals(names(await keys.run("vault.agent.list", {}, VAULT, PERSON)), ["Scout"]);
});

Deno.test("AgentKeys: permissions that do not hold together in the vault are refused", async () => {
  const { keys } = keysOver();
  for (
    const permissions of [
      { reach: "project", project: "9@9", write: true },
      { reach: "boards", boards: ["01JB8Q0000000000000000GONE"], write: true },
      { reach: "vault", write: true, groups: ["__proto__"] },
    ]
  ) {
    await assertRejects(() =>
      keys.run("vault.agent.create", { name: "Scout", permissions }, VAULT, PERSON)
    );
  }
  // A field the schema does not know, and a name too long, are refused by the schema.
  await assertRejects(() =>
    keys.run("vault.agent.create", { name: "x".repeat(81), permissions: WHOLE }, VAULT, PERSON)
  );
  await assertRejects(() =>
    keys.run("vault.agent.create", { name: "x", permissions: WHOLE, key: "mine" }, VAULT, PERSON)
  );
});

Deno.test("AgentKeys: every change but a creation ends the agent's sessions", async () => {
  const { keys, ended, sessions } = keysOver();
  const scout = made(
    await keys.run("vault.agent.create", { name: "Scout", permissions: WHOLE }, VAULT, PERSON),
  );
  sessions.push(
    { name: "Scout", vault: VAULT, agent: scout.agent.id },
    { name: "Scout", vault: VAULT, agent: null },
    { name: "Other", vault: VAULT, agent: "0000000000000000" },
  );
  const id = scout.agent.id;
  await keys.run("vault.agent.rename", { agent: id, name: "Scout two" }, VAULT, PERSON);
  await keys.run("vault.agent.permissions", { agent: id, permissions: READER }, VAULT, PERSON);
  await keys.run("vault.agent.key", { agent: id }, VAULT, PERSON);
  await keys.run("vault.agent.revoke", { agent: id }, VAULT, PERSON);
  // Each change ended the sessions of that agent's key, and no other: not one with its name.
  assertEquals(ended.length, 4);
  for (const each of ended) assertEquals(each, [sessions[0]]);
});

Deno.test("AgentKeys: an agent with no key of its own cannot manage agents", async () => {
  const { keys } = keysOver();
  for (const caller of [{ agent: null }, { agent: "ffffffffffffffff" }]) {
    await assertRejects(
      () => keys.run("vault.agent.list", {}, VAULT, caller),
      InvalidOperationError,
    );
  }
});

Deno.test("AgentKeys: an agent cannot mint a key wider than its own", async () => {
  const { keys } = keysOver();
  const lead = made(
    await keys.run(
      "vault.agent.create",
      {
        name: "Lead",
        permissions: { ...PROJECT, groups: ["core", "agents"] },
      },
      VAULT,
      PERSON,
    ),
  );
  const caller = { agent: lead.agent.id };
  const wider: AgentPermissions[] = [
    WHOLE,
    READER,
    { ...PROJECT, groups: ["core", "agents", "comments"] },
    PROJECT,
    { reach: "boards", boards: [NOTES], write: true, groups: ["core"] },
  ];
  for (const permissions of wider) {
    await assertRejects(
      () => keys.run("vault.agent.create", { name: "Helper", permissions }, VAULT, caller),
      InvalidOperationError,
      undefined,
      JSON.stringify(permissions),
    );
  }
  // Narrower is allowed: one board of its project, read only, fewer groups.
  const narrow: AgentPermissions = {
    reach: "boards",
    boards: [TRIP],
    write: false,
    groups: ["core"],
  };
  const helper = made(
    await keys.run("vault.agent.create", { name: "Helper", permissions: narrow }, VAULT, caller),
  );
  // And it cannot widen that agent afterwards, nor touch an agent wider than itself.
  await assertRejects(
    () =>
      keys.run(
        "vault.agent.permissions",
        { agent: helper.agent.id, permissions: WHOLE },
        VAULT,
        caller,
      ),
    InvalidOperationError,
  );
  const boss = made(
    await keys.run("vault.agent.create", { name: "Boss", permissions: WHOLE }, VAULT, PERSON),
  );
  await assertRejects(
    () => keys.run("vault.agent.revoke", { agent: boss.agent.id }, VAULT, caller),
    InvalidOperationError,
  );
  // It is listed only the agents within its own reach.
  assertEquals(names(await keys.run("vault.agent.list", {}, VAULT, caller)), ["Lead", "Helper"]);
});

Deno.test("AgentKeys: an agent's key from another vault does not manage this one", async () => {
  const { keys, store } = keysOver();
  const elsewhere = await store.create("01JB8Q0000000000000000VAT2", "Away", WHOLE);
  await assertRejects(
    () => keys.run("vault.agent.list", {}, VAULT, { agent: elsewhere.agent.id }),
    InvalidOperationError,
  );
});

Deno.test("AgentKeys: access lets a key in with its agent's name and scope", async () => {
  const { keys, store } = keysOver();
  const { agent, key } = await store.create(VAULT, "Scout", { ...PROJECT, groups: ["core"] });
  assertEquals(await keys.access(key), {
    name: "Scout",
    agent: agent.id,
    scope: { readOnly: false, boards: [TRIP], vault: VAULT, groups: ["core"] },
    mcpMode: "code",
  });
  const missing = await keys.access(null);
  assertEquals("refused" in missing ? missing.refused : null, "missing_key");
  assert("refused" in await keys.access("forged"));
  // A key whose vault this device no longer knows is refused, not thrown.
  const away = await store.create("01JB8Q0000000000000000VAT2", "Away", WHOLE);
  const refused = await keys.access(away.key);
  assertEquals("refused" in refused ? refused.refused : null, "vault_unavailable");
});
