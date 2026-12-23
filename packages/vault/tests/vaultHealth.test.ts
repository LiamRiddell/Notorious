import { newBoard } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { present, removeWithRetry, renameWithRetry } from "#test-kit";
import { join } from "@std/path";
import { Board, CrdtDocument } from "@notorious/model";
import {
  handleVaultMessage,
  isAccessDenied,
  isDiskFull,
  MAX_UNSAVED_BYTES,
  newId,
  SAVE_RETRY_MS,
  type VaultReply,
  VaultService,
  VaultWorkerState,
} from "../module.ts";

/**
 * A vault in a fresh temporary folder with one board loaded, closed and removed after `run`.
 */
async function withBoard(
  run: (vault: VaultService, board: string, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-health-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true);
  try {
    const board = present((await newBoard(vault, "Budget")).board);
    await vault.loadBoard(board);
    await run(vault, board, folder);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * A change to `board` as the board worker sends it: a note added at `x`.
 */
async function noteAt(vault: VaultService, board: string, x: number): Promise<Uint8Array> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id: `note${x}`, kind: "note", x, y: 0, w: 200, h: 100 });
  edited.commit();
  return document.exportSince(before);
}

/**
 * Puts a file where the board's next chunk goes, so its next save is refused, and answers a
 * function that takes it away again.
 */
async function blockNextSave(folder: string, board: string): Promise<() => Promise<void>> {
  const changes = join(folder, "docs", board, "changes");
  const [replica] = [...Deno.readDirSync(changes)].map((entry) => entry.name);
  assert(replica !== undefined);
  const chunks = [...Deno.readDirSync(join(changes, replica))].length;
  const next = join(changes, replica, `${String(chunks + 1).padStart(6, "0")}.chg`);
  await Deno.writeTextFile(next, "in the way");
  return async () => await Deno.remove(next);
}

Deno.test("health: a fresh vault saves and skips nothing", async () => {
  await withBoard((vault) => {
    assertEquals(vault.health(), {
      saveProblem: null,
      diskFull: false,
      skipped: [],
      reach: "ok",
      newerBoards: [],
      reopen: [],
    });
    return Promise.resolve();
  });
});

Deno.test("health: a refused save keeps the change, reports it, and Try again saves it", async () => {
  await withBoard(async (vault, board, folder) => {
    const unblock = await blockNextSave(folder, board);
    vault.append(board, await noteAt(vault, board, 40));
    let failed = false;
    await vault.flush(board).catch(() => (failed = true));
    assert(failed);
    const health = vault.health();
    assert(health.saveProblem !== null);
    assertEquals(health.diskFull, false);
    // Trying again while the file is still in the way keeps the problem and the change.
    assert((await vault.retrySaves()).saveProblem !== null);
    await unblock();
    assertEquals((await vault.retrySaves()).saveProblem, null);
    // The change reached the disk: a fresh open of the vault reads the note.
    await vault.close();
    const reopened = await VaultService.start(folder, newId(), false);
    try {
      const document = CrdtDocument.create();
      document.import(await reopened.loadBoard(board));
      assert(Board.open(document).hasBlock("note40"));
    } finally {
      await reopened.close();
    }
  });
});

Deno.test("health: a board that can't be saved is kept when it is let go", async () => {
  await withBoard(async (vault, board, folder) => {
    const unblock = await blockNextSave(folder, board);
    vault.append(board, await noteAt(vault, board, 80));
    let failed = false;
    await vault.unload(board).catch(() => (failed = true));
    assert(failed);
    await unblock();
    assertEquals((await vault.retrySaves()).saveProblem, null);
  });
});

Deno.test("health: the retry waits ten seconds, and disk-full errors are recognized", () => {
  assertEquals(SAVE_RETRY_MS, 10_000);
  assert(isDiskFull("There is not enough space on the disk. (os error 112)"));
  assert(isDiskFull("No space left on device (os error 28)"));
  assert(!isDiskFull("Access is denied. (os error 5)"));
  assert(!isDiskFull("os error 1120"));
  assert(!isDiskFull(""));
});

Deno.test("health: with no vault open, health and retry are refused, and so is a message with a forged prototype", async () => {
  const state = new VaultWorkerState();
  const replies: VaultReply[] = [];
  const post = (reply: VaultReply) => replies.push(reply);
  handleVaultMessage(state, { type: "vault.health", id: 1 }, [], post);
  handleVaultMessage(state, { type: "vault.save.retry", id: 2 }, [], post);
  handleVaultMessage(
    state,
    { type: "vault.health", id: 3, __proto__: { x: 1 }, extra: 1 },
    [],
    post,
  );
  await new Promise((resolve) => setTimeout(resolve, 50));
  assertEquals(replies.length, 3);
  assertEquals(replies.map((reply) => reply.type), ["error", "error", "error"]);
  const forged = replies.find((reply) => reply.id === 3);
  assertEquals(
    forged?.type === "error" ? forged.message : undefined,
    "vault.health: must be a plain object",
  );
});

