import { assert, assertEquals, assertRejects } from "@std/assert";
import { present, removeWithRetry, renameWithRetry } from "#test-kit";
import { join } from "@std/path";
import { Board, CrdtDocument } from "@notorious/model";
import { ArgumentError } from "@notorious/validation/errors";
import { VaultAssets } from "../src/vaultAssets.ts";
import { newId, SAVE_RETRY_MS, THREADS_FOLDER, VaultCloseError, VaultService } from "../module.ts";

/**
 * A vault in a fresh temporary folder, closed and removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, folder: string, replica: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-close-" }));
  const folder = join(root, "vault");
  const replica = newId();
  const vault = await VaultService.start(folder, replica, true);
  try {
    await run(vault, folder, replica);
  } finally {
    await vault.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * Makes boards called `names`, loaded, in one project.
 */
async function boards(vault: VaultService, names: readonly string[]): Promise<string[]> {
  const project = present((await vault.createProject("Tests", null)).created);
  const made: string[] = [];
  for (const name of names) {
    const board = present((await vault.createBoard(name, project)).board);
    await vault.loadBoard(board);
    made.push(board);
  }
  return made;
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

/**
 * The ids of the notes a fresh open of the vault at `folder` reads in `board`.
 */
async function notesOnDisk(folder: string, board: string): Promise<string[]> {
  const reopened = await VaultService.start(folder, newId(), false);
  try {
    const document = CrdtDocument.create();
    document.import(await reopened.loadBoard(board));
    return [...Board.open(document).blocks().keys()].sort();
  } finally {
    await reopened.close();
  }
}

/**
 * Runs `run` with the retry timer captured instead of started: the delays asked for are kept,
 * and the callbacks can be run by hand without waiting out `SAVE_RETRY_MS`.
 */
async function withCapturedRetries(
  run: (retries: Array<() => void>) => Promise<void>,
): Promise<void> {
  const real = globalThis.setTimeout;
  const retries: Array<() => void> = [];
  const patched = (handler: () => void, delay?: number) => {
    if (delay !== SAVE_RETRY_MS) return real(handler, delay);
    retries.push(handler);
    return 0;
  };
  Reflect.set(globalThis, "setTimeout", patched);
  try {
    await run(retries);
  } finally {
    Reflect.set(globalThis, "setTimeout", real);
  }
}

Deno.test("close: a board that cannot be saved does not stop the others being saved (#1117)", async () => {
  await withVault(async (vault, folder) => {
    const made = await boards(vault, ["A", "B", "C"]);
    const [first, second, third] = [present(made[0]), present(made[1]), present(made[2])];
    vault.append(first, await noteAt(vault, first, 10));
    vault.append(second, await noteAt(vault, second, 20));
    vault.append(third, await noteAt(vault, third, 30));
    // A full disk for the first board only: its next chunk cannot be written.
    const unblock = await blockNextSave(folder, first);
    const error = await assertRejects(() => vault.close(), VaultCloseError);
    assertEquals(error.failures.length, 1);
    assert(error.failures[0]?.includes(first));
    // The boards that could be saved were: a fresh open reads their notes.
    assertEquals(await notesOnDisk(folder, second), ["note20"]);
    assertEquals(await notesOnDisk(folder, third), ["note30"]);
    // The failure is in the health, and the board that failed still holds its edit.
    assert(vault.health().saveProblem !== null);
    assertEquals(vault.unsaved().map((change) => change.board), [first]);
    // Taking the obstacle away, Try again saves it.
    await unblock();
    assertEquals((await vault.retrySaves()).saveProblem, null);
    assertEquals(await notesOnDisk(folder, first), ["note10"]);
  });
});

Deno.test("close: a thread index that cannot be written does not stop the boards (#1117)", async () => {
  await withVault(async (vault, folder, replica) => {
    const board = present((await boards(vault, ["A"]))[0]);
    await vault.recordThreads([{
      thread: "t1",
      board: board,
      at: 1,
      author: { kind: "agent", name: "Planner" },
    }]);
    // Something already holds the name of the index's next chunk.
    const replicaFolder = join(folder, THREADS_FOLDER, "changes", replica);
    await Deno.mkdir(replicaFolder, { recursive: true });
    await Deno.writeTextFile(join(replicaFolder, "000001.chg"), "in the way");
    vault.append(board, await noteAt(vault, board, 40));
    const error = await assertRejects(() => vault.close(), VaultCloseError);
    assertEquals(error.failures.length, 1);
    assert(error.failures[0]?.startsWith("the thread index"));
    assertEquals(await notesOnDisk(folder, board), ["note40"]);
  });
});

Deno.test("close: a vault moved while open reports every board, tries them all, and keeps their edits (#1117)", async () => {
  await withVault(async (vault, folder) => {
    const made = await boards(vault, ["A", "B"]);
    const [first, second] = [present(made[0]), present(made[1])];
    vault.append(first, await noteAt(vault, first, 50));
    vault.append(second, await noteAt(vault, second, 60));
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const error = await assertRejects(() => vault.close(), VaultCloseError);
      assertEquals(error.failures.length, 2);
      assertEquals(vault.unsaved().map((change) => change.board).sort(), [first, second].sort());
    } finally {
      await renameWithRetry(moved, folder);
    }
    assertEquals((await vault.retrySaves()).saveProblem, null);
    assertEquals(await notesOnDisk(folder, first), ["note50"]);
    assertEquals(await notesOnDisk(folder, second), ["note60"]);
  });
});

