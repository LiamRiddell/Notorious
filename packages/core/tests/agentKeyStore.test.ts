/**
 * @module
 * The agents the person added and their keys' hashes (#1558, ADR-0361): what is kept holds no
 * key, a key is checked and refused by name, names are cleaned and kept apart, and a value a newer
 * build wrote is never written over.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type AgentPermissions, MAX_AGENTS } from "@notorious/protocol";
import { MemoryAppState } from "@notorious/vault";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import {
  AGENT_KEYS_SETTING,
  AgentKeyStore,
  cleanAgentName,
  type KeyCheck,
  readAgentKeys,
  viewOf,
} from "../src/agentKeyStore.ts";

const VAULT = "01JB8Q0000000000000000VAT1";
const OTHER_VAULT = "01JB8Q0000000000000000VAT2";
const WHOLE: AgentPermissions = { reach: "vault", write: true };

/**
 * The id of the agent a check found, or null for a refusal.
 */
function idOf(check: KeyCheck): string | null {
  return "agent" in check ? check.agent.id : null;
}

/**
 * The name of the agent a check found, or null for a refusal.
 */
function nameOf(check: KeyCheck): string | null {
  return "agent" in check ? check.agent.name : null;
}

/**
 * A store over app state in memory, with every value it wrote.
 */
function storeOver() {
  const state = new MemoryAppState();
  const written: string[] = [];
  const store = new AgentKeyStore({
    getSetting: (key) => state.getSetting(key),
    setSetting: (key, value) => {
      written.push(String(value));
      return state.setSetting(key, value);
    },
  });
  return { state, store, written };
}

Deno.test("AgentKeyStore: a new agent's key is answered once and kept only as a hash", async () => {
  const { store, written } = storeOver();
  const { agent, key } = await store.create(VAULT, "Research agent", WHOLE);
  assertEquals(agent.name, "Research agent");
  assert(agent.hash !== null && agent.salt !== null);
  const secret = key.slice(-64);
  assert(written.every((value) => !value.includes(secret) && !value.includes(key)));
  const listed = (await store.list(VAULT)).map(viewOf);
  assertEquals(listed, [{
    id: agent.id,
    name: "Research agent",
    permissions: WHOLE,
    keyed: true,
    mcpMode: "code",
    createdAt: agent.createdAt,
  }]);
  assert(!JSON.stringify(listed).includes(agent.hash ?? "-"));
  assertEquals(await store.list(OTHER_VAULT), []);
});

Deno.test("AgentKeyStore: a key is checked, and every other one refused by name", async () => {
  const { store } = storeOver();
  const { agent, key } = await store.create(VAULT, "Scout", WHOLE);
  assertEquals(await store.verify(key), { agent });
  assertEquals(await store.verify(null), { refused: "missing_key" });
  assertEquals(await store.verify("not a key"), { refused: "malformed_key" });
  assertEquals(await store.verify(key.slice(0, -1)), { refused: "malformed_key" });
  assertEquals(await store.verify(`${key}${"0".repeat(10_000)}`), { refused: "malformed_key" });
  // The right id with a forged secret, and an id nobody has, are both unknown.
  const forged = key.slice(0, -1) + (key.endsWith("0") ? "1" : "0");
  assertEquals(await store.verify(forged), { refused: "unknown_key" });
  const stranger = `notorious_${"f".repeat(16)}_${"0".repeat(64)}`;
  assertEquals(await store.verify(stranger), { refused: "unknown_key" });
});

Deno.test("AgentKeyStore: a new key replaces the old one, and revoking refuses it as revoked", async () => {
  const { store } = storeOver();
  const { agent, key } = await store.create(VAULT, "Scout", WHOLE);
  const renewed = await store.newKey(agent.id, VAULT);
  assertEquals(await store.verify(key), { refused: "unknown_key" });
  assertEquals(idOf(await store.verify(renewed.key)), agent.id);
  await store.revoke(agent.id, VAULT);
  assertEquals(await store.verify(renewed.key), { refused: "revoked_key" });
  assertEquals(await store.list(VAULT), []);
  await assertRejects(() => store.revoke(agent.id, VAULT), NotFoundError);
});

Deno.test("AgentKeyStore: an agent of another vault is not found there", async () => {
  const { store } = storeOver();
  const { agent } = await store.create(VAULT, "Scout", WHOLE);
  await assertRejects(() => store.get(agent.id, OTHER_VAULT), NotFoundError);
  await assertRejects(() => store.rename(agent.id, OTHER_VAULT, "Other"), NotFoundError);
  await assertRejects(() => store.revoke(agent.id, OTHER_VAULT), NotFoundError);
  await assertRejects(() => store.newKey(agent.id, OTHER_VAULT), NotFoundError);
});

Deno.test("cleanAgentName: hidden characters go, and an empty or built-in name is refused", () => {
  assertEquals(cleanAgentName("  Scout​  ", []), "Scout");
  for (const name of ["", "   ", "​‮", "Claude (built-in agent)", "x (BUILT-IN AGENT)"]) {
    let refused = false;
    try {
      cleanAgentName(name, []);
    } catch (error) {
      refused = error instanceof ArgumentError;
    }
    assert(refused, JSON.stringify(name));
  }
});

