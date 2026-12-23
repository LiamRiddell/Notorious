/**
 * Turning a vault of plain files into an encrypted one while it stays open (#1484, ADR-0340): every
 * file ends sealed and the manifest names the encryption, a vault quit or crashed at any step opens
 * and carries on with every file intact, an edit made during the conversion is sealed and kept, and
 * the key, the folder and the files around it are guarded.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry, renameWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  newKeyBytes,
  type OpenStorage,
  SEALED_OVERHEAD_BYTES,
  SealingKey,
  type StorageEntry,
  StorageFailedError,
  VaultFenceError,
} from "@notorious/storage";
import {
  Conversion,
  ConvertibleStorage,
  createVault,
  encryptionOf,
  MANIFEST_FILE,
  manifestText,
  openVault,
  parseManifest,
  signedManifest,
  STAGED_MANIFEST,
  VAULT_FORMAT_VERSION,
  VaultEncryptionError,
  VaultError,
  type VaultManifest,
  VaultService,
} from "../module.ts";
import { newBoard } from "./projectKit.ts";

const REPLICA = "01JB8Q00000000000000000AAA";
const DECODER = new TextDecoder("latin1");

/**
 * A fresh folder, removed after `run`.
 */
async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-convert-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Every file under `folder`, as a path from it.
 */
async function filesUnder(folder: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(join(folder, prefix))) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory) found.push(...await filesUnder(folder, path));
    else found.push(path);
  }
  return found.sort();
}

/**
 * Adds a note to a board the way the board worker sends a change.
 */
async function noteOn(
  vault: VaultService,
  board: string,
  id: string,
  writer?: string,
): Promise<void> {
  const document = CrdtDocument.create(writer);
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit(`add ${id}`);
  vault.append(board, document.exportSince(before));
  await vault.flush(board);
}

/**
 * A plain vault with a board holding two notes, closed; answers its board and folder.
 */
async function plainVault(root: string): Promise<{ folder: string; board: string }> {
  const folder = join(root, "Plain");
  const vault = await VaultService.start(folder, REPLICA, true);
  const board = present((await newBoard(vault, "The launch is on Tuesday")).board);
  await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A");
  await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1B");
  await vault.close();
  return { folder, board };
}

/**
 * The blocks of a board, by id, read through a service.
 */
async function blocksOf(vault: VaultService, board: string): Promise<string[]> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  return [...Board.open(document).blocks().keys()].sort();
}

/**
 * Every file of a vault folder read as its vault reads it (the opened bytes), by path.
 */