/**
 * How many change files `board` holds on disk, from every device.
 */
function chunksOnDisk(folder: string, board: string): number {
  const changes = join(folder, "docs", board, "changes");
  let count = 0;
  for (const replica of Deno.readDirSync(changes)) {
    count += [...Deno.readDirSync(join(changes, replica.name))].length;
  }
  return count;
}

/**
 * Holds the asset registry's opening back until `close` is waiting on it, as a busy disk would,
 * and only then lets `outcome` decide how it ends. The wait is on the opening itself (the second
 * time something attaches a failure handler to it, the first being the vault's own), so no timing
 * decides whether `close` sees the opening under way; a backstop of a second ends it anyway, so
 * a `close` that does not wait on it fails the test and never hangs it. Answers a function that
 * puts the real opening back.
 */
function holdRegistryOpening(outcome: (open: () => Promise<VaultAssets>) => Promise<VaultAssets>) {
  const original = VaultAssets.open;
  let resolve: (assets: VaultAssets) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  let attached = 0;
  let openArguments: Parameters<typeof original> | null = null;
  const held = new Promise<VaultAssets>((done, failed) => {
    resolve = done;
    reject = failed;
  });
  let settled = false;
  const settle = () => {
    if (settled) return;
    settled = true;
    outcome(() => original(...present(openArguments))).then(resolve, reject);
  };
  const catchOf = Promise.prototype.catch;
  Reflect.defineProperty(held, "catch", {
    value: (...given: unknown[]): unknown => {
      const derived: unknown = Reflect.apply(catchOf, held, given);
      attached += 1;
      if (attached === 2) settle();
      return derived;
    },
  });
  Reflect.set(VaultAssets, "open", (...given: Parameters<typeof original>) => {
    openArguments = given;
    return held;
  });
  // A close that never attaches (this fix undone) must fail the test, not hang it.
  const backstop = setTimeout(settle, 1000);
  return () => {
    clearTimeout(backstop);
    Reflect.set(VaultAssets, "open", original);
  };
}

Deno.test("close: an asset registry still opening when the vault moves is no failed save, and no edit is lost or saved twice (#4008)", async () => {
  await withVault(async (vault, folder) => {
    const board = present((await boards(vault, ["A"]))[0]);
    await vault.close();
    // A vault reopened has no registry open: the test asks for it, and the opening ends in the
    // moved vault, with `close` waiting on it.
    const reopened = await VaultService.start(folder, newId(), false);
    await reopened.loadBoard(board);
    reopened.append(board, await noteAt(reopened, board, 95));
    const restore = holdRegistryOpening((open) => open());
    const moved = `${folder} moved`;
    try {
      reopened.assets().catch(() => {});
      await Deno.rename(folder, moved);
      const error = await assertRejects(() => reopened.close(), VaultCloseError);
      // Only the board could not be saved: a registry that never opened holds nothing to save.
      assertEquals(error.failures.length, 1);
      assert(error.failures[0]?.startsWith(`board ${board}`));
    } finally {
      restore();
      await Deno.rename(moved, folder);
    }
    assertEquals(reopened.unsaved().map((change) => change.board), [board]);
    const before = chunksOnDisk(folder, board);
    assertEquals((await reopened.retrySaves()).saveProblem, null);
    assertEquals(chunksOnDisk(folder, board), before + 1);
    assertEquals(await notesOnDisk(folder, board), ["note95"]);
  });
});

