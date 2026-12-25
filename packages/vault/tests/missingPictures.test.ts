/**
 * Which pictures have no file in the vault now (vaultFiles.ts missingPictures, assetMessages.ts
 * `vault.assets.missing`, #4352): one listing answers for the files that are there and none of
 * them is read, a file the listing lacks is looked for before it is called missing (one being
 * sealed, one given a new name meanwhile), and a vault that can't be read fails instead of
 * answering that its pictures are gone. A name that is a path never reaches the storage.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MAX_DISCARD_CALLS } from "@notorious/protocol";
import {
  SealingKey,
  type StorageEntry,
  StorageFailedError,
  VaultFenceError,
} from "@notorious/storage";
import { LocalFolderStorage } from "@notorious/storage-local";
import { MemoryStorage } from "@notorious/storage/memory";
import { ownField } from "@notorious/validation";
import { removeWithRetry, renameWithRetry } from "#test-kit";
import { ConvertibleStorage } from "../src/convertibleStorage.ts";
import { missingPictures } from "../src/vaultFiles.ts";
import { handleAssetMessage, newId, sha256Hex, VaultAssets, VaultService } from "../module.ts";

const WHO = { addedBy: "person", project: null, added: 1_700_000_000_000 };

/**
 * A 1 by 1 PNG header, different for each `seed`.
 */
function png(seed: number): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  bytes.set(new TextEncoder().encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, 1);
  new DataView(bytes.buffer).setUint32(20, 1);
  bytes[39] = seed;
  return bytes;
}

/**
 * A storage that notes the blobs read, and runs a test's step after a listing or before a read.
 */
class WatchedStorage extends MemoryStorage {
  readonly blobsRead: string[] = [];
  afterList: () => Promise<void> = () => Promise.resolve();
  beforeRead: () => Promise<void> = () => Promise.resolve();
  /**
   * Blobs `list` doesn't answer though `read` does, as a storage may while a file is replaced.
   */
  readonly unlisted = new Set<string>();

  override async list(folder: string): Promise<readonly StorageEntry[]> {
    const entries = await super.list(folder);
    if (folder !== "blobs") return entries;
    await this.afterList();
    return entries.filter((entry) => !this.unlisted.has(entry.name));
  }

  override async read(path: string): Promise<Uint8Array> {
    if (path.startsWith("blobs/")) {
      this.blobsRead.push(path);
      await this.beforeRead();
    }
    return await super.read(path);
  }
}

/**
 * A vault over `storage` with one stored picture: the name a block holds, and its blob's.
 */
async function vaultWithPicture<Kept extends MemoryStorage>(storage: Kept) {
  const assets = await VaultAssets.open(storage, newId());
  const { id } = await assets.storeFile(png(1), { ...WHO, name: "holiday.png" });
  const blob = assets.blobOf(id);
  assert(blob !== null);
  return { vault: { storage, assets: () => Promise.resolve(assets) }, assets, id, blob };
}

/**
 * Gives a blob a new name as an encryption does: the copy, the registry, then the old file.
 */
async function rename(storage: MemoryStorage, assets: VaultAssets, from: string): Promise<void> {
  const to = "f".repeat(64);
  await storage.create(`blobs/${to}`, png(1));
  await assets.renameBlob(from, to);
  await storage.remove(`blobs/${from}`);
}

Deno.test("missing pictures: files that are there are never read, and one that was removed is named", async () => {
  const storage = new WatchedStorage();
  const { vault, assets, id, blob } = await vaultWithPicture(storage);
  const other = await assets.storeFile(png(2), { ...WHO, name: "map.png" });
  assertEquals(await missingPictures(vault, [`${id}.png`, `${other.id}.png`]), []);
  assertEquals(storage.blobsRead, []);
  await storage.remove(`blobs/${blob}`);
  assertEquals(await missingPictures(vault, [`${id}.png`, `${other.id}.png`]), [`${id}.png`]);
  assertEquals(await missingPictures(vault, []), []);
});

Deno.test("missing pictures: a trashed picture still has its file; an unknown one and a document have none", async () => {
  const { vault, assets, id } = await vaultWithPicture(new MemoryStorage());
  await assets.setTrashed([id], true);
  const document = await assets.add({
    ...WHO,
    kind: "document",
    type: "table",
    blob: null,
    bytes: 10,
    name: "Budget",
  });
  const unknown = `${newId()}.png`;
  assertEquals(assets.blobOf(document.id), null);
  assertEquals(assets.blobOf(newId()), null);
  assertEquals(
    await missingPictures(vault, [`${id}.png`, unknown, `${document.id}.png`]),
    [unknown, `${document.id}.png`],
  );
});

Deno.test("missing pictures: an older board's blob is looked for under its own name", async () => {
  const { vault } = await vaultWithPicture(new MemoryStorage());
  const older = `${await sha256Hex(png(3))}.png`;
  assertEquals(await missingPictures(vault, [older]), [older]);
  await vault.storage.create(`blobs/${older}`, png(3));
  assertEquals(await missingPictures(vault, [older]), []);
});

