/**
 * @module
 * The vault's brand colors in the vault worker (#221, ADR-0182): saved in the tree and read back
 * after reopening and on start, hostile messages refused before the vault is touched, a vault
 * moved while open refusing the change by name, and the tree's schema brought up to date on open
 * or a newer one refused.
 */
import { AS_TEST_DEVICE, TEST_DEVICE } from "./deviceKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  renameWithRetry,
} from "#test-kit";
import {
  migrateTree,
  readTreeSchema,
  TREE_MIGRATIONS,
  TREE_SCHEMA,
  VaultTree,
} from "@notorious/model";
import {
  createVault,
  DocumentStore,
  handleVaultMessage,
  newId,
  openTree,
  TREE_FOLDER,
  VaultFenceError,
  type VaultReply,
  VaultService,
  VaultStorage,
  VaultWorkerState,
} from "../module.ts";

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (folder: string, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-brand-" }));
  try {
    const folder = join(root, "vault");
    await (await VaultService.start(
      folder,
      TEST_DEVICE.replica,
      true,
      null,
      null,
      null,
      TEST_DEVICE,
    ))
      .close();
    await run(folder, root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Sends one message to a worker state and answers its reply.
 */
async function sendTo(
  state: VaultWorkerState,
  message: Record<string, unknown>,
): Promise<VaultReply> {
  const replies: VaultReply[] = [];
  handleVaultMessage(state, message, [], (reply) => replies.push(reply));
  for (let tries = 0; tries < 400 && replies.length === 0; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return present(replies.shift());
}

/**
 * The value a message is answered with, failing on an error reply.
 */
async function answer(state: VaultWorkerState, message: Record<string, unknown>): Promise<unknown> {
  const reply = await sendTo(state, message);
  assert(reply.type === "vault.reply", JSON.stringify(reply));
  return reply.value;
}

Deno.test("brand colors: saved in the tree, read back after reopening", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    assertEquals(first.brandColors(), []);
    await first.addBrandColor("ink", "Ink", "#111111", null);
    await first.addBrandColor("sea", "Sea", "#2e8b57", null);
    await first.addBrandColor("sun", "Sun", "#ffcc00", "ink");
    await first.renameBrandColor("sea", "Sea green");
    await first.reorderBrandColor("ink", null);
    assertEquals(await first.removeBrandColor("sun"), [
      { id: "sea", name: "Sea green", hex: "#2e8b57" },
      { id: "ink", name: "Ink", hex: "#111111" },
    ]);
    await first.close();
    // Another device opening the vault reads the same list.
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.brandColors().map((color) => color.id), ["sea", "ink"]);
    await second.close();
  });
});

Deno.test("brand colors: through the worker's messages, the start answer carries them", async () => {
  await withVault(async (folder) => {
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    const started = await answer(state, { ...start, journal: null });
    assertEquals(Reflect.get(Object(started), "brandColors"), []);
    const add = { type: "vault.brand.color.add", id: 2, name: "Ink", hex: "#111111" };
    assertEquals(await answer(state, { ...add, color: "ink", before: null }), {
      brandColors: [{ id: "ink", name: "Ink", hex: "#111111" }],
    });
    await answer(state, { ...add, id: 3, color: "sea", name: "Sea", before: "ink" });
    await answer(state, { type: "vault.brand.color.rename", id: 4, color: "ink", name: "Ink 2" });
    await answer(state, { type: "vault.brand.color.reorder", id: 5, color: "sea", before: null });
    assertEquals(await answer(state, { type: "vault.brand.color.remove", id: 6, color: "sea" }), {
      brandColors: [{ id: "ink", name: "Ink 2", hex: "#111111" }],
    });
    // A refusal from the tree is answered as a failure, and changes nothing.
    const again = await sendTo(state, { ...add, id: 7, color: "two", name: "INK 2", before: null });
    assert(again.type === "error" && again.message.includes("brand color named"));
    await state.service?.close();
  });
});