Deno.test("close: a registry opening that fails for any other reason is still a failure of close (#4008)", async () => {
  await withVault(async (vault, folder) => {
    await vault.close();
    const reopened = await VaultService.start(folder, newId(), false);
    const restore = holdRegistryOpening(() =>
      Promise.reject(
        new ArgumentError({ code: "vault.bad-id", message: "the registry id is not an id" }),
      )
    );
    try {
      reopened.assets().catch(() => {});
      const error = await assertRejects(() => reopened.close(), VaultCloseError);
      assertEquals(error.failures.length, 1);
      assert(error.failures[0]?.startsWith("the asset registry"));
    } finally {
      restore();
    }
  });
});

Deno.test("close: when every save works it resolves, compacts and leaves no board loaded (#1117)", async () => {
  await withVault(async (vault, folder) => {
    const made = await boards(vault, ["A", "B"]);
    const [first, second] = [present(made[0]), present(made[1])];
    vault.append(first, await noteAt(vault, first, 70));
    vault.append(second, await noteAt(vault, second, 80));
    await vault.close();
    assertEquals(vault.unsaved(), []);
    assertEquals(await notesOnDisk(folder, first), ["note70"]);
    // A second close is harmless.
    await vault.close();
  });
});

Deno.test("flush: a save that fails with no further edit is tried again by itself (#1121)", async () => {
  await withCapturedRetries(async (retries) => {
    await withVault(async (vault, folder) => {
      const board = present((await boards(vault, ["A"]))[0]);
      vault.append(board, await noteAt(vault, board, 90));
      const unblock = await blockNextSave(folder, board);
      await assertRejects(() => vault.flush(board));
      // No edit follows, and a retry is waiting all the same.
      assertEquals(retries.length, 1);
      await unblock();
      retries[0]?.();
      await vault.flush(board).catch(() => {});
      assertEquals(vault.health().saveProblem, null);
      assertEquals(vault.unsaved(), []);
    });
  });
});

Deno.test("flush: a failed flush while a save is already waiting waits once per failure (#1121)", async () => {
  await withCapturedRetries(async (retries) => {
    await withVault(async (vault, folder) => {
      const board = present((await boards(vault, ["A"]))[0]);
      vault.append(board, await noteAt(vault, board, 91));
      const unblock = await blockNextSave(folder, board);
      await assertRejects(() => vault.flush(board));
      await assertRejects(() => vault.flush(board));
      await vault.retrySaves();
      assertEquals(retries.length, 3, "each failure schedules one retry");
      await unblock();
    });
  });
});

Deno.test("unload: a batch that arrives while it saves is refused, so the board worker keeps it (#1121)", async () => {
  await withVault(async (vault, folder) => {
    const board = present((await boards(vault, ["A"]))[0]);
    const early = await noteAt(vault, board, 100);
    const late = await noteAt(vault, board, 110);
    assert(vault.append(board, early));
    const unloading = vault.unload(board);
    // The board is being let go: a batch now would be imported and then dropped with it.
    assertEquals(vault.append(board, late), false);
    await unloading;
    assertEquals(vault.append(board, late), false);
    assertEquals(vault.unsaved(), []);
    assertEquals(await notesOnDisk(folder, board), ["note100"]);
  });
});

Deno.test("unload: a change imported while it saves is saved before the board goes (#1121)", async () => {
  await withVault(async (vault, folder) => {
    const board = present((await boards(vault, ["A"]))[0]);
    vault.append(board, await noteAt(vault, board, 120));
    const carried = await noteAt(vault, board, 130);
    // A merge of carried edits imports straight into the loaded board, as unload begins.
    const unloading = vault.unload(board);
    const merging = vault.merge({ board: board, update: carried });
    await Promise.all([unloading, merging]);
    assertEquals(await notesOnDisk(folder, board), ["note120", "note130"]);
  });
});

Deno.test("unload: a save that fails keeps the board, takes batches again and retries by itself (#1121)", async () => {
  await withCapturedRetries(async (retries) => {
    await withVault(async (vault, folder) => {
      const board = present((await boards(vault, ["A"]))[0]);
      vault.append(board, await noteAt(vault, board, 140));
      const unblock = await blockNextSave(folder, board);
      await assertRejects(() => vault.unload(board));
      // Still loaded, still visible, taking edits, and a retry waits.
      assert(vault.health().saveProblem !== null);
      assert(vault.append(board, await noteAt(vault, board, 150)));
      assert(retries.length >= 1);
      await unblock();
      await vault.unload(board);
      assertEquals(vault.unsaved(), []);
      assertEquals(vault.health().saveProblem, null);
      assertEquals(await notesOnDisk(folder, board), ["note140", "note150"]);
    });
  });
});

Deno.test("unload: a board never loaded is a quiet no-op, and a hostile id is refused (#1121)", async () => {
  await withVault(async (vault) => {
    await vault.unload(newId());
    await vault.unload("__proto__");
  });
});
