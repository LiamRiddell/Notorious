import "#sticky-kind";
import { assert, assertEquals, assertFalse, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { LocalFolderStorage } from "@notorious/storage-local";
import { newKeyBytes, StorageFailedError } from "@notorious/storage";
import {
  type DeviceIdentity,
  isReadOnlyStorage,
  MANIFEST_FILE,
  manifestText,
  parseManifest,
  readManifestText,
  ReadOnlyStorage,
  signedManifest,
  VaultError,
  VaultMac,
  type VaultManifest,
  VaultService,
} from "../module.ts";
import { newBoard } from "./projectKit.ts";

/**
 * Vault format 3 from a fresh start (ADR-0404 §1, ADR-0408 §2, #1663): every vault is written in
 * format 3, an encrypted vault's manifest carries a MAC, a vault of format 1 or 2 is refused by name
 * before anything is written, a manifest that lost its `encryption` over sealed files is refused,
 * and a vault of a newer format opens read-only with nothing written. The security review's S14
 * (the unauthenticated manifest) is the attack each refusal answers.
 */

const DEVICE: DeviceIdentity = {
  replica: "01JB8Q00000000000000000DEV",
  seed: new Uint8Array(32).fill(9),
  name: "Laptop",
};

/**
 * Every file under `folder` with its bytes, so a test can say nothing changed.
 */
async function filesOf(folder: string, prefix = ""): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for await (const entry of Deno.readDir(join(folder, prefix))) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory) {
      for (const [inner, bytes] of await filesOf(folder, path)) found.set(inner, bytes);
    } else {
      found.set(path, (await Deno.readFile(join(folder, path))).join(","));
    }
  }
  return found;
}

/**
 * A vault made by DEVICE in a fresh folder, with one board holding one note, closed again; `run`
 * gets its folder and, for an encrypted one, its key. Everything is removed after.
 */
