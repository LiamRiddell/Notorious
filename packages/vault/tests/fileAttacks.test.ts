/**
 * Validation of untrusted files, attacked (#1685): every way a file reaches the vault (a person's
 * drop and an agent's store through `storeFile`, a picture or a row's file through the core's
 * stores, a template's fragment and preview, a file another device synced) meets the strict
 * checks. A lying type, a polyglot, script-shaped SVG and HTML, JSON past its limits, names with
 * every refused character and look-alike dot, a zip, bytes changed between check and write, a full
 * disk and a vault moved mid-store each end in the right asset or an honest refusal, and nothing
 * half-written.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import { cleanFileName } from "@notorious/model";
import {
  FileRefused,
  getImageFile,
  ImageRefused,
  newId,
  PLAIN_BLOB_NAMER,
  putImageFile,
  putRowFile,
  RowFileRefused,
  VaultAssets,
} from "../module.ts";

const encoder = new TextEncoder();
const WHO = { addedBy: "agent:Planner", project: null, added: 1 };

/**
 * A 1 by 1 PNG header.
 */
function png(): Uint8Array {
  const bytes = new Uint8Array(40);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  bytes.set(encoder.encode("IHDR"), 12);
  new DataView(bytes.buffer).setUint32(16, 1);
  new DataView(bytes.buffer).setUint32(20, 1);
  return bytes;
}

/**
 * The hostile files every store refuses, by the name they come with.
 */
const HOSTILE: readonly (readonly [string, Uint8Array])[] = [
  ["report.pdf", encoder.encode("<html><body>%PDF-1.7</body></html>")],
  ["photo.png", new Uint8Array([...png(), ...encoder.encode("<script>alert(1)</script>")])],
  ["deep.json", encoder.encode("[".repeat(70) + "]".repeat(70))],
  ["evil.svg", encoder.encode('<svg><a href="javascript:alert(1)">x</a></svg>')],
  ["pic.svg", encoder.encode('<svg><foreignObject><iframe src="x"/></foreignObject></svg>')],
  ["clip.mp4", new Uint8Array([0, 0, 0, 99, ...encoder.encode("ftypisom<svg>")])],
];

/**
 * A fresh registry over memory.
 */
async function fresh(storage = new MemoryStorage()): Promise<VaultAssets> {
  return await VaultAssets.open(storage, newId());
}

Deno.test("attacked: a person's or an agent's store refuses every hostile file and writes nothing", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  for (const [name, bytes] of HOSTILE) {
    await assertRejects(
      () => assets.storeFile(bytes, { ...WHO, name }),
      FileRefused,
      undefined,
      name,
    );
  }
  assertEquals(await storage.list("blobs"), []);
  assertEquals(assets.registry.size, 0);
});

Deno.test("attacked: the picture and row-file stores refuse the same files", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  for (const [name, bytes] of HOSTILE) {
    await assertRejects(
      () => putRowFile(assets, bytes, name),
      RowFileRefused,
      undefined,
      name,
    );
  }
  await assertRejects(
    () => putImageFile(assets, HOSTILE[1]?.[1] ?? png()),
    ImageRefused,
  );
  assertEquals(await storage.list("blobs"), []);
});

Deno.test("attacked: a lying type is retyped from the bytes, and HTML is never drawn", async () => {
  const assets = await fresh();
  const picture = await assets.storeFile(png(), { ...WHO, name: "invoice.pdf" });
  assertEquals(picture.type, "image/png");
  const page = await assets.storeFile(encoder.encode("<!DOCTYPE html><p>hi"), {
    ...WHO,
    name: "notes.txt",
  });
  assertEquals(page.type, "text/html");
  assertEquals((await assets.readFile(page.id)).picture, false);
});

Deno.test("attacked: a zip is stored as one file and never unpacked", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  const zip = new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 0, 0, 0, 0, ...encoder.encode("inner.exe")]);
  const stored = await assets.storeFile(zip, { ...WHO, name: "bundle.zip" });
  assertEquals(stored.type, "application/zip");
  assertEquals((await storage.list("blobs")).length, 1);
  assertEquals((await assets.readFile(stored.id)).picture, false);
});

Deno.test("attacked: bytes changed between the check and the write never reach the vault", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  const bytes = png();
  const storing = assets.storeFile(bytes, { ...WHO, name: "a.png" });
  // The sender rewrites its buffer while the store is under way.
  bytes.set(encoder.encode("<script>alert(1)</script>"), 0);
  const stored = await storing;
  assertEquals((await assets.readFile(stored.id)).bytes, png());
  const legacy = png();
  const writing = putImageFile(assets, legacy);
  legacy.fill(0x3c);
  const source = { storage, assets: () => Promise.resolve(assets) };
  assertEquals(await getImageFile(source, (await writing).asset), png());
});

Deno.test("attacked: names with every refused character and look-alike dot come out plain", () => {
  const refused = '<>:"/\\|?*';
  for (const character of refused) {
    const clean = cleanFileName(`a${character}b.txt`);
    for (const each of refused) assert(!clean.includes(each), `${character} -> ${clean}`);
  }
  for (const code of [0, 9, 10, 13, 27, 127]) {
    assert(
      !cleanFileName(`a${String.fromCharCode(code)}b.txt`).includes(String.fromCharCode(code)),
    );
  }
  for (const dot of ["․", "。", "．", "﹒", "⸱", "·", "・"]) {
    const clean = cleanFileName(`report${dot}pdf`);
    assert(!clean.includes(dot), clean);
    assert(!clean.endsWith(".pdf"), clean);
  }
  for (const device of ["CON", "prn.txt", "Aux", "NUL.json", "COM1", "lpt9.log"]) {
    assert(cleanFileName(device).startsWith("_"), device);
  }
});

Deno.test("attacked: a full disk mid-store leaves no asset and no label", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  storage.fillUp();
  await assertRejects(() => assets.storeFile(png(), { ...WHO, name: "a.png" }));
  storage.makeRoom();
  assertEquals(assets.registry.size, 0);
  assertEquals(await storage.list("assets/labels"), []);
});

Deno.test("attacked: a vault moved mid-store refuses the store and names nothing", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  storage.takeAway("moved");
  await assertRejects(() => assets.storeFile(png(), { ...WHO, name: "a.png" }));
  assertEquals(assets.registry.size, 0);
});

Deno.test("attacked: a hostile file another device synced in is never drawn", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  // Another device's blob and registry entry, arriving by sync: a polyglot claiming to be a PNG.
  const polyglot = new Uint8Array([...png(), ...encoder.encode("<html><script>1</script>")]);
  const blob = await PLAIN_BLOB_NAMER.name(polyglot);
  await storage.create(`blobs/${blob}`, polyglot);
  const planted = await assets.add({
    ...WHO,
    kind: "file",
    type: "image/png",
    blob,
    bytes: polyglot.length,
    name: "x.png",
  });
  const read = await assets.readFile(planted.id);
  assertNotEquals(read.type, "image/png");
  assertEquals(read.picture, false);
});

Deno.test("attacked: a synced blob whose bytes do not match its name is refused on read", async () => {
  const storage = new MemoryStorage();
  const assets = await fresh(storage);
  const blob = "0".repeat(64);
  await storage.create(`blobs/${blob}`, png());
  const planted = await assets.add({
    ...WHO,
    kind: "file",
    type: "image/png",
    blob,
    bytes: 40,
    name: "x.png",
  });
  await assertRejects(() => assets.readFile(planted.id));
});
