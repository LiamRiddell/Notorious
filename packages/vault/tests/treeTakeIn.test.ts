/**
 * @module
 * The vault tree taking in the other devices' files while the vault is open (#2290): a setting or
 * an entry another device wrote shows after one health check, from one read of the files. A file
 * a sync is still carrying (a storage failure, a half copied chunk) never fails the health check
 * and is tried again at the next look; a damaged or hostile file from another device leaves the
 * tree as it was; a vault moved while open is told so and keeps its settings.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { VaultTree } from "@notorious/model";
import { type OpenStorage, type StorageEntry, StorageFailedError } from "@notorious/storage";
import {
  DocumentStore,
  LocalFolderStorage,
  newId,
  SchemaLook,
  TREE_FOLDER,
  VaultService,
} from "../module.ts";
import { healthWithSettings, settingsOf, settingsSignature } from "../src/settingsSignature.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

const OTHER = "01JB8Q00000000000000000BBB";

/**
 * A vault in a temporary folder, closed and removed after `run`.
 */
async function withVault(
  run: (vault: VaultService, folder: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-take-in-" }));
  const folder = join(root, "vault");
  const vault = await VaultService.start(folder, newId(), true, null);
  try {
    await run(vault, folder, root);
  } finally {
    await vault.close();
    await removeWithRetry(root);
  }
}

/**
 * Lets another device change the tree and save its chunk; answers the chunk's path.
 */
async function otherChange(folder: string, change: (tree: VaultTree) => void): Promise<string> {
  const store = await DocumentStore.open(await LocalFolderStorage.open(folder), TREE_FOLDER, OTHER);
  change(new VaultTree(store.document));
  return join(folder, await store.save() ?? "");
}

Deno.test("tree take in: a setting and an entry another device wrote show after one health check", async () => {
  await withVault(async (vault, folder) => {
    const before = (await healthWithSettings(vault)).settingsSignature;
    await otherChange(folder, (tree) => {
      tree.setRailLayout(["pen"]);
      tree.setRetention("7d");
      tree.createProject("Trip");
    });
    const health = await healthWithSettings(vault);
    assertEquals(vault.retention(), "7d");
    assertEquals(vault.railLayout(), { state: "layout", pinned: ["pen"] });
    assert(vault.entries().some((entry) => entry.name === "Trip"));
    assert(health.settingsSignature !== before);
    // Nothing new arrived: the signature stays and nothing is read again.
    assertEquals((await healthWithSettings(vault)).settingsSignature, health.settingsSignature);
  });
});

/**
 * A storage that fails every read with the disk's own failure while `failing` is true, and counts
 * the reads it was asked.
 */
class FlakyStorage implements OpenStorage {
  failing = false;
  reads = 0;
  readonly #inner: OpenStorage;
  constructor(inner: OpenStorage) {
    this.#inner = inner;
  }
  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }
  read(path: string): Promise<Uint8Array> {
    this.reads += 1;
    if (this.failing) throw new StorageFailedError("full", `${path}: the file is being carried`);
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

Deno.test("tree take in: fault injection: a read that fails while taking in fails nothing and is tried again", async () => {
  await withVault(async (_vault, folder) => {
    const flaky = new FlakyStorage(await LocalFolderStorage.open(folder));
    const held = await DocumentStore.open(flaky, TREE_FOLDER, newId());
    const look = new SchemaLook(flaky, held.replica, true);
    await otherChange(folder, (tree) => tree.setRetention("7d"));
    flaky.failing = true;
    // The look neither throws nor takes anything in, and does not mark the files seen.
    assertEquals(await look.look(held), "ok");
    assertEquals(new VaultTree(held.document).retention(), "30d");
    flaky.failing = false;
    assertEquals(await look.look(held), "ok");
    assertEquals(new VaultTree(held.document).retention(), "7d");
    // Taken in once: a look with the same files reads nothing more.
    const reads = flaky.reads;
    await look.look(held);
    assertEquals(flaky.reads, reads);
  });
});

Deno.test("tree take in: a chunk cut short or filled with junk leaves the tree as it was, and a good one after it is taken in", async () => {
  await withVault(async (vault, folder) => {
    // A good chunk is written to learn the other device's folder, then a cut copy and junk are
    // put beside it under names of their own, and the good one is taken away again.
    const good = await otherChange(folder, (tree) => tree.setRetention("7d"));
    const whole = await Deno.readFile(good);
    const place = join(good, "..");
    await Deno.remove(good);
    await Deno.writeFile(
      join(place, "9999999998-cut"),
      whole.slice(0, Math.floor(whole.length / 2)),
    );
    await Deno.writeFile(join(place, "9999999999-junk"), new Uint8Array(2_000_000).fill(7));
    assertEquals((await vault.check()).saveProblem, null);
    assertEquals(vault.retention(), "30d");
    assertEquals((await vault.check()).saveProblem, null);
    // The whole chunk arrives under its own name and is taken in.
    await Deno.writeFile(good, whole);
    await vault.check();
    assertEquals(vault.retention(), "7d");
  });
});

Deno.test("tree take in: prototype names in what another device wrote are settings like any other", async () => {
  await withVault(async (vault, folder) => {
    await otherChange(folder, (tree) => {
      tree.createProject("__proto__");
      tree.createProject("constructor");
    });
    await vault.check();
    const names = vault.entries().map((entry) => entry.name);
    assert(names.includes("__proto__") && names.includes("constructor"));
    assertEquals(Object.getPrototypeOf(settingsOf(vault)), Object.prototype);
    assertEquals(vault.retention(), "30d");
    assertEquals(Reflect.get(Object.prototype, "retention"), undefined);
  });
});

Deno.test("tree take in: a vault moved while open says so and keeps its settings", async () => {
  await withVault(async (vault, folder, root) => {
    await otherChange(folder, (tree) => tree.setRetention("7d"));
    await vault.check();
    const moved = join(root, "moved");
    await renameWithRetry(folder, moved);
    const health = await healthWithSettings(vault);
    assertEquals(health.reach, "moved");
    assertEquals(vault.retention(), "7d");
    await renameWithRetry(moved, folder);
  });
});

Deno.test("tree take in: this device's own edit does not move the signature", async () => {
  await withVault(async (vault) => {
    const before = (await healthWithSettings(vault)).settingsSignature;
    await vault.setRetention("90d");
    await vault.createProject("Mine", null);
    assertEquals((await healthWithSettings(vault)).settingsSignature, before);
  });
});

/**
 * Takes in a tree of `count` projects from another device and checks the signature is one counter
 * read, far under any share of the 50 ms change budget, however many entries the tree holds.
 */
async function signatureCostAt(count: number): Promise<void> {
  await withVault(async (vault, folder) => {
    await otherChange(folder, (tree) => {
      for (let at = 0; at < count; at++) tree.createProject(`P${at}`);
    });
    const started = performance.now();
    await vault.check();
    const taking = performance.now() - started;
    assertEquals(vault.entries().length >= count, true);
    const timed = performance.now();
    for (let call = 0; call < 1_000; call++) settingsSignature(vault);
    const perCall = (performance.now() - timed) / 1_000;
    assert(perCall < 0.05, `the signature took ${perCall} ms, the take in ${taking} ms`);
  });
}

Deno.test("tree take in: the signature costs nothing at 5,000 entries", async () => {
  await signatureCostAt(5_000);
});

// Opt in with NOTORIOUS_LARGE_TESTS=1: at 100,000 entries the take in alone took about 5.5 s, the
// signature 0.0001 ms (#2290).
Deno.test({
  name: "tree take in: the signature costs nothing at 100,000 entries",
  ignore: Deno.env.get("NOTORIOUS_LARGE_TESTS") === undefined,
  fn: async () => {
    await signatureCostAt(100_000);
  },
});