Deno.test("AgentKeyStore: a name written alike in look-alike characters is taken", async () => {
  const { store } = storeOver();
  await store.create(VAULT, "Scout", WHOLE);
  // Fullwidth letters fold to the plain ones, and case and spacing do not matter.
  for (const name of ["scout", " SCOUT ", "Ｓcout"]) {
    await assertRejects(() => store.create(VAULT, name, WHOLE), ArgumentError);
  }
  // Another vault may have its own Scout.
  assertEquals((await store.create(OTHER_VAULT, "Scout", WHOLE)).agent.name, "Scout");
});

Deno.test("AgentKeyStore: prototype words are ordinary names", async () => {
  const { store } = storeOver();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      if (word.trim() === "") continue;
      const { agent, key } = await store.create(VAULT, word, WHOLE);
      assertEquals(nameOf(await store.verify(key)), agent.name);
    }
  });
});

Deno.test("AgentKeyStore: past the most agents, another is refused", async () => {
  const { store } = storeOver();
  for (let at = 0; at < MAX_AGENTS; at++) await store.create(VAULT, `Agent ${at}`, WHOLE);
  await assertRejects(() => store.create(VAULT, "One more", WHOLE), LimitExceededError);
});

Deno.test("AgentKeyStore: a value a newer build wrote reads as no agents and is never written over", async () => {
  const { state, store } = storeOver();
  const newer = JSON.stringify({ version: 3, agents: [{ anything: true }], revoked: [] });
  await state.setSetting(AGENT_KEYS_SETTING, newer);
  assertEquals(await store.list(VAULT), []);
  await assertRejects(() => store.create(VAULT, "Scout", WHOLE), InvalidOperationError);
  assertEquals(await state.getSetting(AGENT_KEYS_SETTING), newer);
});

Deno.test("readAgentKeys: a value that is not the shape, or too long, reads as no agents", () => {
  for (
    const kept of [42, "not json", "{}", "[]", JSON.stringify({ version: 1 }), "x".repeat(600_000)]
  ) {
    assertEquals(readAgentKeys(kept).value.agents, [], String(kept).slice(0, 20));
    assertEquals(readAgentKeys(kept).newer, false);
  }
  assertEquals(readAgentKeys(null).empty, true);
});

Deno.test("AgentKeyStore: carried-over agents have no key until one is made", async () => {
  const { store } = storeOver();
  await store.create(VAULT, "Scout", WHOLE);
  const added = await store.carryOver([
    { vault: VAULT, name: "Writer", permissions: WHOLE, at: "2026-10-01T00:00:00.000Z" },
    { vault: VAULT, name: "scout", permissions: WHOLE, at: "2026-10-01T00:00:00.000Z" },
    { vault: VAULT, name: "​", permissions: WHOLE, at: "2026-10-01T00:00:00.000Z" },
  ]);
  assertEquals(added, 1);
  const writer = (await store.list(VAULT)).find((agent) => agent.name === "Writer");
  assertEquals(writer?.hash, null);
  assertEquals(writer === undefined ? null : viewOf(writer).keyed, false);
  // No key reaches an agent with none, whatever is sent for it.
  const guess = `notorious_${writer?.id ?? ""}_${"0".repeat(64)}`;
  assertEquals(await store.verify(guess), { refused: "unknown_key" });
  const made = await store.newKey(writer?.id ?? "", VAULT);
  assertEquals(idOf(await store.verify(made.key)), writer?.id);
});

Deno.test("AgentKeyStore: a failing write logs nothing of the key", async () => {
  const lines: string[] = [];
  const stop = routeErrorLog((line) => lines.push(line));
  try {
    const state = new MemoryAppState();
    let fail = false;
    const store = new AgentKeyStore({
      getSetting: (key) => state.getSetting(key),
      setSetting: (key, value) =>
        fail ? Promise.reject(new IOError({ message: "disk full" })) : state.setSetting(key, value),
    });
    const { agent, key } = await store.create(VAULT, "Scout", WHOLE);
    fail = true;
    await assertRejects(() => store.newKey(agent.id, VAULT));
    await assertRejects(() => store.rename(agent.id, VAULT, "Other"));
    // The key still in use is the one made first, and nothing logged holds it.
    fail = false;
    assertEquals(idOf(await store.verify(key)), agent.id);
    assert(lines.every((line) => !line.includes(key.slice(-64))));
  } finally {
    stop();
  }
});

Deno.test("two apps on one account share no agent keys (#3108)", async () => {
  // Each app keeps its agents in its own app state; a key made by one is unknown to the other.
  const first = new AgentKeyStore(new MemoryAppState());
  const second = new AgentKeyStore(new MemoryAppState());
  const { key } = await first.create(VAULT, "Claude", WHOLE);
  assertEquals(idOf(await first.verify(key)) !== null, true);
  const refused = await second.verify(key);
  assertEquals("refused" in refused ? refused.refused : null, "unknown_key");
  assertEquals((await second.read()).value.agents, []);
});