Deno.test("brand color messages: hostile fields are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const add = { type: "vault.brand.color.add", color: "ink", name: "Ink", hex: "#111111" };
  const cases: Record<string, unknown>[] = [
    { ...add, hex: "#ABCDEF", before: null },
    { ...add, hex: "red", before: null },
    { ...add, name: "", before: null },
    { ...add, name: " Ink", before: null },
    { ...add, name: "‮knI", before: null },
    { ...add, name: "x".repeat(65), before: null },
    { ...add, color: "a.b", before: null },
    { ...add, color: "x".repeat(65), before: null },
    { ...add },
    { ...add, before: null, extra: true },
    { type: "vault.brand.color.rename", color: "ink" },
    { type: "vault.brand.color.remove", color: 7 },
    { type: "vault.brand.color.reorder", color: "ink", before: "../x" },
  ];
  await expectPrototypeUntouched(async () => {
    for (const [index, message] of cases.entries()) {
      const reply = await sendTo(state, { ...message, id: index });
      assert(reply.type === "error", JSON.stringify(message));
      assertEquals(reply.code, "invalid_message", reply.message);
    }
    // A prototype word is an ordinary id and name: refused here only for want of a vault.
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]+$/.test(one))) {
      const reply = await sendTo(state, { ...add, id: 99, color: word, name: word, before: null });
      assert(reply.type === "error" && reply.code === "handler_failed", word);
    }
  });
  assertEquals(state.service, null);
});

Deno.test("brand colors: a vault moved while open refuses the change by name, and keeps none", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.addBrandColor("ink", "Ink", "#111111", null);
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const error = await assertRejects(
        () => vault.addBrandColor("sea", "Sea", "#2e8b57", null),
        VaultFenceError,
      );
      assertEquals(error.problem, "vault_moved");
      await assertRejects(() => vault.renameBrandColor("ink", "Ink 2"), VaultFenceError);
      await assertRejects(() => vault.removeBrandColor("ink"), VaultFenceError);
      assertEquals(vault.brandColors(), [{ id: "ink", name: "Ink", hex: "#111111" }]);
      assertEquals(vault.unsaved(), []);
    } finally {
      await renameWithRetry(moved, folder);
    }
    // Back in place, a change goes through again.
    assertEquals((await vault.addBrandColor("sea", "Sea", "#2e8b57", null)).length, 2);
    await vault.close();
  });
});

/**
 * A vault in a temporary folder whose tree an older build wrote, naming no schema, with one
 * project; removed after `run`.
 */
async function withOldVault(
  run: (folder: string, storage: VaultStorage) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-brand-" }));
  try {
    const folder = join(root, "vault");
    const { storage } = await createVault(folder, new Date(), null, null, TEST_DEVICE);
    await DocumentStore.create(storage, TREE_FOLDER, "tree");
    const old = await DocumentStore.open(storage, TREE_FOLDER, TEST_DEVICE.replica);
    new VaultTree(old.document).createProject("Old");
    old.document.commit();
    await old.save();
    assertEquals(readTreeSchema(old.document), 1);
    await run(folder, storage);
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("tree schema: a tree with none is migrated and saved on open", async () => {
  await withOldVault(async (_folder, storage) => {
    const { tree } = await openTree(storage, TEST_DEVICE.replica);
    assertEquals(readTreeSchema(tree.document), TREE_SCHEMA);
    assertEquals(tree.entries().map((entry) => entry.name), ["Old"]);
    // The migration was saved: another device reads this build's schema from the folder.
    const reread = await DocumentStore.open(storage, TREE_FOLDER, TEST_DEVICE.replica);
    assertEquals(readTreeSchema(reread.document), TREE_SCHEMA);
  });
});

Deno.test("tree schema: a tree from a newer Notorious opens the vault read-only, asking for an update (ADR-0408)", async () => {
  await withOldVault(async (folder, storage) => {
    const store = await DocumentStore.open(storage, TREE_FOLDER, TEST_DEVICE.replica);
    // Another admitted device's newer build raised the schema: here, as the same signed device.
    const newer = { from: TREE_SCHEMA, describe: "a newer build", apply: () => {} };
    migrateTree(store.document, [...TREE_MIGRATIONS, newer], TREE_SCHEMA + 1);
    await store.save();
    const vault = await VaultService.start(folder, newId(), false);
    try {
      assertEquals(vault.health().newerTree, true);
      assertEquals(vault.entries().map((entry) => entry.name), ["Old"]);
      // Every tree edit is refused before it changes anything.
      const refused = await assertRejects(() => vault.assertTreeWritable());
      assertEquals(Reflect.get(Object(refused), "problem"), "newer_format");
    } finally {
      await vault.close().catch(() => {});
    }
    // The worker opens it too, rather than refusing it.
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    const started = await answer(state, { ...start, journal: null });
    assertEquals(Reflect.get(Object(started), "refused"), undefined);
    await state.service?.close().catch(() => {});
  });
});