async function contentsOf(folder: string, key: Uint8Array | null): Promise<Map<string, string>> {
  const opened = await openVault(folder, key);
  const found = new Map<string, string>();
  for (const path of await filesUnder(folder)) {
    if (path === MANIFEST_FILE || path.startsWith("sealing/")) continue;
    found.set(path, DECODER.decode(await opened.storage.read(path)));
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

Deno.test("encrypt existing: every file ends sealed, the manifest names the encryption and the board reads as before", async () => {
  await withFolder(async (root) => {
    const { folder, board } = await plainVault(root);
    const key = newKeyBytes();
    const vault = await VaultService.start(folder, REPLICA, false);
    const before = await blocksOf(vault, board);
    assertEquals(vault.encryptionState(), "plain");
    await sealAll(vault, key);
    assertEquals(vault.encryptionState(), "encrypted");
    assertEquals(vault.manifest.format, VAULT_FORMAT_VERSION);
    assertNotEquals(vault.manifest.encryption, null);
    // Still readable through the same open vault, with no restart.
    assertEquals(await blocksOf(vault, board), before);
    await vault.close();

    for (const path of await filesUnder(folder)) {
      const bytes = await Deno.readFile(join(folder, path));
      assert(!DECODER.decode(bytes).includes("launch"), `${path} shows a word`);
      if (path === MANIFEST_FILE) continue;
      assert(bytes.byteLength >= SEALED_OVERHEAD_BYTES, path);
      assertEquals(DECODER.decode(bytes.subarray(0, 4)), "NTSE", path);
    }
    // Nothing is left in the staging folder, and the staged manifest is gone.
    assertEquals((await filesUnder(folder)).filter((path) => path.startsWith("sealing/")), []);
    const again = await VaultService.start(folder, REPLICA, false, null, key);
    assertEquals(await blocksOf(again, board), before);
    await again.close();
    // The key is what opens it.
    await assertRejects(() => VaultService.start(folder, REPLICA, false), VaultError);
  });
});

Deno.test("encrypt existing: hostile: no plaintext of any file is left anywhere in the vault folder", async () => {
  await withFolder(async (root) => {
    // A vault with every kind of folder a vault holds: the tree, a board, a blob, the asset
    // registry with a named file and its label, the device ledger, and a folder no build knows yet.
    const folder = join(root, "Plain");
    const device = { replica: REPLICA, seed: new Uint8Array(32).fill(9), name: "Ada's Laptop" };
    const vault = await VaultService.start(folder, REPLICA, true, null, null, null, device);
    const board = present((await newBoard(vault, "The launch is on Tuesday")).board);
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A", REPLICA);
    const registry = await vault.assets();
    await registry.add({
      kind: "file",
      type: "image/png",
      blob: "a".repeat(64),
      bytes: 1_000,
      addedBy: "person:Ada on Laptop",
      added: 1_700_000_000_000,
      project: null,
      name: "secret-merger-plan.png",
    });
    await registry.flush();
    await vault.close();
    await Deno.mkdir(join(folder, "later", "deep"), { recursive: true });
    await Deno.writeTextFile(join(folder, "later", "deep", "notes.txt"), "a future folder's words");
    // Every file's plain bytes, before.
    const plain = new Map<string, Uint8Array>();
    for (const path of await filesUnder(folder)) {
      if (path !== MANIFEST_FILE) plain.set(path, await Deno.readFile(join(folder, path)));
    }
    const folders = new Set([...plain.keys()].map((path) => path.split("/")[0]));
    for (const expected of ["tree", "docs", "assets", "devices", "later"]) {
      assert(folders.has(expected), `the vault holds ${expected}/ before`);
    }
    const key = newKeyBytes();
    const sealing = await VaultService.start(folder, REPLICA, false, null, null, null, device);
    await sealAll(sealing, key);
    await sealing.close();
    const words = ["launch", "secret-merger-plan", "Ada's Laptop", "future folder", "holiday"];
    for (const path of await filesUnder(folder)) {
      const bytes = await Deno.readFile(join(folder, path));
      const text = DECODER.decode(bytes);
      for (const word of words) assert(!text.includes(word), `${path} shows "${word}"`);
      if (path === MANIFEST_FILE) continue;
      assertEquals(DECODER.decode(bytes.subarray(0, 4)), "NTSE", `${path} is sealed`);
      // No run of a file's plain bytes is left in it, whatever it held.
      const before = plain.get(path);
      if (before !== undefined && before.byteLength >= 16) {
        const head = DECODER.decode(before.subarray(0, 16));
        assert(!text.includes(head), `${path} keeps its plain bytes`);
      }
    }
    // Every file that was plain is still there, sealed, under its own name.
    const after = new Set(await filesUnder(folder));
    for (const path of plain.keys()) assert(after.has(path), `${path} is kept`);
  });
});

Deno.test("encrypt existing: the manifest is the same vault and format, with the key check and its MAC", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const old = parseManifest(await Deno.readTextFile(join(folder, MANIFEST_FILE)));
    assertEquals([old.format, old.mac], [3, null]);
    const key = newKeyBytes();
    const vault = await VaultService.start(folder, REPLICA, false);
    await sealAll(vault, key);
    await vault.close();
    const made = parseManifest(await Deno.readTextFile(join(folder, MANIFEST_FILE)));
    assertEquals(made.id, old.id);
    assertEquals(made.createdAt, old.createdAt);
    assertEquals(made.format, VAULT_FORMAT_VERSION);
    const sealing = await SealingKey.from(key, "files");
    assertEquals(made.encryption, encryptionOf(sealing));
    // The MAC is the one the key makes, so the vault opens with it and a changed field does not.
    assertEquals(made, await signedManifest({ ...made, mac: null }, key));
  });
});

