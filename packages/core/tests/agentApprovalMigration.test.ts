/**
 * @module
 * The approvals of ADR-0026 carried over to agents added by name (ADR-0361): each remembered
 * approval becomes an agent of its vault with the same reach and no key, the old settings are
 * cleared once the agents are kept, nothing connects as a carried agent until the person makes
 * its key, and the carry runs once. Boundary: no approvals, a vault with none. Hostile: approvals
 * named like prototype members, malformed approvals, a write that fails midway, and a value a
 * newer build wrote.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { AGENT_KEY_MADE, AGENT_LIST } from "@notorious/protocol";
import { read } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { grantsKey } from "../src/agentApprovals.ts";
import { agentKeyStoreOver, legacyApprovals } from "../src/agentApprovalMigration.ts";
import { AGENT_KEYS_SETTING } from "../src/agentKeyStore.ts";
import { AppCore } from "../src/appCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * App state knowing one vault, with `grants` remembered for it, and its id.
 */
async function stateWith(grants: Record<string, unknown>): Promise<{
  state: MemoryAppState;
  vault: string;
}> {
  const state = new MemoryAppState();
  const vault = newId();
  await state.putVault({
    id: vault,
    name: "Research",
    path: "C:/vaults/research",
    lastOpened: "2026-10-01T00:00:00.000Z",
  });
  await state.setSetting(grantsKey(vault), JSON.stringify(grants));
  return { state, vault };
}

Deno.test("migration: each approval becomes an agent of its vault with its reach and no key", async () => {
  const { state, vault } = await stateWith({
    "research agent": { reach: "read", target: null, grantedAt: "2026-10-01T00:00:00.000Z" },
    "writer": { reach: "vault", target: null, grantedAt: "2026-10-02T00:00:00.000Z" },
    "planner": { reach: "board", target: BOARD, grantedAt: "2026-10-03T00:00:00.000Z" },
    "scout": { reach: "project", target: "1@1", grantedAt: "2026-10-04" },
  });
  const store = agentKeyStoreOver(() => state);
  const agents = await store.list(vault);
  assertEquals(agents.map((agent) => [agent.name, agent.permissions, agent.hash]), [
    ["research agent", { reach: "vault", write: false }, null],
    ["writer", { reach: "vault", write: true }, null],
    ["planner", { reach: "boards", boards: [BOARD], write: true }, null],
    ["scout", { reach: "project", project: "1@1", write: true }, null],
  ]);
  assertEquals(await state.getSetting(grantsKey(vault)), null, "the old approvals are cleared");
  // The carry runs once: approvals written again later are not carried.
  await state.setSetting(grantsKey(vault), JSON.stringify({ late: agents[0] }));
  assertEquals((await agentKeyStoreOver(() => state).list(vault)).length, 4);
});

Deno.test("migration: no approvals still writes the value, so it never runs again", async () => {
  const state = new MemoryAppState();
  await agentKeyStoreOver(() => state).list(newId());
  const kept = await state.getSetting(AGENT_KEYS_SETTING);
  assertEquals(typeof kept === "string" ? JSON.parse(kept) : null, {
    version: 2,
    agents: [],
    revoked: [],
  });
});

Deno.test("migration: hostile: prototype names and malformed approvals carry over only what reads", async () => {
  await expectPrototypeUntouched(async () => {
    const grants: Record<string, unknown> = Object.create(null);
    const grant = { reach: "vault", target: null, grantedAt: "2026-10-01T00:00:00.000Z" };
    for (const word of PROTOTYPE_WORDS) grants[word] = grant;
    grants["broken"] = { reach: "everything", target: null, grantedAt: "x" };
    const { state, vault } = await stateWith(grants);
    const names = (await agentKeyStoreOver(() => state).list(vault)).map((agent) => agent.name);
    assert(!names.includes("broken"));
    for (const word of PROTOTYPE_WORDS.filter((each) => each.trim() !== "")) {
      assert(names.includes(word.trim()), word);
    }
  });
});

Deno.test("migration: a write that fails carries nothing, keeps the approvals and tries again", async () => {
  const { state, vault } = await stateWith({
    scout: { reach: "vault", target: null, grantedAt: "2026-10-01T00:00:00.000Z" },
  });
  let fail = true;
  const failing = {
    listVaults: () => state.listVaults(),
    getSetting: (key: string) => state.getSetting(key),
    setSetting: (key: string, value: string | number | boolean | null) =>
      fail && key === AGENT_KEYS_SETTING
        ? Promise.reject(new IOError({ message: "disk full" }))
        : state.setSetting(key, value),
  };
  const store = agentKeyStoreOver(() => failing);
  assertEquals(await store.list(vault), [], "nothing carried yet");
  assert((await state.getSetting(grantsKey(vault))) !== null, "the approvals are kept");
  fail = false;
  assertEquals((await store.list(vault)).map((agent) => agent.name), ["scout"]);
});

Deno.test("migration: a value a newer build wrote is left as it is", async () => {
  const { state, vault } = await stateWith({
    scout: { reach: "vault", target: null, grantedAt: "2026-10-01T00:00:00.000Z" },
  });
  const newer = JSON.stringify({ version: 9, agents: [], revoked: [] });
  await state.setSetting(AGENT_KEYS_SETTING, newer);
  assertEquals(await agentKeyStoreOver(() => state).list(vault), []);
  assertEquals(await state.getSetting(AGENT_KEYS_SETTING), newer);
});

Deno.test("legacyApprovals: oldest first, across every vault this device knows", async () => {
  const { state, vault } = await stateWith({
    later: { reach: "vault", target: null, grantedAt: "2026-10-09T00:00:00.000Z" },
    first: { reach: "read", target: null, grantedAt: "2026-10-01T00:00:00.000Z" },
  });
  const other = newId();
  await state.putVault({
    id: other,
    name: "Personal",
    path: "C:/vaults/personal",
    lastOpened: "2026-10-02T00:00:00.000Z",
  });
  const legacy = legacyApprovals(() => state);
  const carried = await legacy.read();
  assertEquals(carried.map((agent) => [agent.vault, agent.name]), [[vault, "first"], [
    vault,
    "later",
  ]]);
  await legacy.clear();
  assertEquals(await state.getSetting(grantsKey(vault)), null);
  assertEquals(await state.getSetting(grantsKey(other)), null);
});

Deno.test("migration: through the core, a carried agent connects only once it has a key", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-carry-" }));
  const appState = new MemoryAppState();
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Research", location: root });
    const vault = core.openVaultId ?? "";
    const grant = { reach: "vault", target: null, grantedAt: "2026-10-01T00:00:00.000Z" };
    await appState.setSetting(grantsKey(vault), JSON.stringify({ scout: grant }));
    const listed = read(AGENT_LIST, await core.runCommand("vault.agent.list", {}));
    assertEquals(listed.agents.map((agent) => [agent.name, agent.keyed]), [["scout", false]]);
    const id = listed.agents[0]?.id ?? "";
    // No key reaches it until one is made.
    const guess = await core.agentAccess(`notorious_${id}_${"0".repeat(64)}`, { name: "scout" });
    assert(guess !== null && "refused" in guess && guess.refused === "unknown_key");
    const made = read(AGENT_KEY_MADE, await core.runCommand("vault.agent.key", { agent: id }));
    const access = await core.agentAccess(made.key, { name: "someone else" });
    assert(access !== null && "scope" in access);
    assertEquals(access.name, "scout");
    assertEquals(access.scope, { readOnly: false, boards: "all", vault });
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
