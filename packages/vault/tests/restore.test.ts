import { newBoard } from "./projectKit.ts";
import { AS_TEST_DEVICE } from "./deviceKit.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { join } from "@std/path";
import { fieldsOf, read, text } from "@notorious/validation";
import {
  handleVaultMessage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * What `vault.start` answers when the vault cannot be opened.
 */
const REFUSED_ANSWER = fieldsOf({ refused: fieldsOf({ problem: text({ max: 100 }) }) });

/**
 * A vault in a fresh temporary folder, closed and removed after `run`.
 */
async function withVault(run: (vault: VaultService) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-restore-" }));
  const vault = await VaultService.start(join(root, "vault"), newId(), true);
  try {
    await run(vault);
  } finally {
    await vault.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("restore: a removed project comes back with its boards pointing at their documents", async () => {
  await withVault(async (vault) => {
    const japan = present((await vault.createProject("Japan", null)).created);
    const made = await vault.createBoard("Budget", japan);
    const board = present(made.board);
    const before = vault.entries();
    await vault.remove(japan);
    assertEquals(vault.entries(), []);
    const restored = await vault.restore(
      before.map((entry) => ({
        key: entry.id,
        kind: entry.kind,
        name: entry.name,
        parent: entry.parent,
        documentId: entry.documentId,
      })),
      null,
    );
    assertEquals(restored.entries.map((entry) => entry.name), ["Japan", "Budget"]);
    assertEquals(restored.entries[1]?.documentId, board);
    assertEquals(restored.entries[1]?.parent, restored.entries[0]?.id);
  });
});

Deno.test("restore: a board whose document is gone, or already in the tree, is skipped", async () => {
  await withVault(async (vault) => {
    const made = await newBoard(vault, "Live");
    const restored = await vault.restore([
      { key: "1@1", kind: "board", name: "Again", parent: null, documentId: made.board },
      { key: "2@1", kind: "board", name: "Ghost", parent: null, documentId: newId() },
    ], null);
    assertEquals(restored.entries.map((entry) => entry.name), ["Tests", "Live"]);
    assertEquals(restored.created, null);
  });
});

Deno.test("restore: an entry goes under its old project only while that project exists", async () => {
  await withVault(async (vault) => {
    const made = await newBoard(vault, "Loose");
    const kept = vault.entries().find((entry) => entry.kind === "board");
    assert(kept !== undefined);
    await vault.remove(kept.id);
    const restored = await vault.restore(
      [{ key: kept.id, kind: "board", name: "Loose", parent: null, documentId: made.board }],
      "99@99",
    );
    const back = restored.entries.find((entry) => entry.id === restored.created);
    const unfiled = restored.entries.find((entry) => entry.name === "Unfiled");
    assert(unfiled !== undefined, "the Unfiled project was made");
    assertEquals(back?.parent, unfiled.id, "a project that is gone puts a board in Unfiled");
  });
});

Deno.test("restore message: hostile entries are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const send = (entries: unknown) =>
    handleVaultMessage(
      state,
      { type: "vault.entry.restore", id: 1, entries, parent: null },
      [],
      (reply) => replies.push(reply),
    );
  // Empty, not a list, a bad kind, a bad key, a parent that comes later, a path for a
  // document id, and a field no entry has.
  const cases: unknown[] = [
    [],
    "entries",
    [{ key: "1@1", kind: "folder", name: "x", parent: null, documentId: null }],
    [{ key: "../x", kind: "project", name: "x", parent: null, documentId: null }],
    [{ key: "2@1", kind: "board", name: "x", parent: "1@1", documentId: newId() }],
    [{ key: "1@1", kind: "board", name: "x", parent: null, documentId: "../../etc" }],
    [{ key: "1@1", kind: "project", name: "x", parent: null, documentId: null, extra: 1 }],
  ];
  for (const entries of cases) send(entries);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input, not for the missing vault");
  }
});

Deno.test("open: a missing folder is named, and the worker answers a refusal by its problem", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-missing-" }));
  try {
    const gone = join(root, "gone");
    const state = new VaultWorkerState();
    const replies: VaultReply[] = [];
    handleVaultMessage(
      state,
      { type: "vault.start", id: 1, folder: gone, ...AS_TEST_DEVICE, create: false, journal: null },
      [],
      (reply) => replies.push(reply),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const reply = present(replies[0], "the reply");
    assert(reply.type === "vault.reply", JSON.stringify(reply));
    const answer = read(REFUSED_ANSWER, reply.value, "the answer");
    assertEquals(answer.refused.problem, "missing_folder");
    assertEquals(state.service, null, "a refused vault leaves no vault open");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("look: a project's icon is kept, comes back with a restore, and an old removal still restores", async () => {
  await withVault(async (vault) => {
    const japan = present((await vault.createProject("Japan", null)).created);
    const changed = await vault.setLook(japan, "plane", "blue");
    assertEquals([changed.entries[0]?.icon, changed.entries[0]?.tone], ["plane", "blue"]);
    const before = vault.entries()[0];
    assert(before !== undefined);
    await vault.remove(japan);
    const restored = await vault.restore([{
      key: before.id,
      kind: "project",
      name: before.name,
      parent: null,
      documentId: null,
      icon: before.icon ?? null,
      tone: before.tone ?? null,
    }], null);
    assertEquals([restored.entries[0]?.icon, restored.entries[0]?.tone], ["plane", "blue"]);
    // A removal kept before icons existed has no look, and restores with the default.
    const old = await vault.restore(
      [{ key: "5@5", kind: "project", name: "Older", parent: null, documentId: null }],
      null,
    );
    const older = old.entries.find((entry) => entry.name === "Older");
    assertEquals([older?.icon, older?.tone], [null, null]);
  });
});

Deno.test("look message: hostile looks are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const send = (fields: Record<string, unknown>) =>
    handleVaultMessage(
      state,
      { type: "vault.entry.look", id: 1, ...fields },
      [],
      (reply) => replies.push(reply),
    );
  // A number for an icon, one too long, a path for an entry, a missing tone and an extra field.
  const cases: Record<string, unknown>[] = [
    { entry: "1@1", icon: 7, tone: null },
    { entry: "1@1", icon: "x".repeat(65), tone: null },
    { entry: "../x", icon: "plane", tone: null },
    { entry: "1@1", icon: "plane" },
    { entry: "1@1", icon: "plane", tone: null, extra: true },
  ];
  for (const fields of cases) send(fields);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", "refused for the input");
  }
});
