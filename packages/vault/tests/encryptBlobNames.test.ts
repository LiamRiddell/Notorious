/**
 * Turning a vault encrypted in place gives its blobs their keyed names (#2395, ADR-0340, ADR-0435):
 * a plain vault names a blob by the SHA-256 of its bytes, which tells anyone holding the folder
 * which files are identical, and an encrypted one by an HMAC under the vault's key. After the
 * conversion every blob the registry names is under its keyed name, every asset still reads, the
 * registry's own files are sealed like the rest, a blob an older board names by `<sha256>.<ext>` is
 * left under its name, and a crash at any change (a full disk, a quit) opens a vault whose every
 * asset reads and the next run carries on, never losing a file or leaving a blob unreadable.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { join } from "@std/path";
import {
  newKeyBytes,
  type OpenStorage,
  SealingKey,
  type StorageEntry,
  StorageFailedError,
} from "@notorious/storage";
import {
  Conversion,
  ConvertibleStorage,
  createVault,
  encryptionOf,
  keyedBlobNamer,
  manifestText,
  openVault,
  sha256Hex,
  signedManifest,
  SwitchingBlobNamer,
  VAULT_FORMAT_VERSION,
  VaultAssets,
  VaultService,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

const REPLICA = "01JB8Q00000000000000000AAA";
const ENCODER = new TextEncoder();
const NAMED = /^[0-9a-f]{64}$/;

/**
 * A fresh folder, removed after `run`.
 */
async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-blob-names-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A PNG's signature and header for a picture `width` by `height`, and `tail` after it.
 */
function png(width: number, height: number, tail = 7): Uint8Array {
  const side = (
    value: number,
  ) => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
  const ihdr = [0x49, 0x48, 0x44, 0x52];
  return new Uint8Array([...header, ...ihdr, ...side(width), ...side(height), 8, 6, 0, 0, 0, tail]);
}

/**
 * What a plain vault of these tests holds: a picture, a row file, the same picture stored again
 * (one asset), a blob an older board names by its own name, a plain-named blob no asset names and
 * one whose bytes do not match its name.
 */
interface Plain {
  readonly folder: string;
  readonly picture: string;
  readonly file: string;
  readonly legacy: string;
  readonly orphan: string;
  readonly damaged: string;
  readonly pdf: Uint8Array;
}

/**
 * Makes the plain vault, closed.
 */
async function plainVault(root: string): Promise<Plain> {
  const folder = join(root, "Plain");
  const vault = await VaultService.start(folder, REPLICA, true);
  const picture = (await vault.putImage(png(64, 48))).asset;
  assertEquals((await vault.putImage(png(64, 48))).asset, picture, "one asset");
  const pdf = ENCODER.encode("%PDF-1.4\nhello blobs\n%%EOF\n");
  const file = (await vault.putFile(pdf, "Plan.pdf")).asset;
  await vault.close();
  // A blob an older board names directly, an orphan and a damaged one, by hand.
  const legacyBytes = png(8, 8);
  const legacy = `${await sha256Hex(legacyBytes)}.png`;
  const orphanBytes = ENCODER.encode("nobody names this");
  const orphan = await sha256Hex(orphanBytes);
  const damaged = "ab".repeat(32);
  await Deno.writeFile(join(folder, "blobs", legacy), legacyBytes);
  await Deno.writeFile(join(folder, "blobs", orphan), orphanBytes);
  await Deno.writeFile(join(folder, "blobs", damaged), ENCODER.encode("not what the name says"));
  return { folder, picture, file, legacy, orphan, damaged, pdf };
}

/**
 * Every blob under `blobs/` as the vault reads it, by name.
 */
async function blobsOf(folder: string, key: Uint8Array): Promise<Map<string, Uint8Array>> {
  const opened = await openVault(folder, key);
  const found = new Map<string, Uint8Array>();
  for (const entry of await opened.storage.list("blobs")) {
    if (!entry.isFolder) found.set(entry.name, await opened.storage.read(`blobs/${entry.name}`));
  }
  return found;
}

