/**
 * Every file is an asset (vaultAssets.ts storeFile and readFile, blobs.ts keyed names, #1665):
 * a file dropped twice is one asset over one blob, a blob is named by an HMAC in an encrypted
 * vault and never by its plain hash, a refused file writes nothing, a trashed asset's blob stays
 * while another names it, and a read types the bytes itself, never trusting the registry.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  FileRefused,
  keyedBlobNamer,
  newId,
  PLAIN_BLOB_NAMER,
  sha256Hex,
  VaultAssets,
} from "../module.ts";

const encoder = new TextEncoder();

/**
 * A 1 by 1 PNG header, enough for the checks.
 */
function png(seed = 0): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  bytes.set(encoder.encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, 1);
  new DataView(bytes.buffer).setUint32(20, 1);
  bytes[39] = seed;
  return bytes;
}

const WHO = { addedBy: "person", project: null, added: 1_700_000_000_000 };

/**
 * Every blob file the storage holds.
 */
async function blobs(storage: MemoryStorage): Promise<string[]> {
  return (await storage.list("blobs")).map((entry) => entry.name);
}

Deno.test("file assets: a file stored twice is one asset over one blob", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const first = await assets.storeFile(png(), { ...WHO, name: "holiday.png" });
  const second = await assets.storeFile(png(), { ...WHO, name: "copy of holiday.png" });
  assertEquals(second.id, first.id);
  assertEquals(first.type, "image/png");
  assertEquals((await blobs(storage)).length, 1);
  // The blob has no extension: the registry holds the type.
  assert(/^[0-9a-f]{64}$/.test((await blobs(storage))[0] ?? ""));
});

Deno.test("file assets: an encrypted vault names a blob by its keyed hash, never the plain one", async () => {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const namer = await keyedBlobNamer(key);
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId(), namer);
  await assets.storeFile(png(), { ...WHO, name: "a.png" });
  const [name] = await blobs(storage);
  assertNotEquals(name, await sha256Hex(png()));
  assertEquals(name, await namer.name(png()));
  // Another key names the same bytes differently, so a name confirms nothing without the key.
  const other = await keyedBlobNamer(crypto.getRandomValues(new Uint8Array(32)));
  assertNotEquals(await other.name(png()), name);
  assertEquals(
    (await assets.readFile(
      (await assets.find({
        sort: "oldest",
        group: null,
        trashed: false,
        addedBefore: null,
        after: null,
        limit: 1,
      })).assets[0]?.id ?? "",
    )).type,
    "image/png",
  );
});

Deno.test("file assets: a refused file writes nothing at all", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const hostile: [string, Uint8Array][] = [
    ["report.pdf", encoder.encode("<html>%PDF-1.7</html>")],
    ["deep.json", encoder.encode("[".repeat(100_000))],
    ["x.svg", encoder.encode("<svg><script>alert(1)</script></svg>")],
    ["empty.txt", new Uint8Array(0)],
  ];
  for (const [name, bytes] of hostile) {
    await assertRejects(() => assets.storeFile(bytes, { ...WHO, name }), FileRefused);
  }
  assertEquals(await blobs(storage), []);
  assertEquals(await storage.list("assets/labels"), []);
});

Deno.test("file assets: trashing one of two assets sharing a blob leaves the blob", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const first = await assets.storeFile(png(), { ...WHO, name: "a.png" });
  await assets.setTrashed([first.id], true);
  // Stored again while the first is in the trash: a second asset over the same blob.
  const second = await assets.storeFile(png(), { ...WHO, name: "b.png" });
  assertNotEquals(second.id, first.id);
  await assets.setTrashed([second.id], true);
  const [blob] = await blobs(storage);
  assert(blob !== undefined && assets.blobInUse(blob));
  assertEquals((await assets.readFile(first.id)).bytes, png());
});

Deno.test("file assets: a type forged to text/html on a picture reads as the picture it is", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  await assets.storeFile(png(), { ...WHO, name: "a.png" });
  const [blob] = await blobs(storage);
  assert(blob !== undefined);
  // Another device's registry entry names the picture's blob with a forged type.
  const forged = await assets.add({
    ...WHO,
    kind: "file",
    type: "text/html",
    blob,
    bytes: 40,
    name: "x",
  });
  assertEquals(forged.type, "text/html");
  const read = await assets.readFile(forged.id);
  assertEquals(read.type, "image/png");
  assert(read.picture);
});

Deno.test("file assets: HTML named notes.txt is kept as HTML and never drawn", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const stored = await assets.storeFile(encoder.encode("<!doctype html><p>hi"), {
    ...WHO,
    name: "notes.txt",
  });
  assertEquals(stored.type, "text/html");
  assertEquals((await assets.readFile(stored.id)).picture, false);
});

Deno.test("file assets: a blob whose bytes changed on disk is refused on read", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId(), PLAIN_BLOB_NAMER);
  const stored = await assets.storeFile(png(), { ...WHO, name: "a.png" });
  const [blob] = await blobs(storage);
  await storage.remove(`blobs/${blob}`);
  await storage.create(`blobs/${blob}`, png(9));
  await assertRejects(() => assets.readFile(stored.id));
});

Deno.test("file assets: a full disk mid-store loses nothing and names no asset", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  storage.fillUp();
  await assertRejects(() => assets.storeFile(png(), { ...WHO, name: "a.png" }));
  storage.makeRoom();
  assertEquals(assets.registry.size, 0);
  const stored = await assets.storeFile(png(), { ...WHO, name: "a.png" });
  assertEquals(assets.registry.size, 1);
  assertEquals((await assets.readFile(stored.id)).bytes, png());
});
