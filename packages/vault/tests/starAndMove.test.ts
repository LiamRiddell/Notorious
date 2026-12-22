import { newBoard } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { present } from "#test-kit";
import { join } from "@std/path";
import {
  handleVaultMessage,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A vault in a fresh temporary folder, closed and removed after `run`.
 */
async function withVault(run: (vault: VaultService) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-star-" }));
  const vault = await VaultService.start(join(root, "vault"), newId(), true);
  try {
    await run(vault);
  } finally {
    await vault.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("star: a board's star is saved, read back after reopening, and taken away", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-star-" }));
  try {
    const folder = join(root, "vault");
    const first = await VaultService.start(folder, newId(), true);
    const made = await newBoard(first, "Plan");
    const entry = present(made.created);
    const starred = await first.setStar(entry, true);
    assertEquals(starred.entries.find((it) => it.id === entry)?.starred, true);
    await first.close();
    // A second start reads the tree from disk, so the star was saved.
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.entries().find((it) => it.id === entry)?.starred, true);
    const unstarred = await second.setStar(entry, false);
    assertEquals(unstarred.entries.find((it) => it.id === entry)?.starred, undefined);
    await second.close();
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("move: a board moves into a project and back out, and never inside itself", async () => {
  await withVault(async (vault) => {
    const japan = present((await vault.createProject("Japan", null)).created);
    const inner = present((await vault.createProject("Food", japan)).created);
    const board = present((await newBoard(vault, "Budget")).created);
    const moved = await vault.move(board, japan);
    assertEquals(moved.entries.find((entry) => entry.id === board)?.parent, japan);
    // A board never leaves every project (ADR-0186); a project may go back to the top.
    await assertRejects(() => vault.move(board, null), Error, "parent project");
    assertEquals(vault.entries().find((entry) => entry.id === board)?.parent, japan);
    await vault.move(inner, null);
    const back = await vault.move(inner, japan);
    assertEquals(back.entries.find((entry) => entry.id === inner)?.parent, japan);
    // A project inside its own child, a board as a parent, or no such entry: refused.
    await assertRejects(() => vault.move(japan, inner), Error, "inside itself");
    await assertRejects(() => vault.move(japan, board), Error, "project");
    await assertRejects(() => vault.move("99@99", null), Error);
    assertEquals(vault.entries().find((entry) => entry.id === japan)?.parent, null);
  });
});

Deno.test("star: a starred board stays starred when its removal is restored", async () => {
  await withVault(async (vault) => {
    const board = present((await newBoard(vault, "Plan")).created);
    await vault.setStar(board, true);
    const before = vault.entries().find((entry) => entry.id === board);
    assert(before !== undefined);
    await vault.remove(board);
    const restored = await vault.restore([{
      key: before.id,
      kind: "board",
      name: before.name,
      parent: null,
      documentId: before.documentId,
      starred: true,
    }], null);
    assertEquals(restored.entries.find((entry) => entry.id === restored.created)?.starred, true);
  });
});

Deno.test("star and move messages: hostile fields are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  // A star that is not a boolean, entries and parents that are not tree ids, a missing or extra
  // field, and a restore whose star is not true: each refused with no vault open, so a refusal
  // that names the missing vault means the input reached it.
  const cases: Record<string, unknown>[] = [
    { type: "vault.entry.star", id: 1, entry: "1@1", starred: "true" },
    { type: "vault.entry.star", id: 2, entry: "1@1", starred: 1 },
    { type: "vault.entry.star", id: 3, entry: "__proto__", starred: true },
    { type: "vault.entry.star", id: 4, entry: "1@1" },
    { type: "vault.entry.star", id: 5, entry: "1@1", starred: true, extra: 1 },
    { type: "vault.entry.move", id: 6, entry: "1@1", parent: "../x" },
    { type: "vault.entry.move", id: 7, entry: "constructor", parent: null },
    { type: "vault.entry.move", id: 8, entry: "1@1" },
    {
      type: "vault.entry.restore",
      id: 9,
      parent: null,
      entries: [
        { key: "1@1", kind: "board", name: "x", parent: null, documentId: newId(), starred: "yes" },
      ],
    },
  ];
  for (const message of cases) {
    handleVaultMessage(state, message, [], (reply) => replies.push(reply));
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
  assertEquals(replies.length, cases.length);
  for (const reply of replies) {
    assert(reply.type === "error");
    assertEquals(reply.code, "invalid_message", `refused for the input: ${reply.message}`);
  }
});
