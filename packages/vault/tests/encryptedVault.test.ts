/**
 * An encrypted vault (#1483, ADR-0339): every file but the manifest is sealed on disk, the manifest
 * names the encryption and holds a key check, a vault opens only with its own key, a damaged or
 * swapped file is skipped and named like any damaged file and never read as empty, and a plain
 * vault is format 3 with no encryption and no MAC.
 */
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS, removeWithRetry, renameWithRetry } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import { newKeyBytes, SEALED_OVERHEAD_BYTES, VaultFenceError } from "@notorious/storage";
import {
  boardFolder,
  createVault,
  DocumentStore,
  ENCRYPTION_SCHEME,
  MANIFEST_FILE,
  openVault,
  parseManifest,
  VAULT_FORMAT_VERSION,
  VaultError,
  VaultService,
} from "../module.ts";
import { newBoard } from "./projectKit.ts";

const REPLICA = "01JB8Q00000000000000000AAA";
const ID = "01JB8Q6Z3V4K5M6N7P8Q9R0S1T";
const GOOD = { format: 3, id: ID, createdAt: "2026-10-04T12:00:00.000Z" };
const MAC = "ab".repeat(32);
const DECODER = new TextDecoder("latin1");

/**
 * A fresh folder, removed after `run`.
 */
async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-encrypted-" }));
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
 * Adds a note to a board the way the board worker sends a change, and answers the change.
 */
async function noteOn(vault: VaultService, board: string, id: string): Promise<void> {
  const document = CrdtDocument.create();
  document.import(await vault.loadBoard(board));
  const before = document.version();
  const edited = Board.open(document);
  edited.addBlock({ id, kind: "note", x: 0, y: 0, w: 200, h: 100 });
  edited.commit(`add ${id}`);
  vault.append(board, document.exportSince(before));
  await vault.flush(board);
}

Deno.test("an encrypted vault: the manifest names the encryption and holds no key, and every other file is sealed", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const vault = await VaultService.start(folder, REPLICA, true, null, key);
    const board = present((await newBoard(vault, "The launch is on Tuesday")).board);
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A");
    await vault.close();

    const manifestText = await Deno.readTextFile(join(folder, MANIFEST_FILE));
    const manifest = parseManifest(manifestText);
    assertEquals(manifest.format, VAULT_FORMAT_VERSION);
    assertEquals(manifest.encryption?.scheme, ENCRYPTION_SCHEME);
    assertEquals(manifest.encryption?.keyCheck.length, 16);
    // The manifest says nothing of the key beyond its check.
    assert(!manifestText.includes(btoa(String.fromCharCode(...key))));
    // Every file but the manifest is ciphertext: no word of the board's name survives on disk.
    for (const path of await filesUnder(folder)) {
      const bytes = await Deno.readFile(join(folder, path));
      assert(!DECODER.decode(bytes).includes("launch"), `${path} shows a word`);
      if (path !== MANIFEST_FILE) assert(bytes.byteLength >= SEALED_OVERHEAD_BYTES, path);
      if (path !== MANIFEST_FILE) assertEquals(DECODER.decode(bytes.subarray(0, 4)), "NTSE", path);
    }
  });
});

Deno.test("an encrypted vault: it reopens with its key and holds the same tree and board", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const first = await VaultService.start(folder, REPLICA, true, null, key);
    const board = present((await newBoard(first, "Budget")).board);
    await noteOn(first, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A");
    const names = first.entries().map((entry) => entry.name);
    await first.close();

    const again = await VaultService.start(folder, REPLICA, false, null, key);
    assertEquals(again.entries().map((entry) => entry.name), names);
    const document = CrdtDocument.create();
    document.import(await again.loadBoard(board));
    assertEquals([...Board.open(document).blocks().keys()], ["01JB8Q6Z3V4K5M6N7P8Q9R0S1A"]);
    await again.close();
  });
});

Deno.test("an encrypted vault: opened without its key, or with another, it is refused by name before any file is read", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const made = await createVault(folder, new Date(), key);
    const before = await filesUnder(folder);
    const missing = await assertRejects(() => openVault(folder), VaultError);
    assertEquals(missing.problem, "key_missing");
    assertEquals(
      (await assertRejects(() => openVault(folder, null), VaultError)).problem,
      "key_missing",
    );
    const wrong = [
      newKeyBytes(),
      new Uint8Array(32).fill(9),
      new Uint8Array(31),
      new Uint8Array(0),
    ];
    for (const other of wrong) {
      const refused = await assertRejects(() => openVault(folder, other), VaultError);
      assertEquals(refused.problem, "other_key");
    }
    // Refusing changed nothing, and the right key still opens it.
    assertEquals(await filesUnder(folder), before);
    assertEquals((await openVault(folder, key)).manifest, made.manifest);
  });
});