Deno.test("missing pictures: many missing files are all named, in the order asked", async () => {
  const { vault, id } = await vaultWithPicture(new MemoryStorage());
  const gone = Array.from({ length: 40 }, () => `${newId()}.png`);
  const older = Array.from({ length: 40 }, (_, at) => `${String(at).padStart(64, "0")}.png`);
  const asked = [...gone.slice(0, 20), `${id}.png`, ...older, ...gone.slice(20)];
  assertEquals(
    await missingPictures(vault, asked),
    [...gone.slice(0, 20), ...older, ...gone.slice(20)],
  );
});

Deno.test("missing pictures: a file the listing lacks but a read answers is there", async () => {
  const storage = new WatchedStorage();
  const { vault, id, blob } = await vaultWithPicture(storage);
  storage.unlisted.add(blob);
  assertEquals(await missingPictures(vault, [`${id}.png`]), []);
  assertEquals(storage.blobsRead, [`blobs/${blob}`]);
});

Deno.test("missing pictures: a file an encryption is replacing right now is there", async () => {
  const inner = new MemoryStorage();
  const { assets, id, blob } = await vaultWithPicture(inner);
  const converting = new ConvertibleStorage(inner);
  converting.begin(await SealingKey.from(crypto.getRandomValues(new Uint8Array(32)), "files"));
  converting.hold(`blobs/${blob}`, png(1));
  await inner.remove(`blobs/${blob}`);
  const vault = { storage: converting, assets: () => Promise.resolve(assets) };
  assertEquals(await missingPictures(vault, [`${id}.png`]), []);
  converting.release(`blobs/${blob}`);
  assertEquals(await missingPictures(vault, [`${id}.png`]), [`${id}.png`]);
});

Deno.test("missing pictures: a file given a new name after the listing, or before the read, is there", async () => {
  const listed = new WatchedStorage();
  const first = await vaultWithPicture(listed);
  listed.afterList = () => rename(listed, first.assets, first.blob);
  assertEquals(await missingPictures(first.vault, [`${first.id}.png`]), []);

  const read = new WatchedStorage();
  const second = await vaultWithPicture(read);
  read.unlisted.add(second.blob);
  read.beforeRead = () => rename(read, second.assets, second.blob);
  assertEquals(await missingPictures(second.vault, [`${second.id}.png`]), []);
});

Deno.test("missing pictures: fault injection: a read that fails is thrown, never taken for a missing file", async () => {
  const storage = new WatchedStorage();
  const { vault, id, blob } = await vaultWithPicture(storage);
  storage.unlisted.add(blob);
  storage.beforeRead = () =>
    Promise.reject(new StorageFailedError("failed", "the drive stopped answering"));
  await assertRejects(() => missingPictures(vault, [`${id}.png`]), StorageFailedError);
});

Deno.test("missing pictures: fault injection: a vault moved away fails, and names nothing as gone", async () => {
  const root = await Deno.makeTempDir();
  try {
    const folder = join(root, "Vault");
    await Deno.mkdir(folder);
    const storage = await LocalFolderStorage.open(folder);
    const assets = await VaultAssets.open(storage, newId());
    const { id } = await assets.storeFile(png(1), { ...WHO, name: "holiday.png" });
    const vault = { storage, assets: () => Promise.resolve(assets) };
    assertEquals(await missingPictures(vault, [`${id}.png`]), []);
    await renameWithRetry(folder, join(root, "Moved"));
    const error = await assertRejects(
      () => missingPictures(vault, [`${id}.png`]),
      VaultFenceError,
    );
    assertEquals(error.problem, "vault_moved");
  } finally {
    await removeWithRetry(root);
  }
});

/**
 * A whole vault in a fresh temporary folder, closed and removed after `run`.
 */
async function withVault(run: (vault: VaultService) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-missing-" }));
  const vault = await VaultService.start(join(root, "vault"), newId(), true);
  try {
    await run(vault);
  } finally {
    await vault.close();
    await removeWithRetry(root);
  }
}

/**
 * The worker's answer to `assets` asked about as a message.
 */
async function ask(vault: () => VaultService, assets: unknown): Promise<unknown> {
  const reply = Promise.withResolvers<unknown>();
  assert(handleAssetMessage(vault, { type: "vault.assets.missing", id: 7, assets }, reply.resolve));
  return await reply.promise;
}

Deno.test("missing pictures: the worker answers the names, and refuses a path or too many before the vault is asked", async () => {
  const id = newId();
  const gone = `${id}.png`;
  await withVault(async (vault) => {
    const held = await (await vault.assets()).storeFile(png(1), { ...WHO, name: "holiday.png" });
    assertEquals(
      await ask(() => vault, [`${held.id}.png`, gone]),
      { type: "vault.reply", id: 7, value: [gone] },
    );
  });
  // None of these is a list of picture names, so no vault may be reached for them.
  let asked = false;
  const never = (): VaultService => {
    asked = true;
    throw new RangeError("no vault should be reached");
  };
  const hostile = [
    ["../../secrets.png"],
    [`../${id}.png`],
    [`${id}.exe`],
    [7],
    null,
    Array.from({ length: MAX_DISCARD_CALLS + 1 }, () => gone),
  ];
  for (const assets of hostile) {
    const reply = await ask(never, assets);
    assertEquals(ownField(reply, "type"), "error", JSON.stringify(assets)?.slice(0, 60));
  }
  assert(!asked);
});
