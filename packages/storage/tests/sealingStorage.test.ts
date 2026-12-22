/**
 * The sealing storage (#1483, ADR-0339): it passes the conformance suite every adapter passes, and
 * what it keeps is ciphertext that reads back only under the vault's key, under its own name, and
 * whole.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { ArgumentError, NotoriousError } from "@notorious/validation/errors";
import { VALUE_EDGES } from "#test-kit";
import { MemoryStorage } from "../memory.ts";
import {
  createText,
  readText,
  SEALED_OVERHEAD_BYTES,
  SealedFileError,
  sealedLimit,
  SealingKey,
  SealingStorage,
  SealKeyError,
  StorageExistsError,
  StorageFailedError,
  StorageTooLargeError,
  UNSEALED_FILE,
  VaultFenceError,
} from "../module.ts";
import { storageConformance } from "./conformance.ts";

const FOLDER = "docs/01JB8Q00000000000000000DOC/changes/01JB8Q00000000000000000AAA";
const CHUNK = `${FOLDER}/000001.chg`;
const OTHER_CHUNK = `${FOLDER}/000002.chg`;
const ENCODER = new TextEncoder();

/**
 * 32 key bytes counting up from `start`.
 */
function keyBytes(start = 1): Uint8Array {
  return Uint8Array.from({ length: 32 }, (_, i) => (start + i) % 256);
}

/**
 * The vault's key for files, made from `keyBytes(start)`.
 */
function filesKey(start = 1): Promise<SealingKey> {
  return SealingKey.from(keyBytes(start), "files");
}

storageConformance("SealingStorage over MemoryStorage", async ({ maxFileBytes }) => {
  const inner = new MemoryStorage({ maxFileBytes: sealedLimit(maxFileBytes) });
  const storage = SealingStorage.over(inner, await filesKey(), { maxFileBytes });
  return {
    storage,
    fillUp: () => inner.fillUp(),
    takeAway: () => Promise.resolve(inner.takeAway()),
    close: () => Promise.resolve(),
  };
});

Deno.test("SealingStorage: the folder holds ciphertext under the same names, and the manifest in the clear", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  const words = ENCODER.encode("the launch is on Tuesday, tell nobody ".repeat(10));
  await createText(storage, UNSEALED_FILE, '{"format":2}\n');
  await storage.create(CHUNK, words);
  // The same names and the same folders, and sizes that differ by the seal alone.
  assertEquals(await storage.list(FOLDER), [{ name: "000001.chg", isFolder: false }]);
  const raw = await inner.read(CHUNK);
  assertEquals(raw.byteLength, words.byteLength + SEALED_OVERHEAD_BYTES);
  assert(!new TextDecoder("latin1").decode(raw).includes("launch"), "no word of it survives");
  assertEquals(await storage.read(CHUNK), words);
  // The manifest is the one file readable without a key.
  assertEquals(await readText(inner, UNSEALED_FILE), '{"format":2}\n');
  assertEquals(await readText(storage, UNSEALED_FILE), '{"format":2}\n');
});

Deno.test("SealingStorage: the same file sealed twice differs, so no two files share a nonce", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  const same = ENCODER.encode("identical");
  await storage.create(CHUNK, same);
  await storage.create(OTHER_CHUNK, same);
  assertNotEquals(await inner.read(CHUNK), await inner.read(OTHER_CHUNK));
});

Deno.test("SealingStorage: hostile: a file changed on disk is refused by name and left as it is", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  await storage.create(CHUNK, ENCODER.encode("a change"));
  const changed = (await inner.read(CHUNK)).slice();
  changed[changed.byteLength - 1] = (changed[changed.byteLength - 1] ?? 0) ^ 1;
  await inner.remove(CHUNK);
  await inner.create(CHUNK, changed);
  const refused = await assertRejects(() => storage.read(CHUNK), SealedFileError);
  assertEquals([refused.problem, refused.code, refused.path], [
    "tampered",
    "vault.sealed-refused",
    CHUNK,
  ]);
  // It is never read as empty, and nothing replaces it: a create over it is refused too.
  assertEquals(await inner.read(CHUNK), changed);
  await assertRejects(() => storage.create(CHUNK, ENCODER.encode("other")), StorageExistsError);
  assertEquals(await inner.read(CHUNK), changed);
});

Deno.test("SealingStorage: hostile: a sealed file swapped to another name is refused under that name", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  await storage.create(CHUNK, ENCODER.encode("chunk one"));
  await inner.create(OTHER_CHUNK, await inner.read(CHUNK));
  assertEquals(await storage.read(CHUNK), ENCODER.encode("chunk one"));
  const refused = await assertRejects(() => storage.read(OTHER_CHUNK), SealedFileError);
  assertEquals([refused.problem, refused.path], ["tampered", OTHER_CHUNK]);
});

