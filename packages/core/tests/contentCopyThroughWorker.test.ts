/**
 * A copy of a content document by value, asked of a real vault worker (#1674): the worker makes
 * the copy from the source's own files and registers its asset (`contentCopy.test.ts` in the vault
 * package makes real copies); a source the vault does not hold, a board and hostile ids are refused
 * by name through the thread, and the worker stays well.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { newId } from "@notorious/vault";
import { VaultThread } from "../src/vaultThread.ts";
import { removeWithRetry } from "#test-kit";

const BY = { name: "Table copy", addedBy: "person", project: null };

/**
 * Runs `body` against a vault worker in a fresh folder, closed and removed after.
 */
async function withThread(body: (thread: VaultThread) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-copy-thread-" }));
  const thread = await VaultThread.start(
    join(root, "Vault"),
    newId(),
    new Uint8Array(32).fill(5),
    true,
  );
  try {
    await body(thread);
  } finally {
    await thread.close();
    await removeWithRetry(root);
  }
}

Deno.test("vault copy through the worker: a source the vault does not hold, a board and hostile ids are refused", async () => {
  await withThread(async (thread) => {
    // A source not arrived in this vault yet is refused as Arriving (ADR-0404 section 2, #2423).
    await assertRejects(
      () => thread.copyContent(newId(), BY),
      Error,
      "has not arrived in this vault yet",
    );
    const project = (await thread.createProject("Plans", null)).created;
    assert(project !== null);
    const board = (await thread.createBoard("Plan", project)).board;
    assert(board !== null);
    await assertRejects(() => thread.copyContent(board, BY), Error, "not a content document");
    for (const hostile of ["../escape", "a/b", "", "__proto__", "x".repeat(500)]) {
      await assertRejects(() => thread.copyContent(hostile, BY));
    }
    // The worker is still well after the refusals.
    assertEquals((await thread.health()).saveProblem, null);
  });
});
