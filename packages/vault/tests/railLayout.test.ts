/**
 * @module
 * The rail's pinned tools and their order in the vault worker (ADR-0465): saved in the tree and
 * read back after reopening and on start, hostile messages refused before the vault is touched,
 * a vault moved while open refusing the change by name and keeping the old list, and a vault
 * whose layout a later build wrote left alone.
 */
import { AS_TEST_DEVICE, TEST_DEVICE } from "./deviceKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  handleVaultMessage,
  newId,
  VaultFenceError,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-rail-" }));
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

Deno.test("rail layout: saved in the tree, read back after reopening on another device", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    assertEquals(first.railLayout(), { state: "none" });
    await first.setRailLayout(["select", "pen", "text"]);
    await first.setRailLayout(["select", "text", "pen", "frame"]);
    await first.close();
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.railLayout(), {
      state: "layout",
      pinned: ["select", "text", "pen", "frame"],
    });
    await second.close();
  });
});

Deno.test("rail layout: through the worker's messages, the start answer carries it", async () => {
  await withVault(async (folder) => {
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    const started = await sendTo(state, { ...start, journal: null });
    assert(started.type === "vault.reply");
    assertEquals(Reflect.get(Object(started.value), "railLayout"), { state: "none" });
    const set = await sendTo(state, {
      type: "vault.rail.layout.set",
      id: 2,
      pinned: ["select", "sticky"],
    });
    assert(set.type === "vault.reply");
    assertEquals(set.value, { railLayout: { state: "layout", pinned: ["select", "sticky"] } });
    await state.service?.close();
  });
});

Deno.test("rail layout messages: hostile fields are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const many = Array.from({ length: 51 }, (_, at) => `tool${at}`);
  const cases: Record<string, unknown>[] = [
    { pinned: "select" },
    { pinned: [1] },
    { pinned: ["__proto__"] },
    { pinned: ["1select"] },
    { pinned: ["select", "sel ect"] },
    { pinned: [".."] },
    { pinned: ["a".repeat(65)] },
    { pinned: many },
    { pinned: [], extra: true },
    {},
  ];
  await expectPrototypeUntouched(async () => {
    for (const [index, message] of cases.entries()) {
      const reply = await sendTo(state, { type: "vault.rail.layout.set", ...message, id: index });
      assert(reply.type === "error", JSON.stringify(message));
      assertEquals(reply.code, "invalid_message", reply.message);
    }
  });
  assertEquals(state.service, null);
});

Deno.test("rail layout: a repeated id is refused by the tree and changes nothing", async () => {
  await withVault(async (folder) => {
    const state = new VaultWorkerState();
    const start = { type: "vault.start", id: 1, folder, ...AS_TEST_DEVICE, create: false };
    await sendTo(state, { ...start, journal: null });
    const reply = await sendTo(state, {
      type: "vault.rail.layout.set",
      id: 2,
      pinned: ["select", "select"],
    });
    assert(reply.type === "error");
    assertEquals(state.service?.railLayout(), { state: "none" });
    await state.service?.close();
  });
});

Deno.test("rail layout: a vault moved while open refuses the change by name and keeps the old list", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.setRailLayout(["select", "text"]);
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const error = await assertRejects(
        () => vault.setRailLayout(["select", "pen"]),
        VaultFenceError,
      );
      assertEquals(error.problem, "vault_moved");
      assertEquals(vault.railLayout(), { state: "layout", pinned: ["select", "text"] });
      assertEquals(vault.unsaved(), []);
    } finally {
      await renameWithRetry(moved, folder);
    }
    // Back in place, a change goes through again.
    assertEquals(await vault.setRailLayout(["select", "pen"]), {
      state: "layout",
      pinned: ["select", "pen"],
    });
    await vault.close();
  });
});
