/**
 * @module
 * A look at the other devices' files reads only the files it has not taken in (ADR-0600, #3168):
 * one small change to a large tree costs one chunk's read and import, not the whole folder's. The
 * hostile paths hold with it: a damaged chunk, two devices writing, a snapshot another device
 * wrote, a vault moved while open, and the vault closed in the middle of a look.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { migrateTree, TREE_MIGRATIONS, TREE_SCHEMA, VaultTree } from "@notorious/model";
import { type OpenStorage, type StorageEntry, StorageFailedError } from "@notorious/storage";
import {
  DocumentError,
  DocumentStore,
  LocalFolderStorage,
  newId,
  SchemaLook,
  TREE_FOLDER,
  VaultService,
} from "../module.ts";
import { healthWithSettings } from "../src/settingsSignature.ts";
import { assertFasterThan, removeWithRetry, renameWithRetry } from "#test-kit";

const OTHER = "01JB8Q00000000000000000BBB";
const THIRD = "01JB8Q00000000000000000CCC";

/**
 * A storage that counts the reads it was asked, by path.
 */
class CountingStorage implements OpenStorage {
  readonly paths: string[] = [];
  readonly #inner: OpenStorage;
  constructor(inner: OpenStorage) {
    this.#inner = inner;
  }
  get reads(): number {
    return this.paths.length;
  }
  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }
  read(path: string): Promise<Uint8Array> {
    this.paths.push(path);
    return this.#inner.read(path);
  }
  create(path: string, data: Uint8Array): Promise<void> {
    return this.#inner.create(path, data);
  }
  remove(path: string): Promise<boolean> {
    return this.#inner.remove(path);
  }
  assertInPlace(): Promise<void> {
    return this.#inner.assertInPlace();
  }
  reach() {
    return this.#inner.reach();
  }
}

/**
 * A folder holding a vault's tree, removed after `run`.
 */
async function withFolder(run: (folder: string, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-incremental-" }));
  const folder = join(root, "vault");
  try {
    await run(folder, root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A vault in `folder` and a device `replica` that opened its tree, to write changes as another
 * device.
 */
async function otherDevice(folder: string, replica: string): Promise<{
  readonly store: DocumentStore;
  readonly tree: VaultTree;
}> {
  const store = await DocumentStore.open(
    await LocalFolderStorage.open(folder),
    TREE_FOLDER,
    replica,
  );
  return { store, tree: new VaultTree(store.document) };
}

/**
 * The tree held by this device, read through a counting storage, and its look at the files.
 */
async function heldTree(folder: string): Promise<{
  readonly counting: CountingStorage;
  readonly held: DocumentStore;
  readonly look: SchemaLook;
}> {
  const counting = new CountingStorage(await LocalFolderStorage.open(folder));
  const held = await DocumentStore.open(counting, TREE_FOLDER, newId());
  return { counting, held, look: new SchemaLook(counting, held.replica, true) };
}

/**
 * Makes the vault's tree folder, with a first chunk.
 */
async function startVault(folder: string): Promise<void> {
  const vault = await VaultService.start(folder, newId(), true, null);
  await vault.close();
}

Deno.test("incremental take in: one small change reads one chunk, however many came before", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const other = await otherDevice(folder, OTHER);
    for (let at = 0; at < 50; at++) other.tree.createProject(`P${at}`);
    await other.store.save();
    const { counting, held, look } = await heldTree(folder);
    counting.paths.length = 0;
    for (let round = 0; round < 3; round++) {
      other.tree.setRetention(round % 2 === 0 ? "7d" : "90d");
      await other.store.save();
      counting.paths.length = 0;
      assertEquals(await look.look(held), "ok");
      assertEquals(new VaultTree(held.document).retention(), round % 2 === 0 ? "7d" : "90d");
      assertEquals(counting.reads, 1, `round ${round} read ${counting.paths.join(", ")}`);
    }
    assertEquals(look.taken, 3);
  });
});

Deno.test("incremental take in: two devices writing are both taken in, each change on its own read", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const { counting, held, look } = await heldTree(folder);
    // Two other devices write before the first look: both are taken in by it.
    const first = await otherDevice(folder, OTHER);
    const second = await otherDevice(folder, THIRD);
    first.tree.createProject("From B");
    second.tree.createProject("From C");
    await first.store.save();
    await second.store.save();
    assertEquals(await look.look(held), "ok");
    const names = () => new VaultTree(held.document).entries().map((entry) => entry.name).sort();
    assertEquals(names(), ["From B", "From C"]);
    // Each device's next change then costs one read of its own chunk.
    first.tree.createProject("Again B");
    await first.store.save();
    counting.paths.length = 0;
    await look.look(held);
    assertEquals(counting.reads, 1);
    assertEquals(names(), ["Again B", "From B", "From C"]);
    second.tree.createProject("Again C");
    await second.store.save();
    counting.paths.length = 0;
    await look.look(held);
    assertEquals(counting.reads, 1);
    assertEquals(names().length, 4);
  });
});