Deno.test("an encrypted vault: a bad key leaves no folder behind", async () => {
  await withFolder(async (root) => {
    for (const bad of [new Uint8Array(5), new Uint8Array(32).fill(1)]) {
      const refused = await assertRejects(
        () => createVault(join(root, "Nothing"), new Date(), bad),
        VaultError,
      );
      assertEquals(refused.problem, "other_key");
    }
    assertEquals([...Deno.readDirSync(root)], []);
  });
});

Deno.test("an encrypted vault: a changed chunk is skipped and named, the good ones still open, and it is never replaced", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const vault = await VaultService.start(folder, REPLICA, true, null, key);
    const board = present((await newBoard(vault, "Budget")).board);
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A");
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1B");
    await vault.close();
    const chunks = (await filesUnder(folder)).filter((path) =>
      path.startsWith(`docs/${board}/changes/`)
    );
    assert(chunks.length >= 3, "the board has several chunks");
    const damaged = present(chunks.at(-1));
    const bytes = await Deno.readFile(join(folder, damaged));
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
    await Deno.writeFile(join(folder, damaged), bytes);

    const opened = await openVault(folder, key);
    const store = await DocumentStore.open(opened.storage, boardFolder(board), REPLICA);
    assertEquals(store.skipped.map((file) => [file.path, file.problem]), [[damaged, "tampered"]]);
    // The chunks before it still opened.
    assertEquals([...Board.open(store.document).blocks().keys()], ["01JB8Q6Z3V4K5M6N7P8Q9R0S1A"]);
    assertEquals(await Deno.readFile(join(folder, damaged)), bytes, "left as it was found");
  });
});

Deno.test("an encrypted vault: a sealed chunk copied under another name is skipped, not read as that chunk", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const vault = await VaultService.start(folder, REPLICA, true, null, key);
    const board = present((await newBoard(vault, "Budget")).board);
    await noteOn(vault, board, "01JB8Q6Z3V4K5M6N7P8Q9R0S1A");
    await vault.close();
    const chunks = (await filesUnder(folder)).filter((path) =>
      path.startsWith(`docs/${board}/changes/`)
    );
    const from = present(chunks[0]);
    const swapped = from.replace(/\d{6}\.chg$/, "000099.chg");
    await Deno.copyFile(join(folder, from), join(folder, swapped));
    const opened = await openVault(folder, key);
    const store = await DocumentStore.open(opened.storage, boardFolder(board), REPLICA);
    assertEquals(store.skipped.map((file) => file.path), [swapped]);
    assertEquals(store.skipped.map((file) => file.problem), ["tampered"]);
  });
});

Deno.test("an encrypted vault: pictures put in it are sealed and read back whole", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const vault = await VaultService.start(folder, REPLICA, true, null, key);
    // A tiny PNG: the signature and an empty header is enough for a blob, which is stored as given.
    const picture = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      ),
      (character) => character.charCodeAt(0),
    );
    const asset = await vault.putImage(picture);
    assertEquals(await vault.getImage(asset.asset), picture);
    await vault.close();
    const blob = (await filesUnder(folder)).find((path) => path.startsWith("blobs/"));
    const raw = await Deno.readFile(join(folder, present(blob)));
    assertEquals(raw.byteLength, picture.byteLength + SEALED_OVERHEAD_BYTES);
    assertNotEquals(raw.subarray(0, 8), picture.subarray(0, 8));
  });
});

Deno.test("an encrypted vault moved while open stops with vault_moved, and an orphaned part file is not a vault file", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const { storage } = await createVault(folder, new Date(), key);
    // A crash between writing a file and linking it into place leaves a part file, never a file.
    await Deno.writeFile(join(folder, "tree", "000001.chg.7f3a.part"), new Uint8Array(40));
    assertEquals(await storage.list("tree"), []);
    await renameWithRetry(folder, join(root, "Moved"));
    const refused = await assertRejects(
      () => storage.create("tree/a.bin", new Uint8Array(3)),
      VaultFenceError,
    );
    assertEquals(refused.problem, "vault_moved");
    assertEquals(await storage.reach(), "moved");
  });
});

