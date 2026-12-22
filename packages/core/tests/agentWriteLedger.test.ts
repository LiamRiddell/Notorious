/**
 * @module
 * Where the agent write ledger is kept between runs (#1755): in the app state, a setting a vault.
 * What agents added before a restart is read back once, a burst of charges is written once a
 * moment later, and a kept value that is not JSON, is too long or is of no form is passed over, so
 * a vault counts from nothing and never from a damaged number. A state that fails to read or to
 * write is logged and loses only what it was to keep.
 */
import { assert, assertEquals } from "@std/assert";
import { MemoryAppState, newId } from "@notorious/vault";
import { WriteBudget, type WriteLedgerRecord } from "@notorious/mcp-gateway";
import { IOError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { AgentWriteLedger, ledgerKey, MAX_LEDGER_TEXT } from "../src/agentWriteLedger.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const RECORD: WriteLedgerRecord = { vault: 4_000, conversations: [["c1", 3_000], ["c2", 1_000]] };

/**
 * A state holding `settings`, with the vaults it lists.
 */
async function stateWith(settings: Record<string, string>) {
  const state = new MemoryAppState();
  for (const [key, value] of Object.entries(settings)) await state.setSetting(key, value);
  await state.putVault({
    id: VAULT,
    name: "Vault",
    path: "C:\Vault",
    lastOpened: "2026-11-20T00:00:00.000Z",
  });
  return state;
}

Deno.test("agent write ledger: a record is kept, flushed once, and read back after a restart", async () => {
  const state = await stateWith({});
  const first = new AgentWriteLedger(state, 5);
  await first.load();
  assertEquals(first.read(VAULT), null);
  // A burst of charges is one write.
  first.write(VAULT, { vault: 1, conversations: [] });
  first.write(VAULT, RECORD);
  await first.flush();
  const stored = await state.getSetting(ledgerKey(VAULT));
  assertEquals(JSON.parse(String(stored)), RECORD);
  // A new run of the core reads it into a budget that refuses what the old one would.
  const second = new AgentWriteLedger(state);
  await second.load();
  const budget = new WriteBudget({
    conversationBytes: 3_500,
    vaultBytes: 4_500,
    bytesPerMinute: 1e9,
  });
  assert(budget.restore(second.read(VAULT)));
  assertEquals(budget.refusal({ key: "k", conversation: "c1" }, 501)?.limit, "conversation");
  assertEquals(budget.refusal({ key: "k", conversation: "c9" }, 501)?.limit, "vault");
});

Deno.test("agent write ledger: a write waits a moment and a flush sends what waits", async () => {
  const state = await stateWith({});
  const ledger = new AgentWriteLedger(state, 20);
  await ledger.load();
  ledger.write(VAULT, RECORD);
  assertEquals((await state.getSetting(ledgerKey(VAULT))) ?? null, null);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert(typeof await state.getSetting(ledgerKey(VAULT)) === "string");
  assertEquals(ledgerKey(null), "agent.writeLedger.none");
  assert(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)*$/.test(ledgerKey(VAULT)));
});

Deno.test("agent write ledger: text that is no ledger is passed over and the vault counts from nothing", async () => {
  const hostile = [
    "not json",
    "{",
    "x".repeat(MAX_LEDGER_TEXT + 1),
    "null",
    "[]",
    JSON.stringify({ vault: -1, conversations: [] }),
    JSON.stringify({ vault: 1, conversations: [["c1", "many"]] }),
    JSON.stringify({ __proto__: { vault: 5 }, vault: "x" }),
  ];
  for (const text of hostile) {
    const state = await stateWith({ [ledgerKey(VAULT)]: text });
    const ledger = new AgentWriteLedger(state);
    await ledger.load();
    const budget = new WriteBudget();
    budget.restore(ledger.read(VAULT));
    assertEquals(budget.spent({ key: "k", conversation: "c1" }).vault, 0, text.slice(0, 30));
  }
});

Deno.test("agent write ledger: a state that fails to read or to write is logged and loses only what it kept", async () => {
  const state = await stateWith({});
  const failing: typeof state = Object.assign(Object.create(state), {
    getSetting: () => Promise.reject(new IOError({ message: "the state file is gone" })),
    setSetting: () => Promise.reject(new IOError({ message: "the disk is full" })),
    listVaults: () => state.listVaults(),
  });
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const ledger = new AgentWriteLedger(failing, 5);
    await ledger.load();
    assertEquals(ledger.read(VAULT), null);
    ledger.write(newId(), RECORD);
    await ledger.flush();
  } finally {
    restore();
  }
  assert(lines.length >= 2, "both failures were logged");
});
