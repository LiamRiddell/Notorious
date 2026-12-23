import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  createText,
  readText,
  StorageExistsError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
  VaultPathError,
} from "@notorious/storage";
import { isWithin, LocalFolderStorage, TEMPORARY_SUFFIX } from "../module.ts";

async function withTemporaryFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-fence-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

async function setup(
  root: string,
): Promise<{ vault: string; outside: string; storage: LocalFolderStorage }> {
  const vault = join(root, "vault");
  const outside = join(root, "outside");
  await Deno.mkdir(vault);
  await Deno.mkdir(outside);
  await Deno.writeTextFile(join(outside, "secret.txt"), "secret");
  return { vault, outside, storage: await LocalFolderStorage.open(vault) };
}

Deno.test("isWithin treats the folder itself as inside and a sibling with a shared prefix as outside", () => {
  assert(isWithin("/v", "/v"));
  assert(isWithin("/v", "/v/a/b"));
  assert(!isWithin("/v", "/v2/a"));
  assert(!isWithin("/v", "/"));
  assert(!isWithin("/v/a", "/v"));
});

Deno.test("LocalFolderStorage refuses every path escape before touching the disk", async () => {
  await withTemporaryFolder(async (root) => {
    const { storage } = await setup(root);
    for (const escape of [...PATH_ESCAPES, "../outside/secret.txt", "/etc/passwd"]) {
      await assertRejects(() => storage.read(escape), VaultPathError, undefined, escape);
      await assertRejects(
        () => createText(storage, escape, "x"),
        VaultPathError,
        undefined,
        escape,
      );
    }
    assertEquals(await Deno.readTextFile(join(root, "outside", "secret.txt")), "secret");
  });
});

Deno.test("LocalFolderStorage will not read through a link that leads outside the vault", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, outside, storage } = await setup(root);
    await Deno.symlink(join(outside, "secret.txt"), join(vault, "leak.txt"));
    await Deno.symlink(outside, join(vault, "door"));
    const file = await assertRejects(() => storage.read("leak.txt"), VaultFenceError);
    assertEquals(file.problem, "outside_vault");
    assertEquals(
      (await assertRejects(() => storage.read("door/secret.txt"), VaultFenceError)).problem,
      "outside_vault",
    );
    assertEquals(
      (await assertRejects(() => storage.list("door"), VaultFenceError)).problem,
      "outside_vault",
    );
    assertEquals(await storage.list(""), [], "a link is never listed");
  });
});

Deno.test("LocalFolderStorage will not write or remove through a link, inside or outside the vault", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, outside, storage } = await setup(root);
    // The target does not exist yet, so Windows needs to be told what kind of link to make.
    await Deno.symlink(join(outside, "new.txt"), join(vault, "dangling.txt"), { type: "file" });
    await Deno.symlink(outside, join(vault, "door"));
    await Deno.writeTextFile(join(vault, "real.txt"), "inside");
    await Deno.symlink(join(vault, "real.txt"), join(vault, "alias.txt"));
    const problem = async (run: () => Promise<unknown>) =>
      (await assertRejects(run, VaultFenceError)).problem;
    assertEquals(await problem(() => createText(storage, "dangling.txt", "x")), "symlink");
    assertEquals(await problem(() => createText(storage, "door/new.txt", "x")), "outside_vault");
    assertEquals(await problem(() => createText(storage, "alias.txt", "x")), "symlink");
    assertEquals(await problem(() => createText(storage, "door/sub/new.txt", "x")), "symlink");
    assertEquals(await problem(() => storage.remove("alias.txt")), "symlink");
    assertEquals(await problem(() => storage.remove("door/secret.txt")), "outside_vault");
    assertEquals([...Deno.readDirSync(outside)].map((entry) => entry.name), ["secret.txt"]);
    assertEquals(await Deno.readTextFile(join(vault, "real.txt")), "inside");
  });
});

Deno.test("LocalFolderStorage stops every operation once the vault folder is moved while open", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, storage } = await setup(root);
    await createText(storage, "a.txt", "1");
    assertEquals(await storage.reach(), "ok");
    await renameWithRetry(vault, join(root, "moved"));
    for (
      const run of [
        () => storage.read("a.txt"),
        () => createText(storage, "b.txt", "2"),
        () => createText(storage, "new/folder/b.txt", "2"),
        () => storage.remove("a.txt"),
        () => storage.list(""),
        () => storage.assertInPlace(),
      ]
    ) {
      assertEquals((await assertRejects(run, VaultFenceError)).problem, "vault_moved");
    }
    assertEquals(await storage.reach(), "moved");
  });
});

Deno.test("LocalFolderStorage notices a different folder put where the vault was", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, storage } = await setup(root);
    await renameWithRetry(vault, join(root, "moved"));
    await Deno.mkdir(vault);
    assertEquals(
      (await assertRejects(() => createText(storage, "b.txt", "2"), VaultFenceError)).problem,
      "vault_moved",
    );
    assertEquals([...Deno.readDirSync(vault)], []);
    assertEquals(await storage.reach(), "moved");
  });
});