Deno.test("encrypt existing: an edit made while the vault converts is sealed and kept", async () => {
  await withFolder(async (root) => {
    const { folder, board } = await plainVault(root);
    const key = newKeyBytes();
    const vault = await VaultService.start(folder, REPLICA, false);
    await blocksOf(vault, board);
    await vault.beginEncryption(key);
    assertEquals(vault.encryptionState(), "converting");
    // Some files sealed, then an edit, then the rest.
    await vault.stepEncryption(1);
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1C");
    assertEquals((await blocksOf(vault, board)).length, 3);
    for (let guard = 0; guard < 1_000; guard++) {
      if ((await vault.stepEncryption(100)).finished) break;
    }
    await vault.close();
    const again = await VaultService.start(folder, REPLICA, false, null, key);
    assertEquals((await blocksOf(again, board)).length, 3);
    await again.close();
    for (const path of await filesUnder(folder)) {
      if (path === MANIFEST_FILE) continue;
      const bytes = await Deno.readFile(join(folder, path));
      assertEquals(DECODER.decode(bytes.subarray(0, 4)), "NTSE", path);
    }
  });
});

Deno.test("encrypt existing: a vault quit half way opens as it is and carries on with the same key", async () => {
  await withFolder(async (root) => {
    const { folder, board } = await plainVault(root);
    const key = newKeyBytes();
    const first = await VaultService.start(folder, REPLICA, false);
    const before = await blocksOf(first, board);
    await first.beginEncryption(key);
    await first.stepEncryption(1);
    await first.close();
    // It is a mix of sealed and plain files, and the staged manifest says it is converting.
    assert((await filesUnder(folder)).includes(STAGED_MANIFEST));
    // Without the key it is refused by name, never opened as empty.
    const refused = await assertRejects(
      () => VaultService.start(folder, REPLICA, false),
      VaultError,
    );
    assertEquals(refused.problem, "key_missing");
    const wrong = await assertRejects(
      () => VaultService.start(folder, REPLICA, false, null, newKeyBytes()),
      VaultError,
    );
    assertEquals(wrong.problem, "other_key");

    const second = await VaultService.start(folder, REPLICA, false, null, key);
    assert(second.resumable);
    assertEquals(second.encryptionState(), "converting");
    assertEquals(await blocksOf(second, board), before);
    await sealAll(second, key);
    assertEquals(second.encryptionState(), "encrypted");
    await second.close();
    const third = await VaultService.start(folder, REPLICA, false, null, key);
    assertEquals(await blocksOf(third, board), before);
    await third.close();
  });
});

Deno.test("encrypt existing: it refuses an encrypted vault, a key that is no key and another key mid-way, by name", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const made = await VaultService.start(join(root, "Sealed"), REPLICA, true, null, key);
    const already = await assertRejects(() => made.beginEncryption(key), VaultEncryptionError);
    assertEquals(already.problem, "already_encrypted");
    await made.close();

    const { folder } = await plainVault(root);
    const vault = await VaultService.start(folder, REPLICA, false);
    for (const bad of [new Uint8Array(31), new Uint8Array(32).fill(7)]) {
      const refused = await assertRejects(() => vault.beginEncryption(bad), VaultEncryptionError);
      assertEquals(refused.problem, "other_key");
    }
    // Nothing was written by the refusals.
    assertEquals((await filesUnder(folder)).filter((path) => path.startsWith("sealing/")), []);
    const notBegun = await assertRejects(() => vault.stepEncryption(10), VaultEncryptionError);
    assertEquals(notBegun.problem, "not_begun");
    await vault.close();
  });
});