Deno.test("SealingStorage: a file cut mid-write, a plain file, a longer file and a newer format are each refused by name", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  await storage.create(CHUNK, ENCODER.encode("x".repeat(200)));
  const whole = await inner.read(CHUNK);
  const plain = ENCODER.encode('{"format":1,"text":"left in the clear by hand"}');
  const cases: Array<[string, Uint8Array, string]> = [
    ["a/cut.bin", whole.subarray(0, whole.byteLength - 20), "truncated"],
    ["a/stub.bin", whole.subarray(0, 10), "truncated"],
    ["a/plain.bin", plain, "not_sealed"],
    ["a/empty.bin", new Uint8Array(0), "truncated"],
    ["a/longer.bin", Uint8Array.from([...whole, 0]), "tampered"],
    ["a/newer.bin", Uint8Array.from(whole, (byte, i) => (i === 4 ? 2 : byte)), "newer_format"],
  ];
  for (const [path, bytes, problem] of cases) {
    await inner.create(path, bytes);
    const refused = await assertRejects(() => storage.read(path), SealedFileError);
    assertEquals(refused.problem, problem, path);
    assert(refused.message.includes(path), "the refusal names the file");
  }
});

Deno.test("SealingStorage: the wrong key: files sealed with another key say so and are never opened as empty", async () => {
  const inner = new MemoryStorage();
  await SealingStorage.over(inner, await filesKey(1)).create(CHUNK, ENCODER.encode("theirs"));
  const ours = SealingStorage.over(inner, await filesKey(2));
  const refused = await assertRejects(() => ours.read(CHUNK), SealKeyError);
  assertEquals([refused.problem, refused.code], ["other_key", "vault.key-refused"]);
  assertEquals((await inner.read(CHUNK)).byteLength, "theirs".length + SEALED_OVERHEAD_BYTES);
});

Deno.test("SealingStorage: a key for sync or caches never stands in for the vault's files", async () => {
  for (const purpose of ["sync", "caches"] as const) {
    const key = await SealingKey.from(keyBytes(), purpose);
    const refused = await Promise.resolve().then(() =>
      SealingStorage.over(new MemoryStorage(), key)
    )
      .then(() => null, (thrown: unknown) => thrown);
    assert(refused instanceof ArgumentError, purpose);
  }
});

Deno.test("SealingStorage: refuse turns a refusal into the error the vault treats a damaged file as", async () => {
  class Damaged extends ArgumentError {}
  const inner = new MemoryStorage();
  const seen: string[] = [];
  const storage = SealingStorage.over(inner, await filesKey(), {
    refuse: (refusal) => {
      seen.push(refusal.code);
      return new Damaged({ message: refusal.message });
    },
  });
  await inner.create(CHUNK, new Uint8Array(80).fill(3));
  await assertRejects(() => storage.read(CHUNK), Damaged);
  await SealingStorage.over(inner, await filesKey(5)).create(OTHER_CHUNK, new Uint8Array(1));
  await assertRejects(() => storage.read(OTHER_CHUNK), Damaged);
  assertEquals(seen, ["vault.sealed-refused", "vault.key-refused"]);
});

Deno.test("SealingStorage: a full disk fails the create whole, keeps what is there, and a later create works", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  await storage.create(CHUNK, ENCODER.encode("kept"));
  inner.fillUp();
  const full = await assertRejects(
    () => storage.create(OTHER_CHUNK, ENCODER.encode("lost")),
    StorageFailedError,
  );
  assertEquals(full.problem, "full");
  assertEquals(await storage.list(FOLDER), [{ name: "000001.chg", isFolder: false }]);
  assertEquals(await storage.read(CHUNK), ENCODER.encode("kept"));
  inner.makeRoom();
  await storage.create(OTHER_CHUNK, ENCODER.encode("now there"));
  assertEquals(await storage.read(OTHER_CHUNK), ENCODER.encode("now there"));
});

Deno.test("SealingStorage: a vault moved while open stops every operation with vault_moved, and reach says so", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  await storage.create(CHUNK, ENCODER.encode("kept"));
  inner.takeAway();
  assertEquals(await storage.reach(), "moved");
  const acts = [
    () => storage.read(CHUNK),
    () => storage.create(OTHER_CHUNK, new Uint8Array(1)),
    () => storage.assertInPlace(),
  ];
  for (const act of acts) {
    const fenced = await assertRejects(act, VaultFenceError);
    assertEquals(fenced.problem, "vault_moved");
  }
});

Deno.test("SealingStorage: a file past the limit is refused before it is sealed, and a file at it is kept", async () => {
  const inner = new MemoryStorage({ maxFileBytes: sealedLimit(100) });
  const storage = SealingStorage.over(inner, await filesKey(), { maxFileBytes: 100 });
  await storage.create("at.bin", new Uint8Array(100).fill(1));
  assertEquals((await storage.read("at.bin")).byteLength, 100);
  const refused = await assertRejects(
    () => storage.create("over.bin", new Uint8Array(101)),
    StorageTooLargeError,
  );
  assertEquals(refused.path, "over.bin");
  assertEquals(await storage.list(""), [{ name: "at.bin", isFolder: false }]);
});

Deno.test("SealingStorage: hostile: content that is not bytes is refused and leaves nothing", async () => {
  const inner = new MemoryStorage();
  const storage = SealingStorage.over(inner, await filesKey());
  for (const value of [...VALUE_EDGES, "text", [1, 2], new ArrayBuffer(4)]) {
    await assertRejects(
      () => Reflect.apply(storage.create, storage, ["x.bin", value]),
      NotoriousError,
    );
  }
  assertEquals(await inner.list(""), []);
});
