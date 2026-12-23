/**
 * @module
 * The vault worker's two read-only content messages (#2079): `vault.content.versions` names each
 * document's saved version from its chunk names, and `vault.content.read` gives a document's state
 * and keeps nothing loaded. Hostile ids, too many documents and a missing list are refused by the
 * schema before anything is read; a document the vault does not hold is refused by name.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { ownField } from "@notorious/validation";
import {
  chunkSetName,
  handleVaultMessage,
  MAX_CONTENT_VERSIONS,
  newId,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A worker state with a fresh vault open, removed after `run`.
 */
async function withWorker(run: (state: VaultWorkerState) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-read-" }));
  const state = new VaultWorkerState();
  state.service = await VaultService.start(join(root, "vault"), newId(), true);
  try {
    await run(state);
  } finally {
    await state.service?.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * Sends `message` to the worker and answers its reply.
 */
function ask(state: VaultWorkerState, message: Record<string, unknown>): Promise<VaultReply> {
  return new Promise((resolve) => {
    assert(handleVaultMessage(state, { id: 1, ...message }, [], resolve));
  });
}

/**
 * Whether `reply` is a refusal whose message holds `words`.
 */
function refused(reply: VaultReply, words: string): boolean {
  return reply.type !== "vault.reply" && JSON.stringify(reply).includes(words);
}

Deno.test("content read messages: a document with no chunk is named by no names, and a read of none is refused", async () => {
  await withWorker(async (state) => {
    const document = newId();
    const named = await ask(state, { type: "vault.content.versions", documents: [document] });
    assertEquals(named.type, "vault.reply");
    const versions = ownField(ownField(named, "value"), "versions");
    assertEquals(versions, [{ document, version: await chunkSetName([]) }]);
    const read = await ask(state, { type: "vault.content.read", document });
    // A document with no files is one not synced here yet, which the vault says by name
    // (Arriving, ADR-0404 §2), and nothing is created for it.
    assert(refused(read, "has not arrived in this vault yet"), JSON.stringify(read));
  });
});

Deno.test("content read messages: hostile ids and too many documents are refused before anything is read", async () => {
  await withWorker(async (state) => {
    for (const documents of [["../escape"], ["__proto__"], ["C:\\Windows"], [7], "all"]) {
      const reply = await ask(state, { type: "vault.content.versions", documents });
      assert(refused(reply, "invalid_message"), JSON.stringify(documents));
    }
    const many = Array.from({ length: MAX_CONTENT_VERSIONS + 1 }, () => newId());
    assert(
      refused(
        await ask(state, { type: "vault.content.versions", documents: many }),
        "invalid_message",
      ),
    );
    for (const document of ["../escape", "__proto__", ""]) {
      assert(
        refused(await ask(state, { type: "vault.content.read", document }), "invalid_message"),
      );
    }
  });
});