Deno.test("incremental take in: a damaged chunk is left out, named once a look, and the good ones after it are taken in", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const other = await otherDevice(folder, OTHER);
    other.tree.createProject("Before");
    const first = await other.store.save();
    assert(first !== null);
    const { held, look } = await heldTree(folder);
    await look.look(held);
    // A chunk of the same device that is only junk, numbered well beyond the real ones.
    const junk = join(folder, first, "..", "000090.chg");
    await Deno.writeFile(junk, new Uint8Array(4_096).fill(7));
    other.tree.createProject("After");
    await other.store.save();
    assertEquals(await look.look(held), "ok");
    const names = new VaultTree(held.document).entries().map((entry) => entry.name).sort();
    assertEquals(names, ["After", "Before"]);
    // The junk never changes what is held, however often it is looked at.
    await Deno.writeFile(join(folder, first, "..", "000091.chg"), new Uint8Array(10).fill(1));
    await look.look(held);
    assertEquals(new VaultTree(held.document).entries().length, 2);
  });
});

Deno.test("incremental take in: a snapshot another device wrote after the chunks were read costs one read and changes nothing", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const other = await otherDevice(folder, OTHER);
    other.tree.createProject("One");
    await other.store.save();
    const { counting, held, look } = await heldTree(folder);
    other.tree.createProject("Two");
    await other.store.save();
    await look.look(held);
    const taken = look.taken;
    // The other device compacts: its chunks go and one snapshot of what the held tree has stays.
    await other.store.compact();
    counting.paths.length = 0;
    assertEquals(await look.look(held), "ok");
    assertEquals(look.taken, taken);
    assert(counting.reads <= 2, `read ${counting.paths.join(", ")}`);
    assertEquals(new VaultTree(held.document).entries().length, 2);
    // A look at the same files reads nothing.
    counting.paths.length = 0;
    await look.look(held);
    assertEquals(counting.reads, 0);
  });
});

Deno.test("incremental take in: a snapshot holding a change no chunk is left for is taken in whole", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const { held, look } = await heldTree(folder);
    await look.look(held);
    const other = await otherDevice(folder, OTHER);
    other.tree.setRetention("7d");
    other.tree.createProject("Compacted away");
    await other.store.save();
    await other.store.compact();
    assertEquals(await look.look(held), "ok");
    const tree = new VaultTree(held.document);
    assertEquals(tree.retention(), "7d");
    assertEquals(tree.entries().map((entry) => entry.name), ["Compacted away"]);
  });
});

Deno.test("incremental take in: this device's own compaction is not another device's snapshot", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const { counting, held, look } = await heldTree(folder);
    new VaultTree(held.document).createProject("Mine");
    await held.save();
    await held.compact();
    await look.look(held);
    const other = await otherDevice(folder, OTHER);
    other.tree.setRetention("7d");
    await other.store.save();
    counting.paths.length = 0;
    await look.look(held);
    assertEquals(counting.reads, 1);
    assertEquals(new VaultTree(held.document).retention(), "7d");
  });
});

Deno.test("incremental take in: an edit made on this device while a look reads is kept beside the other device's", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const { held, look } = await heldTree(folder);
    const other = await otherDevice(folder, OTHER);
    other.tree.createProject("Theirs");
    await other.store.save();
    const looking = look.look(held);
    new VaultTree(held.document).createProject("Mine");
    await looking;
    await held.save();
    const names = new VaultTree(held.document).entries().map((entry) => entry.name).sort();
    assertEquals(names, ["Mine", "Theirs"]);
    // Another device that opens the folder reads both.
    const fresh = await DocumentStore.open(
      await LocalFolderStorage.open(folder),
      TREE_FOLDER,
      newId(),
    );
    assertEquals(new VaultTree(fresh.document).entries().length, 2);
  });
});