Deno.test("LocalFolderStorage.open refuses a missing folder and a file", async () => {
  await withTemporaryFolder(async (root) => {
    await Deno.writeTextFile(join(root, "file"), "");
    await assertRejects(() => LocalFolderStorage.open(join(root, "none")), StorageMissingError);
    assertEquals(
      (await assertRejects(() => LocalFolderStorage.open(join(root, "file")), VaultFenceError))
        .problem,
      "not_a_vault_folder",
    );
  });
});

Deno.test("LocalFolderStorage opened through a link fences to the real folder", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault } = await setup(root);
    await Deno.symlink(vault, join(root, "shortcut"));
    const storage = await LocalFolderStorage.open(join(root, "shortcut"));
    assertEquals(storage.root, vault);
  });
});

Deno.test("LocalFolderStorage.make creates a folder or takes an empty one, and refuses one with anything in it", async () => {
  await withTemporaryFolder(async (root) => {
    const made = await LocalFolderStorage.make(join(root, "new"), ["tree", "docs", "blobs"]);
    assertEquals((await made.list("")).map((entry) => entry.name), ["blobs", "docs", "tree"]);
    await Deno.mkdir(join(root, "empty"));
    await LocalFolderStorage.make(join(root, "empty"), []);
    await Deno.mkdir(join(root, "used"));
    // A file no vault would name still counts: a vault is never mixed into other files.
    await Deno.writeTextFile(join(root, "used", "My notes.txt"), "kept");
    await assertRejects(() => LocalFolderStorage.make(join(root, "used"), []), StorageExistsError);
    assertEquals(await Deno.readTextFile(join(root, "used", "My notes.txt")), "kept");
    await assertRejects(
      () => LocalFolderStorage.make(join(root, "no", "parent"), []),
      StorageMissingError,
    );
    await assertRejects(
      () => LocalFolderStorage.make(join(root, "hostile"), ["tree/../../escape"]),
      VaultPathError,
    );
    await assertRejects(() => Deno.stat(join(root, "hostile")), Deno.errors.NotFound);
  });
});

Deno.test("LocalFolderStorage lists only vault names, never a dotfile, odd Unicode or a file being written", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, storage } = await setup(root);
    for (
      const name of [".DS_Store", "café", "a​b", "ok.txt", `ok.txt.0011aabbccdd${TEMPORARY_SUFFIX}`]
    ) {
      await Deno.writeTextFile(join(vault, name), "");
    }
    assertEquals((await storage.list("")).map((entry) => entry.name), ["ok.txt"]);
  });
});

Deno.test("LocalFolderStorage writes a file whole beside its name and leaves no temporary file", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault, storage } = await setup(root);
    const big = new Uint8Array(3 * 1024 * 1024).fill(7);
    await storage.create("big.bin", big);
    assertEquals(await storage.read("big.bin"), big);
    await assertRejects(() => storage.create("big.bin", new Uint8Array(1)), StorageExistsError);
    assertEquals((await storage.read("big.bin")).byteLength, big.byteLength, "never replaced");
    const names = [...Deno.readDirSync(vault)].map((entry) => entry.name);
    assertEquals(names.filter((name) => name.endsWith(TEMPORARY_SUFFIX)), []);
  });
});

Deno.test("LocalFolderStorage refuses a file past its limit dropped into the vault, before reading it", async () => {
  await withTemporaryFolder(async (root) => {
    const vault = join(root, "vault");
    await Deno.mkdir(vault);
    await Deno.writeFile(join(vault, "dropped.bin"), new Uint8Array(2048));
    const storage = await LocalFolderStorage.open(vault, { maxFileBytes: 1024 });
    const refused = await assertRejects(() => storage.read("dropped.bin"), StorageTooLargeError);
    assertEquals(refused.context["bytes"], 2048);
    assertEquals(
      await readText(await LocalFolderStorage.open(vault), "dropped.bin"),
      "\0".repeat(2048),
    );
  });
});

Deno.test("LocalFolderStorage keeps a file another writer placed between its check and its write", async () => {
  await withTemporaryFolder(async (root) => {
    const { vault } = await setup(root);
    // The other writer's file lands while this one's bytes are still being written.
    const storage = await LocalFolderStorage.open(vault, {
      write: async (file, bytes) => {
        await Deno.writeTextFile(join(vault, "race.txt"), "theirs", { createNew: true }).catch(
          (error: unknown) => {
            if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
          },
        );
        return await file.write(bytes);
      },
    });
    await assertRejects(() => createText(storage, "race.txt", "mine"), StorageExistsError);
    assertEquals(await Deno.readTextFile(join(vault, "race.txt")), "theirs");
    const names = [...Deno.readDirSync(vault)].map((entry) => entry.name);
    assertEquals(names, ["race.txt"], "the temporary file is gone");
  });
});