Deno.test("encrypt existing: hostile: a blob that starts like a sealed file is sealed whole, and one already sealed is left", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const key = newKeyBytes();
    const plain = new Uint8Array(200).fill(9);
    plain.set([0x4e, 0x54, 0x53, 0x45, 1, 0, 0, 0]);
    await Deno.writeFile(join(folder, "blobs", "lookalike.bin"), plain);
    const vault = await VaultService.start(folder, REPLICA, false);
    await sealAll(vault, key);
    await vault.close();
    const opened = await openVault(folder, key);
    assertEquals(await opened.storage.read("blobs/lookalike.bin"), plain);
    // Converting again does nothing to a vault that is encrypted.
    const again = await VaultService.start(folder, REPLICA, false, null, key);
    await assertRejects(() => again.beginEncryption(key), VaultEncryptionError);
    await again.close();
  });
});

/**
 * A storage that fails the nth change (a create or a remove) with the disk's own failure, and
 * counts the changes made.
 */
class FailingStorage implements OpenStorage {
  changes = 0;
  readonly #inner: OpenStorage;
  readonly #failAt: number;
  readonly #stay: boolean;

  constructor(inner: OpenStorage, failAt: number, stay = true) {
    this.#inner = inner;
    this.#failAt = failAt;
    this.#stay = stay;
  }

  #change(path: string): void {
    this.changes += 1;
    if (this.#failAt === 0) return;
    if (this.changes === this.#failAt || (this.#stay && this.changes > this.#failAt)) {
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
 * The manifest the vault in `folder` will have once encrypted with `key`.
 */
async function stagedFor(
  folder: string,
  keyBytes: Uint8Array,
  key: SealingKey,
): Promise<string> {
  // As the vault service reads it: a vault cut off mid-swap has no manifest but the staged one.
  const old = (await openVault(folder, keyBytes)).manifest;
  const staged: VaultManifest = {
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
 * Runs a whole conversion of the vault in `folder` over a storage that fails from change `failAt`
 * on (0: never); answers whether it failed.
 */
async function convertOver(
  folder: string,
  keyBytes: Uint8Array,
  failAt: number,
  stay = true,
): Promise<{ failed: boolean; changes: number }> {
  const key = await SealingKey.from(keyBytes, "files");
  const opened = await openVault(folder, keyBytes);
  const failing = new FailingStorage(opened.convertible?.raw ?? opened.storage, failAt, stay);
  const storage = new ConvertibleStorage(failing);
  try {
    const conversion = await Conversion.begin(storage, key, await stagedFor(folder, keyBytes, key));
    for (let guard = 0; guard < 10_000; guard++) {
      if ((await conversion.step(100)).finished) break;
    }
    return { failed: false, changes: failing.changes };
  } catch (error) {
    if (!(error instanceof StorageFailedError)) throw error;
    return { failed: true, changes: failing.changes };
  }
}

Deno.test("encrypt existing: fault injection: the disk failing at every change leaves a vault that opens and finishes with every file intact", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const key = newKeyBytes();
    const expected = await contentsOf(folder, null);
    // A clean run says how many changes a whole conversion makes.
    const probe = join(root, "Probe");
    await copyFolder(folder, probe);
    const clean = await convertOver(probe, key, 0);
    assertEquals(clean.failed, false);
    assert(clean.changes > 10, `only ${clean.changes} changes`);

    for (let failAt = 1; failAt <= clean.changes; failAt++) {
      const copy = join(root, `Fault${failAt}`);
      await copyFolder(folder, copy);
      const cut = await convertOver(copy, key, failAt);
      assert(cut.failed, `change ${failAt} did not fail`);
      // The crash: a new run opens the folder as it was left and carries on.
      // A cut at the very last change left an encrypted vault with a spent staged manifest, which
      // opens as encrypted; any other cut is a conversion to carry on.
      if ((await openVault(copy, key)).manifest.encryption === null) {
        const resumed = await convertOver(copy, key, 0);
        assertEquals(resumed.failed, false, `change ${failAt} did not resume`);
      }
      assertEquals(
        [...await contentsOf(copy, key)],
        [...expected],
        `a file differs after a failure at change ${failAt}`,
      );
      const manifest = parseManifest(await Deno.readTextFile(join(copy, MANIFEST_FILE)));
      assertNotEquals(manifest.encryption, null, `change ${failAt}`);
    }
  });
});

Deno.test("encrypt existing: a full disk that clears lets the same run carry on and finish", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const key = newKeyBytes();
    const expected = await contentsOf(folder, null);
    const keyed = await SealingKey.from(key, "files");
    const opened = await openVault(folder, key);
    // The fourth change (the first file's swap) fails once, then the disk has room.
    const failing = new FailingStorage(opened.convertible?.raw ?? opened.storage, 4, false);
    const storage = new ConvertibleStorage(failing);
    const conversion = await Conversion.begin(storage, keyed, await stagedFor(folder, key, keyed));
    let failures = 0;
    for (let guard = 0; guard < 10_000; guard++) {
      try {
        if ((await conversion.step(100)).finished) break;
      } catch (error) {
        if (!(error instanceof StorageFailedError)) throw error;
        failures += 1;
      }
    }
    assertEquals(failures, 1);
    assertEquals([...await contentsOf(folder, key)], [...expected]);
  });
});