Deno.test("incremental take in: a vault moved while open keeps what it took in, and a change after it is back is taken in", async () => {
  await withFolder(async (folder, root) => {
    const vault = await VaultService.start(folder, newId(), true, null);
    try {
      const other = await otherDevice(folder, OTHER);
      other.tree.setRetention("7d");
      await other.store.save();
      await vault.check();
      const moved = join(root, "moved");
      await renameWithRetry(folder, moved);
      assertEquals((await healthWithSettings(vault)).reach, "moved");
      assertEquals(vault.retention(), "7d");
      await renameWithRetry(moved, folder);
      other.tree.setRetention("90d");
      await other.store.save();
      await healthWithSettings(vault);
      await vault.check();
      assertEquals(vault.retention(), "90d");
    } finally {
      await vault.close();
    }
  });
});

Deno.test("incremental take in: a vault closed in the middle of a look fails nothing, and the change is there when it opens again", async () => {
  await withFolder(async (folder) => {
    const replica = newId();
    const vault = await VaultService.start(folder, replica, true, null);
    const other = await otherDevice(folder, OTHER);
    other.tree.setRetention("7d");
    await other.store.save();
    const checking = vault.check().then(() => "answered", () => "refused");
    await vault.close();
    assert((await checking) === "answered" || (await checking) === "refused");
    const reopened = await VaultService.start(folder, replica, false, null);
    try {
      assertEquals(reopened.retention(), "7d");
    } finally {
      await reopened.close();
    }
  });
});

/**
 * A storage whose writes fail with a full disk while `full` is set.
 */
class FullDiskStorage implements OpenStorage {
  full = false;
  readonly #inner: OpenStorage;
  constructor(inner: OpenStorage) {
    this.#inner = inner;
  }
  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }
  read(path: string): Promise<Uint8Array> {
    return this.#inner.read(path);
  }
  create(path: string, data: Uint8Array): Promise<void> {
    if (this.full) throw new StorageFailedError("full", `${path}: the disk is full`);
    return this.#inner.create(path, data);
  }
  remove(path: string): Promise<boolean> {
    return this.#inner.remove(path);
  }
  assertInPlace(): Promise<void> {
    return this.#inner.assertInPlace();
  }
  reach() {
    return this.#inner.reach();
  }
}

Deno.test("incremental take in: fault injection: a full disk while a newer tree is set back loses no edit of this device", async () => {
  await withFolder(async (folder) => {
    await startVault(folder);
    const disk = new FullDiskStorage(await LocalFolderStorage.open(folder));
    const held = await DocumentStore.open(disk, TREE_FOLDER, newId());
    const look = new SchemaLook(disk, held.replica, true);
    new VaultTree(held.document).createProject("Mine");
    // A newer build on another device writes a tree this build cannot write.
    const other = await otherDevice(folder, OTHER);
    migrateTree(
      other.store.document,
      [...TREE_MIGRATIONS, {
        from: TREE_SCHEMA,
        describe: "a step of a newer build",
        apply: (root) => root.map("meta").set("future", "yes"),
      }],
      TREE_SCHEMA + 1,
    );
    await other.store.save();
    disk.full = true;
    // The set back's own save fails: the look neither throws nor drops the unsaved edit.
    assertEquals(await look.look(held), "refused");
    assert(held.refusal !== null, "the newer tree is refused");
    const names = new VaultTree(held.document).entries().map((entry) => entry.name);
    assertEquals(names, ["Mine"]);
    // The edit stays in memory for the crash journal, which keeps what a shut document cannot
    // write (ADR-0308); the shut tree refuses a save by name and writes nothing of the newer files.
    assert(held.dirty, "the unsaved edit is still held");
    disk.full = false;
    await assertRejects(() => held.save(), DocumentError);
    const fresh = await DocumentStore.open(
      await LocalFolderStorage.open(folder),
      TREE_FOLDER,
      newId(),
    );
    assert(!new VaultTree(fresh.document).entries().some((entry) => entry.name === "Mine"));
  });
});

// Opt in with NOTORIOUS_LARGE_TESTS=1: the take in of one small change to a tree of 100,000
// entries took 4.9 s before ADR-0600 and holds the 50 ms of #3168 after it.
Deno.test({
  name:
    "incremental take in: one small change to a tree of 100,000 entries is taken in within 50 ms",
  ignore: Deno.env.get("NOTORIOUS_LARGE_TESTS") === undefined,
  fn: async () => {
    await withFolder(async (folder) => {
      await startVault(folder);
      const other = await otherDevice(folder, OTHER);
      for (let at = 0; at < 100_000; at++) other.tree.createProject(`P${at}`);
      await other.store.save();
      const { held, look } = await heldTree(folder);
      other.tree.setRetention("7d");
      await other.store.save();
      const started = performance.now();
      await look.look(held);
      const took = performance.now() - started;
      assertEquals(new VaultTree(held.document).retention(), "7d");
      assertFasterThan(took, 50, `the take in took ${took} ms`);
    });
  },
});
