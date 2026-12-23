/**
 * @module
 * The vault's style presets in the vault worker (#223, ADR-0233): saved in the tree and read back
 * after reopening and on start, hostile messages refused before the vault is touched, and a vault
 * moved while open refusing the change by name.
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
  handleVaultMessage,
  newId,
  VaultFenceError,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A sticky's style as Copy style keeps it.
 */
const STICKY = Object.freeze({ fill: "light_yellow", textAlign: "center", fontSize: "auto" });

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-preset-" }));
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
    await run(folder);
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

Deno.test("style presets: saved in the tree, read back after reopening", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    assertEquals(first.stylePresets(), []);
    await first.saveStylePreset("note", "Note", "sticky", STICKY);
    await first.saveStylePreset("go", "Go", "shape", { shape: "circle" });
    await first.saveStylePreset("x", "X", "text", {});
    await first.renameStylePreset("note", "Yellow note");
    assertEquals(await first.removeStylePreset("x"), [
      { id: "go", name: "Go", kind: "shape", style: { shape: "circle" } },
      { id: "note", name: "Yellow note", kind: "sticky", style: STICKY },
    ]);
    await first.close();
    // Another device opening the vault reads the same list.
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.stylePresets().map((preset) => preset.id), ["go", "note"]);
    await second.close();
  });
});

Deno.test("style presets: through the worker's messages, the start answer carries them", async () => {
  await withVault(async (folder) => {
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    const started = await answer(state, { ...start, journal: null });
    assertEquals(Reflect.get(Object(started), "stylePresets"), []);
    const save = { type: "vault.style.preset.save", id: 2, kind: "sticky", style: STICKY };
    assertEquals(await answer(state, { ...save, preset: "note", name: "Note" }), {
      stylePresets: [{ id: "note", name: "Note", kind: "sticky", style: STICKY }],
    });
    await answer(state, { type: "vault.style.preset.rename", id: 3, preset: "note", name: "N" });
    assertEquals(
      await answer(state, { type: "vault.style.preset.remove", id: 4, preset: "note" }),
      {
        stylePresets: [],
      },
    );
    // A refusal from the tree is answered as a failure, and changes nothing.
    await answer(state, { ...save, id: 5, preset: "a", name: "Same" });
    const again = await sendTo(state, { ...save, id: 6, preset: "b", name: "SAME" });
    assert(again.type === "error" && again.message.includes("style preset named"));
    await state.service?.close();
  });
});

Deno.test("style preset messages: hostile fields are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const save = { type: "vault.style.preset.save", preset: "note", name: "Note", kind: "sticky" };
  const cases: Record<string, unknown>[] = [
    { ...save, style: { fill: 7 } },
    { ...save, style: { shape: "blob" } },
    { ...save, style: "fill: red" },
    { ...save, style: STICKY, name: "" },
    { ...save, style: STICKY, name: " Note" },
    { ...save, style: STICKY, name: "‮etoN" },
    { ...save, style: STICKY, name: "x".repeat(65) },
    { ...save, style: STICKY, kind: "constructor" },
    { ...save, style: STICKY, kind: "a b" },
    { ...save, style: STICKY, preset: "a.b" },
    { ...save, style: STICKY, preset: "x".repeat(65) },
    { ...save },
    { ...save, style: STICKY, extra: true },
    { type: "vault.style.preset.rename", preset: "note" },
    { type: "vault.style.preset.remove", preset: 7 },
  ];
  await expectPrototypeUntouched(async () => {
    for (const [index, message] of cases.entries()) {
      const reply = await sendTo(state, { ...message, id: index });
      assert(reply.type === "error", JSON.stringify(message));
      assertEquals(reply.code, "invalid_message", reply.message);
    }
    // A prototype word is an ordinary id and name: refused here only for want of a vault.
    for (const word of PROTOTYPE_WORDS.filter((one) => /^[A-Za-z0-9_-]+$/.test(one))) {
      const reply = await sendTo(state, { ...save, id: 99, preset: word, name: word, style: {} });
      assert(reply.type === "error" && reply.code === "handler_failed", word);
    }
  });
  assertEquals(state.service, null);
});

Deno.test("style presets: a vault moved while open refuses the change by name, and keeps none", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.saveStylePreset("note", "Note", "sticky", STICKY);
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const error = await assertRejects(
        () => vault.saveStylePreset("go", "Go", "shape", {}),
        VaultFenceError,
      );
      assertEquals(error.problem, "vault_moved");
      await assertRejects(() => vault.renameStylePreset("note", "N"), VaultFenceError);
      await assertRejects(() => vault.removeStylePreset("note"), VaultFenceError);
      assertEquals(vault.stylePresets().map((preset) => preset.name), ["Note"]);
      assertEquals(vault.unsaved(), []);
    } finally {
      await renameWithRetry(moved, folder);
    }
    // Back in place, a change goes through again.
    assertEquals((await vault.saveStylePreset("go", "Go", "shape", {})).length, 2);
    await vault.close();
  });
});