async function withVault(
  encrypted: boolean,
  run: (folder: string, key: Uint8Array | null, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-format-3-" }));
  const folder = join(root, "vault");
  const key = encrypted ? newKeyBytes() : null;
  try {
    // The vault is made, and a note added to a board the way the board worker sends it.
    const vault = await VaultService.start(folder, DEVICE.replica, true, null, key, null, DEVICE);
    const board = present((await newBoard(vault, "Plans")).board);
    const document = CrdtDocument.create(DEVICE.replica);
    document.import(await vault.loadBoard(board));
    const before = document.version();
    Board.open(document).addBlock({
      id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1A",
      kind: "note",
      x: 0,
      y: 0,
      w: 200,
      h: 100,
    });
    Board.open(document).commit("add a note");
    vault.append(board, document.exportSince(before));
    await vault.close();
    await run(folder, key, root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The vault's manifest as it is on disk.
 */
async function manifestIn(folder: string): Promise<VaultManifest> {
  return readManifestText(await Deno.readTextFile(join(folder, MANIFEST_FILE))).manifest;
}

/**
 * Writes `fields` over the vault's manifest, as someone with the folder but not the key could; a
 * field that is null is left out, as the vault writes it.
 */
async function forge(folder: string, fields: Record<string, unknown>): Promise<void> {
  const written = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== null));
  await Deno.writeTextFile(join(folder, MANIFEST_FILE), JSON.stringify(written, null, 2) + "\n");
}

/**
 * The problem a start of the vault in `folder` is refused with.
 */
async function refusedWith(folder: string, key: Uint8Array | null, journal: string | null) {
  const start = () => VaultService.start(folder, DEVICE.replica, false, journal, key, null, DEVICE);
  return (await assertRejects(start, VaultError)).problem;
}

Deno.test("format 3: a new vault, plain or encrypted, is format 3, and only an encrypted one holds a MAC", async () => {
  for (const encrypted of [false, true]) {
    await withVault(encrypted, async (folder, key) => {
      const manifest = await manifestIn(folder);
      assertEquals(manifest.format, 3);
      assertEquals(manifest.mac === null, !encrypted);
      if (key !== null) {
        // The MAC is the vault key's under the manifest purpose, over every other field.
        assertEquals(manifest, await signedManifest({ ...manifest, mac: null }, key));
      }
    });
  }
});

Deno.test("format 3: a vault of format 1 or 2 is refused by name, and every byte and the journal folder stay as they were", async () => {
  for (const format of [1, 2]) {
    await withVault(false, async (folder, _key, root) => {
      await forge(folder, { ...await manifestIn(folder), format, mac: undefined });
      const before = await filesOf(folder);
      const journal = join(root, "journal");
      assertEquals(await refusedWith(folder, null, journal), "older_format");
      assertEquals(await filesOf(folder), before);
      // No journal, seen mark or device record was written for it.
      assertFalse(await Deno.stat(journal).then(() => true, () => false));
    });
  }
});

Deno.test("format 3: an encrypted vault whose manifest lost its encryption is refused, whatever else it says", async () => {
  await withVault(true, async (folder, key) => {
    const { encryption: _encryption, mac: _mac, ...stripped } = await manifestIn(folder);
    const before = await filesOf(folder);
    // Stripped and left at format 3: the files under it are sealed, so it is no plain vault.
    await forge(folder, stripped);
    assertEquals(await refusedWith(folder, null, null), "manifest_changed");
    assertEquals(await refusedWith(folder, key, null), "manifest_changed");
    // Stripped and set to format 2: refused by name as an older format.
    await forge(folder, { ...stripped, format: 2 });
    assertEquals(await refusedWith(folder, null, null), "older_format");
    // Stripped of its encryption but not its MAC: refused as changed.
    await forge(folder, { ...stripped, mac: "ab".repeat(32) });
    assertEquals(await refusedWith(folder, null, null), "manifest_changed");
    const after = await filesOf(folder);
    after.delete(MANIFEST_FILE);
    before.delete(MANIFEST_FILE);
    assertEquals(after, before, "nothing but the forged manifest changed");
  });
});

Deno.test("format 3: an encrypted manifest changed in any field, or signed by another key, is refused once the key is in hand", async () => {
  await withVault(true, async (folder, key) => {
    const manifest = await manifestIn(folder);
    const owner = present(manifest.ledger);
    const other = await signedManifest({ ...manifest, mac: null }, newKeyBytes());
    const forgeries: Record<string, unknown>[] = [
      { ...manifest, createdAt: "2020-01-01T00:00:00.000Z" },
      { ...manifest, ledger: { ...owner, owner: "01JB8Q00000000000000000BAD" } },
      { ...manifest, mac: other.mac },
      { ...manifest, mac: "0".repeat(64) },
    ];
    for (const forged of forgeries) {
      await forge(folder, forged);
      assertEquals(await refusedWith(folder, key, null), "manifest_changed");
    }
    await Deno.writeTextFile(join(folder, MANIFEST_FILE), manifestText(manifest));
    const vault = await VaultService.start(folder, DEVICE.replica, false, null, key, null, DEVICE);
    assertEquals(vault.manifest, manifest);
    await vault.close();
  });
});

Deno.test("format 4: a plain vault of a newer format opens read-only, and nothing in it is written", async () => {
  await withVault(false, async (folder, _key, root) => {
    await forge(folder, { ...await manifestIn(folder), format: 4, mac: undefined, later: [1] });
    const before = await filesOf(folder);
    const journal = join(root, "journal");
    const vault = await VaultService.start(folder, DEVICE.replica, false, null, null, null, DEVICE);
    assert(vault.newer);
    assertEquals(vault.health().newerVault, true);
    assertEquals(vault.health().newerTree, true);
    const board = present(vault.entries().find((entry) => entry.kind === "board")?.documentId);
    // The board reads as it was, and an edit sent to it is taken in memory only.
    const document = CrdtDocument.create(DEVICE.replica);
    document.import(await vault.loadBoard(board));
    assertEquals(Board.open(document).blocks().size, 1);
    const before2 = document.version();
    Board.open(document).addBlock({
      id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1B",
      kind: "note",
      x: 9,
      y: 9,
      w: 200,
      h: 100,
    });
    Board.open(document).commit("a second note");
    assert(vault.append(board, document.exportSince(before2)));
    await vault.flush(board);
    assertEquals(vault.health().newerBoards, [board]);
    // A tree edit and a picture are refused before anything is written.
    await assertRejects(() => vault.assertTreeWritable());
    await assertRejects(() => vault.putImage(new Uint8Array([0x89, 0x50])));
    await vault.close().catch(() => {});
    assertEquals(await filesOf(folder), before);
    assertFalse(await Deno.stat(journal).then(() => true, () => false));
  });
});

Deno.test("format 4: an encrypted vault of a newer format opens read-only only when its MAC checks", async () => {
  await withVault(true, async (folder, key) => {
    const keyBytes = present(key);
    const manifest = await manifestIn(folder);
    const newer = await signedManifest({ ...manifest, format: 4, mac: null }, keyBytes);
    await Deno.writeTextFile(join(folder, MANIFEST_FILE), manifestText(newer));
    const before = await filesOf(folder);
    const vault = await VaultService.start(folder, DEVICE.replica, false, null, key, null, DEVICE);
    assert(vault.newer);
    await vault.close().catch(() => {});
    assertEquals(await filesOf(folder), before);
    // A newer manifest whose MAC does not check is never opened on its word.
    await forge(folder, {
      ...newer,
      ledger: { ...present(manifest.ledger), key: "A".repeat(43) + "=" },
    });
    assertEquals(await refusedWith(folder, key, null), "newer_format");
  });
});

Deno.test("format 4: a newer manifest whose fields do not read is refused as newer, not as damaged", () => {
  const refused = (text: string) => {
    try {
      readManifestText(text);
    } catch (error) {
      if (error instanceof VaultError) return error.problem;
      throw error;
    }
    return "read";
  };
  assertEquals(refused('{"format":4,"vault":{"id":1}}'), "newer_format");
  assertEquals(refused('{"format":4}'), "newer_format");
  assertEquals(refused('{"format":0}'), "bad_manifest");
  assertEquals(refused('{"format":"3"}'), "bad_manifest");
  assertEquals(refused('{"format":3}'), "bad_manifest");
  assertEquals(refused("[3]"), "bad_manifest");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(refused(`{"${word}":{"format":4},"format":2}`), "older_format");
  }
  // A newer manifest is never read as this build's by `parseManifest`.
  const id = "01JB8Q6Z3V4K5M6N7P8Q9R0S1T";
  const text = JSON.stringify({ format: 4, id, createdAt: "2026-10-04" });
  assertEquals(readManifestText(text).newer, true);
  assertEquals(refused(text), "read");
  try {
    parseManifest(text);
    assert(false, "a newer manifest was read as this build's");
  } catch (error) {
    assert(error instanceof VaultError && error.problem === "newer_format");
  }
});

Deno.test("read-only storage: reads go through, and every write is refused by name", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-read-only-" }));
  try {
    await Deno.writeTextFile(join(root, "kept.txt"), "kept");
    const storage = new ReadOnlyStorage(await LocalFolderStorage.open(root));
    assert(isReadOnlyStorage(storage));
    assertFalse(isReadOnlyStorage(await LocalFolderStorage.open(root)));
    assertEquals(new TextDecoder().decode(await storage.read("kept.txt")), "kept");
    assertEquals((await storage.list("")).map((entry) => entry.name), ["kept.txt"]);
    const created = await assertRejects(() => storage.create("new.txt"), StorageFailedError);
    assertEquals(created.problem, "denied");
    await assertRejects(() => storage.remove("kept.txt"), StorageFailedError);
    assertEquals(await storage.reach(), "ok");
    assertEquals([...Deno.readDirSync(root)].map((entry) => entry.name), ["kept.txt"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keyed hashes: each purpose has its own key, the same bytes hash alike, and bad keys are refused", async () => {
  const key = newKeyBytes();
  const bytes = new TextEncoder().encode("the same file");
  const manifest = await VaultMac.from(key, "manifest");
  const names = await VaultMac.from(key, "names");
  const once = await manifest.sign(bytes);
  assertEquals(await manifest.sign(bytes), once);
  assertNotEquals(await names.sign(bytes), once);
  assertNotEquals(await (await VaultMac.from(newKeyBytes(), "manifest")).sign(bytes), once);
  assert(await manifest.verify(bytes, once));
  assertFalse(await names.verify(bytes, once));
  assertFalse(await manifest.verify(bytes, once.subarray(1)));
  assertFalse(await manifest.verify(new Uint8Array(), once));
  for (const bad of [new Uint8Array(31), new Uint8Array(33), new Uint8Array(32).fill(4), "key"]) {
    await assertRejects(() => VaultMac.from(bad, "names"));
  }
  for (const word of [...PROTOTYPE_WORDS, "files", "Manifest", "manifest "]) {
    await assertRejects(() => Reflect.apply(VaultMac.from, VaultMac, [key, word]));
  }
});
