/**
 * The vault's retention setting in the vault worker (#352): saved in the tree, read back after
 * reopening and on start, and a hostile choice refused before the vault is touched.
 */
import { AS_TEST_DEVICE, TEST_DEVICE } from "./deviceKit.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { join } from "@std/path";
import { handleVaultMessage, type VaultReply, VaultService, VaultWorkerState } from "../module.ts";

Deno.test("retention: the vault's setting is saved, read back after reopening, and on start", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-retention-" }));
  try {
    const folder = join(root, "vault");
    const first = await VaultService.start(
      folder,
      TEST_DEVICE.replica,
      true,
      null,
      null,
      null,
      TEST_DEVICE,
    );
    assertEquals(first.retention(), "30d");
    assertEquals(await first.setRetention("7d"), "7d");
    await first.close();
    // Through the worker's messages: the start answer carries it, and a set answers it.
    const state = new VaultWorkerState();
    const replies: VaultReply[] = [];
    const send = async (message: Record<string, unknown>) => {
      handleVaultMessage(state, message, [], (reply) => replies.push(reply));
      for (let tries = 0; tries < 200 && replies.length === 0; tries++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const reply = present(replies.shift());
      assert(reply.type === "vault.reply", JSON.stringify(reply));
      return reply.value;
    };
    const started = await send({
      type: "vault.start",
      id: 1,
      folder,
      ...AS_TEST_DEVICE,
      create: false,
      journal: null,
    });
    assertEquals(Reflect.get(Object(started), "retention"), "7d");
    assertEquals(
      await send({ type: "vault.retention.set", id: 2, retention: "forever" }),
      { retention: "forever" },
    );
    await state.service?.close();
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("retention message: hostile choices are refused before the vault is touched", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const cases: Record<string, unknown>[] = [
    { type: "vault.retention.set", id: 1, retention: "1d" },
    { type: "vault.retention.set", id: 2, retention: 30 },
    { type: "vault.retention.set", id: 3, retention: "__proto__" },
    { type: "vault.retention.set", id: 4, retention: "30D" },
    { type: "vault.retention.set", id: 5 },
    { type: "vault.retention.set", id: 6, retention: "30d", extra: true },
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