Deno.test("a plain vault is written in format 3, with no encryption and no MAC, and opens with no key", async () => {
  const read = parseManifest(JSON.stringify(GOOD));
  assertEquals(read, { ...GOOD, encryption: null, ledger: null, mac: null });
  await withFolder(async (root) => {
    const folder = join(root, "Plain");
    const made = await createVault(folder, new Date("2026-11-05T09:00:00Z"));
    assertEquals([made.manifest.format, made.manifest.encryption], [3, null]);
    const onDisk = JSON.parse(await Deno.readTextFile(join(folder, MANIFEST_FILE)));
    assertEquals(Object.keys(onDisk), ["format", "id", "createdAt"]);
    // A plain vault ignores a key it is handed, and its files are plain.
    const opened = await openVault(folder, newKeyBytes());
    assertEquals(opened.manifest, made.manifest);
    assert((await filesUnder(folder)).includes(MANIFEST_FILE));
    // Opening it again rewrites nothing.
    const before = await Deno.readTextFile(join(folder, MANIFEST_FILE));
    await openVault(folder);
    assertEquals(await Deno.readTextFile(join(folder, MANIFEST_FILE)), before);
  });
});

Deno.test("the manifest: an encryption field is read through a schema, and a newer format is refused by name", () => {
  const encryption = { scheme: ENCRYPTION_SCHEME, keyCheck: "0123456789abcdef" } as const;
  const good = { ...GOOD, format: VAULT_FORMAT_VERSION, encryption, mac: MAC };
  assertEquals(parseManifest(JSON.stringify(good)), { ...good, ledger: null });
  // Format 1 and 2 are refused by name, encrypted or not (ADR-0404 section 1).
  for (const format of [1, 2]) {
    for (const manifest of [{ ...GOOD, format }, { ...good, format }]) {
      const older = assertThrows(() => parseManifest(JSON.stringify(manifest)), VaultError);
      assertEquals(older.problem, "older_format");
    }
  }
  // An encrypted manifest without its MAC, and a plain one with a MAC, are not as written.
  const { mac: _dropped, ...unsigned } = good;
  for (const manifest of [unsigned, { ...GOOD, mac: MAC }]) {
    const changed = assertThrows(() => parseManifest(JSON.stringify(manifest)), VaultError);
    assertEquals(changed.problem, "manifest_changed");
  }
  const newer = assertThrows(
    () => parseManifest(JSON.stringify({ ...good, format: VAULT_FORMAT_VERSION + 1 })),
    VaultError,
  );
  assertEquals(newer.problem, "newer_format");
  assert(newer.message.includes(`reads up to format ${VAULT_FORMAT_VERSION}`), newer.message);
  const broken: unknown[] = [
    { ...good, encryption: { ...encryption, scheme: "rot13" } },
    { ...good, encryption: { ...encryption, scheme: "AES-256-GCM-HKDF-SHA256" } },
    { ...good, encryption: { ...encryption, keyCheck: "0123456789ABCDEF" } },
    { ...good, encryption: { ...encryption, keyCheck: "0123" } },
    { ...good, encryption: { ...encryption, keyCheck: "0123456789abcdef0" } },
    { ...good, encryption: { ...encryption, keyCheck: "<script>alert(1)</script>" } },
    { ...good, encryption: { scheme: ENCRYPTION_SCHEME } },
    { ...good, encryption: "yes" },
    { ...good, encryption: null },
    { ...good, encryption: [] },
    { ...good, mac: MAC.toUpperCase() },
    { ...good, mac: MAC.slice(2) },
    { ...good, mac: `${MAC}00` },
    { ...good, mac: "../".repeat(22) },
  ];
  for (const manifest of broken) {
    assertEquals(
      assertThrows(() => parseManifest(JSON.stringify(manifest)), VaultError).problem,
      "bad_manifest",
      JSON.stringify(manifest).slice(0, 80),
    );
  }
  for (const word of PROTOTYPE_WORDS) {
    const hostile =
      `{"format":3,"id":"${ID}","createdAt":"${GOOD.createdAt}","encryption":{"${word}":1},"mac":"${MAC}"}`;
    assertThrows(() => parseManifest(hostile), VaultError);
  }
});