/**
 * Seals a whole vault with `service`, step by step, until it answers finished.
 */
async function sealAll(service: VaultService, key: Uint8Array): Promise<void> {
  await service.beginEncryption(key);
  for (let guard = 0; guard < 10_000; guard++) {
    if ((await service.stepEncryption(100)).finished) return;
  }
  throw new RangeError("the conversion never finished");
}

/**
 * Checks that every asset still reads, as `vault` serves it, and that the picture and the file are
 * the bytes they were.
 */
async function assertReads(vault: VaultService, plain: Plain): Promise<void> {
  assertEquals(await vault.getImage(plain.picture), png(64, 48));
  assertEquals(await vault.getFile(plain.file), plain.pdf);
}

Deno.test("encrypt blob names: every blob an asset names ends under its keyed name, and every asset reads", async () => {
  await withFolder(async (root) => {
    const plain = await plainVault(root);
    const key = newKeyBytes();
    const before = await blobsOf(plain.folder, key);
    const vault = await VaultService.start(plain.folder, REPLICA, false);
    await sealAll(vault, key);
    // The same session reads and stores under the key, with no restart.
    await assertReads(vault, plain);
    const added = (await vault.putImage(png(32, 32))).asset;
    await vault.close();
    const keyed = await keyedBlobNamer(key);
    const after = await blobsOf(plain.folder, key);
    for (const [name, bytes] of after) {
      if (name === plain.legacy || name === plain.damaged) continue;
      assert(NAMED.test(name), name);
      assertEquals(name, await keyed.name(bytes), `${name} is not under its keyed name`);
    }
    // The plain names of what the registry named, and of the orphan, are gone; the keyed ones hold
    // the same bytes.
    for (const [name, bytes] of before) {
      if (name === plain.legacy || name === plain.damaged) {
        assertEquals(after.get(name), bytes, `${name} was touched`);
      } else {
        assertEquals(after.has(name), false, `${name} kept its plain name`);
        assertEquals(after.get(await keyed.name(bytes)), bytes);
      }
    }
    assertEquals(
      after.size,
      before.size + 1,
      "the picture stored after the conversion is one more",
    );
    assert(after.has(await keyed.name(png(32, 32))), added);
    // Reopened as an encrypted vault, the assets read and a store of the same bytes is one blob.
    const again = await VaultService.start(plain.folder, REPLICA, false, null, key);
    await assertReads(again, plain);
    assertEquals((await again.putImage(png(64, 48))).asset, plain.picture);
    assertEquals((await blobsOf(plain.folder, key)).size, after.size);
    await again.close();
  });
});

Deno.test("encrypt blob names: the registry's own files and its labels are sealed with the rest", async () => {
  await withFolder(async (root) => {
    const plain = await plainVault(root);
    const key = newKeyBytes();
    const vault = await VaultService.start(plain.folder, REPLICA, false);
    await sealAll(vault, key);
    await vault.close();
    // No file under assets/ shows its names or its fields in the clear.
    const found: string[] = [];
    const walk = async (folder: string): Promise<void> => {
      for await (const entry of Deno.readDir(join(plain.folder, folder))) {
        const path = `${folder}/${entry.name}`;
        if (entry.isDirectory) await walk(path);
        else found.push(path);
      }
    };
    await walk("assets");
    assert(found.length > 2, found.join(", "));
    for (const path of found) {
      const text = new TextDecoder("latin1").decode(await Deno.readFile(join(plain.folder, path)));
      for (const word of ["Plan.pdf", "Picture.png", "assetIds", "image/png", "application/pdf"]) {
        assert(!text.includes(word), `${path} holds "${word}" in the clear`);
      }
    }
  });
});

/**
 * A storage that fails the nth change (a create or a remove) with the disk's own failure.
 */