Deno.test("encrypt existing: hostile: a forged or foreign file in the staging folder is never put in a file's place", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const key = newKeyBytes();
    const expected = await contentsOf(folder, null);
    await Deno.mkdir(join(folder, "sealing"), { recursive: true });
    // A path that leaves the vault, one that is no text, a copy sealed with another key for a
    // file that is missing, and a short file.
    const escape = new TextEncoder().encode("../outside.txt");
    const header = new Uint8Array(2 + escape.byteLength + 8);
    new DataView(header.buffer).setUint16(0, escape.byteLength);
    header.set(escape, 2);
    await Deno.writeFile(join(folder, "sealing", "aaaa"), header);
    await Deno.writeFile(join(folder, "sealing", "bbbb"), new Uint8Array([0xff]));
    const foreign = await (await SealingKey.from(newKeyBytes(), "files")).seal(
      "docs/ghost",
      new TextEncoder().encode("ghost"),
    );
    const ghost = new TextEncoder().encode("docs/ghost");
    const packed = new Uint8Array(2 + ghost.byteLength + foreign.byteLength);
    new DataView(packed.buffer).setUint16(0, ghost.byteLength);
    packed.set(ghost, 2);
    packed.set(foreign, 2 + ghost.byteLength);
    await Deno.writeFile(join(folder, "sealing", "cccc"), packed);

    const result = await convertOver(folder, key, 0);
    assertEquals(result.failed, false);
    assertEquals([...await contentsOf(folder, key)], [...expected]);
    // The forged file did not become a vault file, and nothing outside the vault was made.
    assert(!(await filesUnder(folder)).includes("docs/ghost"));
    await assertRejects(() => Deno.stat(join(root, "outside.txt")), Deno.errors.NotFound);
  });
});

Deno.test("encrypt existing: a vault moved while it converts is refused by name and nothing is touched", async () => {
  await withFolder(async (root) => {
    const { folder } = await plainVault(root);
    const key = newKeyBytes();
    const vault = await VaultService.start(folder, REPLICA, false);
    await vault.beginEncryption(key);
    await vault.stepEncryption(1);
    const moved = join(root, "Moved");
    await renameWithRetry(folder, moved);
    const refused = await assertRejects(() => vault.stepEncryption(10), VaultFenceError);
    assertEquals(refused.problem, "vault_moved");
    // Put back, it carries on where it was.
    await renameWithRetry(moved, folder);
    for (let guard = 0; guard < 1_000; guard++) {
      if ((await vault.stepEncryption(100)).finished) break;
    }
    assertEquals(vault.encryptionState(), "encrypted");
    await vault.close();
  });
});

Deno.test("encrypt existing: a vault made encrypted from the start, with an id the core chose, keeps that id", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const id = "01JB8Q6Z3V4K5M6N7P8Q9R0S1T";
    const made = await createVault(join(root, "Fresh"), new Date(), key, id);
    assertEquals(made.manifest.id, id);
    assertNotEquals(made.manifest.encryption, null);
    await assertRejects(() => createVault(join(root, "Bad"), new Date(), key, "not-an-id"));
    // Nothing was made by the refusal.
    await assertRejects(() => Deno.stat(join(root, "Bad")), Deno.errors.NotFound);
  });
});

/**
 * Copies a folder tree.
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