/**
 * Takes away the right to list `folder`, as Windows does when access is refused, and answers
 * a function that gives it back; or null where the test runs with rights nothing can take.
 */
async function lockFolder(folder: string): Promise<(() => Promise<void>) | null> {
  const windows = Deno.build.os === "windows";
  const run = (args: string[]) =>
    new Deno.Command(windows ? "icacls" : "chmod", { args, stdout: "null", stderr: "null" })
      .output();
  await run(windows ? [folder, "/deny", "*S-1-1-0:(OI)(CI)(RD)"] : ["000", folder]);
  const unlock = async () => {
    await run(windows ? [folder, "/remove:d", "*S-1-1-0"] : ["755", folder]);
  };
  try {
    for await (const _ of Deno.readDir(folder)) break;
  } catch {
    return unlock;
  }
  await unlock();
  return null;
}

Deno.test("reach: a vault folder moved while open is noticed, and saves wait for it", async () => {
  await withBoard(async (vault, board, folder) => {
    assertEquals((await vault.check()).reach, "ok");
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      assertEquals((await vault.check()).reach, "moved");
      vault.append(board, await noteAt(vault, board, 120));
      assert(await vault.flush(board).then(() => false, () => true), "the save is refused");
      assert(vault.unsaved().some((change) => change.board === board));
    } finally {
      await renameWithRetry(moved, folder);
    }
    // Back in place, the next try saves it.
    assertEquals((await vault.check()).reach, "ok");
    assertEquals((await vault.retrySaves()).saveProblem, null);
    assertEquals(vault.unsaved(), []);
  });
});

Deno.test("reach: the unsaved edits of a moved vault are saved in it at its new place", async () => {
  await withBoard(async (vault, board, folder) => {
    const moved = `${folder} on another drive`;
    await renameWithRetry(folder, moved);
    vault.append(board, await noteAt(vault, board, 160));
    await vault.flush(board).catch(() => {});
    const changes = vault.unsaved();
    assertEquals(changes.map((change) => change.board), [board]);
    const replica = newId();
    const found = await VaultService.start(moved, replica, false);
    try {
      for (const change of changes) await found.merge(change);
      const document = CrdtDocument.create();
      document.import(await found.loadBoard(board));
      assert(Board.open(document).hasBlock("note160"));
    } finally {
      await found.close();
      await renameWithRetry(moved, folder);
    }
  });
});

Deno.test("reach: hostile merges are refused, and a board not in the vault is not made", async () => {
  await withBoard(async (vault) => {
    const garbage = { board: null, update: new Uint8Array([9, 9, 9]) };
    assert(await vault.merge(garbage).then(() => false, () => true));
    const stranger = { board: newId(), update: new Uint8Array([1]) };
    assert(await vault.merge(stranger).then(() => false, () => true));
    const huge = { board: null, update: new Uint8Array(0) };
    Object.defineProperty(huge.update, "byteLength", { value: MAX_UNSAVED_BYTES + 1 });
    assert(await vault.merge(huge).then(() => false, () => true));
  });
});

Deno.test("reach: a vault folder Windows stops reading while open says so", async () => {
  await withBoard(async (vault, _board, folder) => {
    const unlock = await lockFolder(folder);
    if (unlock === null) return;
    try {
      assertEquals((await vault.check()).reach, "denied");
    } finally {
      await unlock();
    }
    assertEquals((await vault.check()).reach, "ok");
  });
});

Deno.test("reach: a vault folder Windows won't let the app read is refused by name", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-locked-" }));
  const folder = join(root, "vault");
  await (await VaultService.start(folder, newId(), true)).close();
  const unlock = await lockFolder(folder);
  try {
    if (unlock === null) return;
    const refused = await VaultService.start(folder, newId(), false).then(
      () => null,
      (error) => error,
    );
    assertEquals(refused?.problem, "cant_read");
  } finally {
    await unlock?.();
    await removeWithRetry(root);
  }
});

Deno.test("reach: access refusals are told from other failures", () => {
  assert(isAccessDenied("Access is denied. (os error 5)"));
  assert(isAccessDenied("Permission denied (os error 13)"));
  assert(!isAccessDenied("os error 53"));
  assert(!isAccessDenied("There is not enough space on the disk. (os error 112)"));
});