class FailingStorage implements OpenStorage {
  changes = 0;
  readonly #inner: OpenStorage;
  readonly #failAt: number;

  constructor(inner: OpenStorage, failAt: number) {
    this.#inner = inner;
    this.#failAt = failAt;
  }

  #change(path: string): void {
    this.changes += 1;
    if (this.#failAt !== 0 && this.changes >= this.#failAt) {
      throw new StorageFailedError("full", `${path}: the disk is full`);
    }
  }

  list(folder: string): Promise<readonly StorageEntry[]> {
    return this.#inner.list(folder);
  }
  read(path: string): Promise<Uint8Array> {
    return this.#inner.read(path);
  }
  create(path: string, data: Uint8Array): Promise<void> {
    this.#change(path);
    return this.#inner.create(path, data);
  }
  remove(path: string): Promise<boolean> {
    this.#change(path);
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
 * The manifest an encrypted vault of this folder will have, staged for a conversion.
 */
async function stagedFor(folder: string, keyBytes: Uint8Array, key: SealingKey): Promise<string> {
  const old = (await openVault(folder, keyBytes)).manifest;
  const staged = {
    format: VAULT_FORMAT_VERSION,
    id: old.id,
    createdAt: old.createdAt,
    encryption: encryptionOf(key),
    ledger: old.ledger,
    mac: null,
  };
  return manifestText(await signedManifest(staged, keyBytes));
}

/**
 * Runs a whole conversion of the vault in `folder`, the registry pointed at each renamed blob, over
 * a storage that fails from change `failAt` on (0: never); answers whether it failed and how many
 * changes it made.
 */
async function convertOver(folder: string, keyBytes: Uint8Array, failAt: number) {
  const key = await SealingKey.from(keyBytes, "files");
  const opened = await openVault(folder, keyBytes);
  const failing = new FailingStorage(opened.convertible?.raw ?? opened.storage, failAt);
  const storage = new ConvertibleStorage(failing);
  const keyed = await keyedBlobNamer(keyBytes);
  const namer = new SwitchingBlobNamer();
  namer.converting(keyed);
  try {
    // The registry opens when the first blob is renamed, after the conversion began, as the
    // service's does: a storage that has not begun reads a sealed file as plain.
    let assets: VaultAssets | null = null;
    const staged = await stagedFor(folder, keyBytes, key);
    const names = {
      namer: keyed,
      renameBlob: async (from: string, to: string) => {
        assets ??= await VaultAssets.open(storage, REPLICA, namer);
        return await assets.renameBlob(from, to);
      },
    };
    const conversion = await Conversion.begin(storage, key, staged, names);
    for (let guard = 0; guard < 10_000; guard++) {
      if ((await conversion.step(100)).finished) break;
    }
    return { failed: false, changes: failing.changes, left: conversion.left };
  } catch (error) {
    if (!(error instanceof StorageFailedError)) throw error;
    return { failed: true, changes: failing.changes, left: [] };
  }
}

Deno.test("encrypt blob names: fault injection: the disk failing at every change leaves a vault whose assets read, and the next run finishes", async () => {
  await withFolder(async (root) => {
    const plain = await plainVault(root);
    const key = newKeyBytes();
    const probe = join(root, "Probe");
    await copyFolder(plain.folder, probe);
    const clean = await convertOver(probe, key, 0);
    assertEquals(clean.failed, false);
    assertEquals([...clean.left].sort(), [plain.damaged].sort());
    assert(clean.changes > 20, `only ${clean.changes} changes`);
    const keyed = await keyedBlobNamer(key);
    // Every change of the renaming (the last of the run) and every third before it: the seals of
    // the files are the conversion's own test (encryptExisting.test.ts), which fails at each one.
    for (let failAt = 1; failAt <= clean.changes; failAt++) {
      if (failAt % 3 !== 0 && failAt <= clean.changes - 30) continue;
      const copy = join(root, `Fault${failAt}`);
      await copyFolder(plain.folder, copy);
      const cut = await convertOver(copy, key, failAt);
      assert(cut.failed, `change ${failAt} did not fail`);
      // A cut at the very last change left an encrypted vault; any other is a conversion to carry on.
      if ((await openVault(copy, key)).manifest.encryption === null) {
        const resumed = await convertOver(copy, key, 0);
        assertEquals(resumed.failed, false, `change ${failAt} did not resume`);
      }
      const vault = await VaultService.start(copy, REPLICA, false, null, key);
      await assertReads(vault, plain);
      await vault.close();
      for (const [name, bytes] of await blobsOf(copy, key)) {
        if (name === plain.legacy || name === plain.damaged) continue;
        assertEquals(
          name,
          await keyed.name(bytes),
          `change ${failAt}: ${name} kept its plain name`,
        );
      }
    }
  });
});

Deno.test("encrypt blob names: hostile: a copy planted under a keyed name, a damaged blob and a name that is no blob's are never renamed over or removed", async () => {
  await withFolder(async (root) => {
    const plain = await plainVault(root);
    const key = newKeyBytes();
    const keyed = await keyedBlobNamer(key);
    // A file under the keyed name of the picture, holding other bytes: the conversion must not
    // trust it, leave the plain blob, and still open every asset.
    const pictureBytes = png(64, 48);
    const planted = ENCODER.encode("planted by someone with the folder");
    await Deno.writeFile(join(plain.folder, "blobs", await keyed.name(pictureBytes)), planted);
    await Deno.writeFile(join(plain.folder, "blobs", `${"0".repeat(63)}G`), ENCODER.encode("x"));
    await Deno.writeFile(join(plain.folder, "blobs", "NOT-A-BLOB"), ENCODER.encode("y"));
    const run = await convertOver(plain.folder, key, 0);
    assertEquals(run.failed, false);
    assert(
      run.left.includes(await sha256Hex(pictureBytes)),
      "the plain picture was renamed over a planted copy",
    );
    assert(run.left.includes(plain.damaged));
    const vault = await VaultService.start(plain.folder, REPLICA, false, null, key);
    await assertReads(vault, plain);
    await vault.close();
    const after = await blobsOf(plain.folder, key);
    assertEquals(after.get(await sha256Hex(pictureBytes)), pictureBytes);
    assertEquals(after.get(await keyed.name(pictureBytes)), planted);
    assertEquals(after.get("NOT-A-BLOB"), ENCODER.encode("y"));
    assertNotEquals(after.get(plain.damaged), undefined);
  });
});

Deno.test("encrypt blob names: converting again renames nothing and a vault with no registry is converted as before", async () => {
  await withFolder(async (root) => {
    const folder = join(root, "Bare");
    await createVault(folder, new Date(), null, null, null);
    await Deno.mkdir(join(folder, "blobs"), { recursive: true });
    const bytes = ENCODER.encode("a blob with no asset");
    const name = await sha256Hex(bytes);
    await Deno.writeFile(join(folder, "blobs", name), bytes);
    const key = newKeyBytes();
    const first = await convertOver(folder, key, 0);
    assertEquals(first.failed, false);
    const keyed = await keyedBlobNamer(key);
    const named = await blobsOf(folder, key);
    assertEquals([...named.keys()], [await keyed.name(bytes)]);
    // Run again over the finished vault: the conversion begins nothing, the blob stays.
    const vault = await VaultService.start(folder, REPLICA, false, null, key);
    assertEquals(vault.encryptionState(), "encrypted");
    await vault.close();
    assertEquals([...(await blobsOf(folder, key)).keys()], [await keyed.name(bytes)]);
  });
});

/**
 * Copies every file of `from` into `to`.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) await copyFolder(source, target);
    else await Deno.copyFile(source, target);
  }
}
