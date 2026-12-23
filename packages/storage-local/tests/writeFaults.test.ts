/**
 * A vault folder's disk fails at each step of writing a file (#3934): no space for the temporary
 * file, a write cut off half way, no place to link or rename it, a folder that refuses writes, and
 * a vault folder that goes away and comes back. Each ends in a whole file or in an honest refusal
 * that leaves no file, no temporary file and nothing that was kept before, and the same write
 * works once the fault is gone.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { StorageFailedError, VaultFenceError } from "@notorious/storage";
import { LocalFolderStorage, TEMPORARY_SUFFIX } from "../module.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

const FULL = "There is not enough space on the disk. (os error 112)";
const BYTES = new Uint8Array(1_000).map((_, at) => at % 251);

/**
 * A vault folder in a temporary folder of its own, opened with `write` standing in for the disk's
 * writes, removed after `run`.
 */
async function withVault(
  write: ((file: Deno.FsFile, bytes: Uint8Array) => Promise<number>) | undefined,
  run: (storage: LocalFolderStorage, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-faults-" }));
  const folder = join(root, "vault");
  await Deno.mkdir(folder);
  try {
    await run(await LocalFolderStorage.open(folder, write === undefined ? {} : { write }), folder);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Every name under `folder`, with its folders' names before their entries.
 */
async function everything(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    names.push(entry.name);
    if (entry.isDirectory) {
      for (const inner of await everything(join(folder, entry.name))) {
        names.push(`${entry.name}/${inner}`);
      }
    }
  }
  return names.sort();
}

/**
 * Asserts the folder holds exactly the names in `kept`, folders included, and no temporary file.
 */
async function assertNothingLeft(folder: string, kept: readonly string[]): Promise<void> {
  const names = await everything(folder);
  assert(!names.some((name) => name.endsWith(TEMPORARY_SUFFIX)), `a temporary file: ${names}`);
  assertEquals(names, [...kept].sort());
}

Deno.test("write faults: no space for the temporary file refuses the write and leaves nothing", async () => {
  const fail = (): Promise<number> => Promise.reject(new Error(FULL));
  await withVault(fail, async (storage, folder) => {
    const refused = await assertRejects(() => storage.create("a.bin", BYTES), StorageFailedError);
    assertEquals(refused.problem, "full");
    await assertNothingLeft(folder, []);
    assertEquals(await storage.list(""), []);
  });
});

Deno.test("write faults: a write cut off at any byte leaves no file under the name and no temporary file", async () => {
  for (const kept of [0, 1, 499, 999]) {
    let full = true;
    const cutOff = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
      if (!full) return await file.write(bytes);
      await file.write(bytes.subarray(0, Math.min(kept, bytes.byteLength)));
      throw new Error(FULL);
    };
    await withVault(cutOff, async (storage, folder) => {
      await assertRejects(() => storage.create("docs/a.bin", BYTES), StorageFailedError);
      await assertNothingLeft(folder, ["docs"]);
      assertEquals(await storage.list("docs"), []);
      // Space is freed: the same name is free to be written, and arrives whole.
      full = false;
      await storage.create("docs/a.bin", BYTES);
      assertEquals(await storage.read("docs/a.bin"), BYTES);
      await assertNothingLeft(folder, ["docs", "docs/a.bin"]);
    });
  }
});

Deno.test("write faults: a disk that takes the first writes and then fills keeps every file before and none after", async () => {
  let room = 2;
  const filling = async (file: Deno.FsFile, bytes: Uint8Array): Promise<number> => {
    if (room > 0) return await file.write(bytes);
    throw new Error("No space left on device (os error 28)");
  };
  await withVault(filling, async (storage, folder) => {
    const outcomes: string[] = [];
    for (const name of ["one.bin", "two.bin", "three.bin", "four.bin"]) {
      try {
        await storage.create(name, BYTES);
        room -= 1;
        outcomes.push("kept");
      } catch (error) {
        outcomes.push(error instanceof StorageFailedError ? error.problem : "other");
      }
    }
    assertEquals(outcomes, ["kept", "kept", "full", "full"]);
    await assertNothingLeft(folder, ["one.bin", "two.bin"]);
    assertEquals(await storage.read("one.bin"), BYTES);
  });
});

Deno.test("write faults: short writes of one byte at a time still make the whole file", async () => {
  const oneByte = (file: Deno.FsFile, bytes: Uint8Array): Promise<number> =>
    file.write(bytes.subarray(0, 1));
  await withVault(oneByte, async (storage) => {
    await storage.create("a.bin", BYTES);
    assertEquals(await storage.read("a.bin"), BYTES);
  });
});

Deno.test("write faults: a disk with no hard links places the file by renaming it, whole", async () => {
  const link = Deno.link;
  try {
    await withVault(undefined, async (storage, folder) => {
      Deno.link = () => Promise.reject(new Error("Incorrect function. (os error 1)"));
      await storage.create("a.bin", BYTES);
      assertEquals(await storage.read("a.bin"), BYTES);
      await assertNothingLeft(folder, ["a.bin"]);
      // The fallback still never replaces a file that is there.
      await assertRejects(() => storage.create("a.bin", new Uint8Array([1])), Error);
      assertEquals(await storage.read("a.bin"), BYTES);
    });
  } finally {
    Deno.link = link;
  }
});

Deno.test("write faults: no space to link or to rename leaves no file and no temporary file", async () => {
  const link = Deno.link;
  const rename = Deno.rename;
  try {
    await withVault(undefined, async (storage, folder) => {
      Deno.link = () => Promise.reject(new Error(FULL));
      Deno.rename = () => Promise.reject(new Error(FULL));
      const refused = await assertRejects(() => storage.create("a.bin", BYTES), StorageFailedError);
      assertEquals(refused.problem, "full");
      await assertNothingLeft(folder, []);
    });
  } finally {
    Deno.link = link;
    Deno.rename = rename;
  }
});

Deno.test("write faults: the first folder of a path cannot be made for lack of space, and nothing is half made", async () => {
  const mkdir = Deno.mkdir;
  try {
    await withVault(undefined, async (storage, folder) => {
      Deno.mkdir = () => Promise.reject(new Error(FULL));
      const refused = await assertRejects(
        () => storage.create("docs/a/changes/000001.chg", BYTES),
        StorageFailedError,
      );
      assertEquals(refused.problem, "full");
      await assertNothingLeft(folder, []);
    });
  } finally {
    Deno.mkdir = mkdir;
  }
});

/**
 * Takes away the right to add files to `folder`, and answers a function that gives it back; or
 * null where the test runs with rights nothing can take.
 */
async function makeReadOnly(folder: string): Promise<(() => Promise<void>) | null> {
  const windows = Deno.build.os === "windows";
  const run = (args: string[]) =>
    new Deno.Command(windows ? "icacls" : "chmod", { args, stdout: "null", stderr: "null" })
      .output();
  await run(windows ? [folder, "/deny", "*S-1-1-0:(OI)(CI)(WD,AD)"] : ["555", folder]);
  const undo = async () => {
    await run(windows ? [folder, "/remove:d", "*S-1-1-0"] : ["755", folder]);
  };
  try {
    await Deno.writeFile(join(folder, "probe.tmp"), new Uint8Array([1]), { createNew: true });
  } catch (error) {
    if (error instanceof Deno.errors.PermissionDenied) return undo;
  }
  await undo();
  await Deno.remove(join(folder, "probe.tmp")).catch(() => {});
  return null;
}

Deno.test("write faults: a read only folder refuses the write by name, keeps what is there and works again when it can", async () => {
  await withVault(undefined, async (storage, folder) => {
    await storage.create("kept.bin", BYTES);
    const undo = await makeReadOnly(folder);
    if (undo === null) return;
    try {
      const refused = await assertRejects(() => storage.create("a.bin", BYTES), StorageFailedError);
      assertEquals(refused.problem, "denied");
      assertEquals(await storage.read("kept.bin"), BYTES, "what was kept can still be read");
    } finally {
      await undo();
    }
    await assertNothingLeft(folder, ["kept.bin"]);
    await storage.create("a.bin", BYTES);
    assertEquals(await storage.read("a.bin"), BYTES);
  });
});

Deno.test("write faults: a folder that goes away is refused by name at every operation, and comes back whole", async () => {
  await withVault(undefined, async (storage, folder) => {
    await storage.create("docs/a.bin", BYTES);
    const away = `${folder}-away`;
    await renameWithRetry(folder, away);
    try {
      assertEquals(await storage.reach(), "moved");
      for (
        const act of [
          () => storage.create("b.bin", BYTES),
          () => storage.read("docs/a.bin"),
          () => storage.list("docs"),
          () => storage.remove("docs/a.bin"),
        ]
      ) {
        const refused = await assertRejects(act, VaultFenceError);
        assertEquals(refused.problem, "vault_moved");
      }
    } finally {
      await renameWithRetry(away, folder);
    }
    // The same drive back at the same place is the same folder: nothing was written elsewhere.
    assertEquals(await storage.reach(), "ok");
    assertEquals(await storage.read("docs/a.bin"), BYTES);
    await storage.create("b.bin", BYTES);
    await assertNothingLeft(folder, ["b.bin", "docs", "docs/a.bin"]);
  });
});

Deno.test("write faults: a different folder put where the vault was is never written to", async () => {
  await withVault(undefined, async (storage, folder) => {
    await storage.create("a.bin", BYTES);
    const away = `${folder}-away`;
    await renameWithRetry(folder, away);
    await Deno.mkdir(folder);
    try {
      assertEquals(await storage.reach(), "moved");
      await assertRejects(() => storage.create("b.bin", BYTES), VaultFenceError);
      assertEquals(await everything(folder), [], "the stranger's folder was not written to");
    } finally {
      await Deno.remove(folder);
      await renameWithRetry(away, folder);
    }
    assertEquals(await storage.reach(), "ok");
  });
});

Deno.test("write faults: a file left half written by a quit is not listed, is not read as a file and does not block the name", async () => {
  await withVault(undefined, async (storage, folder) => {
    // The app was quit in the middle of the write: the temporary file is on the disk, whole name unused.
    await Deno.writeFile(join(folder, `a.bin.1234abcd${TEMPORARY_SUFFIX}`), BYTES.subarray(0, 300));
    assertEquals(await storage.list(""), []);
    await storage.create("a.bin", BYTES);
    assertEquals((await storage.list("")).map((entry) => entry.name), ["a.bin"]);
    assertEquals(await storage.read("a.bin"), BYTES);
  });
});
