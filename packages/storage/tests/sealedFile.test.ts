/**
 * A sealed file (#1423, #1483): what leaves for a backend, or is kept in an encrypted vault, is
 * ciphertext bound to its name and key, and what comes back cut short, lengthened, changed, moved
 * or sealed with another key is refused by name and never opened.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  type KeyPurpose,
  newKeyBytes,
  SEALED_HEADER_BYTES,
  SEALED_OVERHEAD_BYTES,
  SealedFileError,
  SEALING_KEY_BYTES,
  SealingKey,
  SealKeyError,
} from "../module.ts";

/**
 * A key of the sync purpose, which the tests below use unless they name another.
 */
const SyncKey = {
  from: (bytes: unknown, purpose: KeyPurpose = "sync") => SealingKey.from(bytes, purpose),
};
const SyncKeyError = SealKeyError;
const SYNC_KEY_BYTES = SEALING_KEY_BYTES;

const PATH = "docs/01JB8Q00000000000000000DOC/changes/01JB8Q00000000000000000AAA/000001.chg";
const ENCODER = new TextEncoder();

/**
 * Key bytes counting up from `start`, so two keys made in a test differ and stay the same.
 */
function keyBytes(start = 1): Uint8Array {
  return Uint8Array.from({ length: SYNC_KEY_BYTES }, (_, i) => (start + i) % 256);
}

Deno.test("sealed file: a file seals and opens back to its bytes, with nothing of them in the clear", async () => {
  const key = await SyncKey.from(keyBytes());
  const words = ENCODER.encode("a note that says the launch is on Tuesday ".repeat(20));
  const sealed = await key.seal(PATH, words);
  assertEquals(sealed.byteLength, words.byteLength + SEALED_OVERHEAD_BYTES);
  assertEquals(await key.open(PATH, sealed), words);
  // No run of the words survives sealing.
  const text = new TextDecoder("latin1").decode(sealed);
  assert(!text.includes("launch"), "the ciphertext shows none of the words");
  // A fresh nonce for every file: sealing again gives other bytes that open the same.
  const again = await key.seal(PATH, words);
  assertNotEquals(again, sealed);
  assertEquals(await key.open(PATH, again), words);
});

Deno.test("sealed file: boundary: an empty file and a file of one byte seal and open", async () => {
  const key = await SyncKey.from(keyBytes());
  for (const bytes of [new Uint8Array(0), new Uint8Array([0])]) {
    const sealed = await key.seal(PATH, bytes);
    assertEquals(sealed.byteLength, SEALED_OVERHEAD_BYTES + bytes.byteLength);
    assertEquals(await key.open(PATH, sealed), bytes);
  }
});

Deno.test("sealed file: hostile: a copy moved to another name is refused by that name", async () => {
  const key = await SyncKey.from(keyBytes());
  const sealed = await key.seal(PATH, ENCODER.encode("chunk one"));
  const other = PATH.replace("000001", "000002");
  const refused = await assertRejects(() => key.open(other, sealed), SealedFileError);
  assertEquals(refused.problem, "tampered");
  assertEquals(refused.path, other);
  assert(refused.message.includes(other), "the refusal names the file");
});

Deno.test("sealed file: hostile: one bit changed anywhere is refused, by what it changed", async () => {
  const key = await SyncKey.from(keyBytes());
  const sealed = await key.seal(PATH, ENCODER.encode("a board's change chunk"));
  // Each byte of the file, one bit flipped: the magic, reserved bytes and format say the file is
  // not sealed or newer, the key check says another key, the length says cut short or longer, and
  // the nonce, the ciphertext and the tag fail the check.
  for (let i = 0; i < sealed.byteLength; i++) {
    const changed = sealed.slice();
    changed[i] = (changed[i] ?? 0) ^ 0x01;
    const error = await key.open(PATH, changed).then(
      () => null,
      (thrown: unknown) => thrown,
    );
    assert(
      error instanceof SealedFileError || error instanceof SyncKeyError,
      `byte ${i} changed was opened`,
    );
  }
});

Deno.test("sealed file: hostile: a file cut short at every length, or lengthened, is refused by name", async () => {
  const key = await SyncKey.from(keyBytes());
  const sealed = await key.seal(PATH, ENCODER.encode("x".repeat(100)));
  for (let length = 0; length < sealed.byteLength; length++) {
    const refused = await assertRejects(
      () => key.open(PATH, sealed.subarray(0, length)),
      SealedFileError,
    );
    assertEquals(refused.problem, "truncated", `cut at ${length}`);
    assert(refused.message.includes(PATH));
  }
  const longer = new Uint8Array(sealed.byteLength + 1);
  longer.set(sealed);
  assertEquals(
    (await assertRejects(() => key.open(PATH, longer), SealedFileError)).problem,
    "tampered",
  );
});

Deno.test("sealed file: hostile: a file this app never sealed, or sealed in a newer format, is refused", async () => {
  const key = await SyncKey.from(keyBytes());
  for (
    const plain of [
      ENCODER.encode('{"id":"01JB8Q00000000000000000VAU","format":1}'),
      ENCODER.encode("<script>alert(1)</script>".repeat(4)),
      new Uint8Array(SEALED_OVERHEAD_BYTES).fill(0xff),
    ]
  ) {
    assertEquals(
      (await assertRejects(() => key.open(PATH, plain), SealedFileError)).problem,
      "not_sealed",
    );
  }
  const newer = await key.seal(PATH, ENCODER.encode("later"));
  newer[4] = 2;
  assertEquals(
    (await assertRejects(() => key.open(PATH, newer), SealedFileError)).problem,
    "newer_format",
  );
});

Deno.test("sealed file: the wrong key: a file sealed with another key says so, never damage", async () => {
  const ours = await SyncKey.from(keyBytes(1));
  const theirs = await SyncKey.from(keyBytes(2));
  assertNotEquals(ours.checkHex, theirs.checkHex);
  const sealed = await theirs.seal(PATH, ENCODER.encode("their board"));
  const refused = await assertRejects(() => ours.open(PATH, sealed), SyncKeyError);
  assertEquals(refused.problem, "other_key");
  assertEquals(refused.code, "sync.key-refused");
  // The same bytes make the same key on every device.
  assertEquals((await SyncKey.from(keyBytes(1))).checkHex, ours.checkHex);
  assertEquals(ours.checkHex.length, 16);
});

Deno.test("sealed file: hostile: a key that is not 32 bytes, or bytes all one value, is refused", async () => {
  const wrong: unknown[] = [
    new Uint8Array(31),
    new Uint8Array(33),
    new Uint8Array(0),
    new Uint8Array(SYNC_KEY_BYTES).fill(7),
    Array.from(keyBytes()),
    "a".repeat(SYNC_KEY_BYTES),
    new Uint16Array(SYNC_KEY_BYTES),
    ...VALUE_EDGES,
    ...PROTOTYPE_WORDS,
  ];
  for (const bytes of wrong) {
    const refused = await assertRejects(() => SyncKey.from(bytes), SyncKeyError);
    assertEquals(refused.problem, "not_a_key");
    assert(!refused.message.includes("aaaa"), "the refusal never repeats the key");
  }
});

Deno.test("sealed file: a new key is 32 random bytes, never the same twice", async () => {
  const first = newKeyBytes();
  const second = newKeyBytes();
  assertEquals(first.byteLength, SYNC_KEY_BYTES);
  assertNotEquals(first, second);
  await SyncKey.from(first);
});

Deno.test("sealed file: hostile: a look-alike or script-shaped name is bound as given, and opens only under it", async () => {
  const key = await SyncKey.from(keyBytes());
  const plain = "docs/a/doc.json";
  const lookAlike = "docs/а/doc.json";
  const sealed = await key.seal(lookAlike, ENCODER.encode("{}"));
  assertEquals(await key.open(lookAlike, sealed), ENCODER.encode("{}"));
  await assertRejects(() => key.open(plain, sealed), SealedFileError);
  await assertRejects(() => key.open("<img src=x onerror=alert(1)>", sealed), SealedFileError);
  assertEquals(SEALED_HEADER_BYTES, 36);
});

Deno.test("sealed file: the sync purpose derives the bytes sync has always sealed with", async () => {
  // A key check worked out by the derivation #1423 shipped, so a backend's files keep opening.
  assertEquals((await SealingKey.from(keyBytes(1), "sync")).checkHex, "083b773d6bf958c4");
});

Deno.test("sealed file: one key, three purposes: a file sealed for one never opens under another", async () => {
  const purposes: KeyPurpose[] = ["files", "sync", "caches"];
  const keys = await Promise.all(purposes.map((purpose) => SealingKey.from(keyBytes(), purpose)));
  assertEquals(new Set(keys.map((key) => key.checkHex)).size, 3, "three checks");
  for (const [sealer, sealingKey] of keys.entries()) {
    const sealed = await sealingKey.seal(PATH, ENCODER.encode("one file"));
    for (const [opener, openingKey] of keys.entries()) {
      if (opener === sealer) {
        assertEquals(await openingKey.open(PATH, sealed), ENCODER.encode("one file"));
        continue;
      }
      const refused = await assertRejects(() => openingKey.open(PATH, sealed), SealKeyError);
      assertEquals(refused.problem, "other_key");
    }
  }
});

Deno.test("sealed file: a vault's files carry vault codes and sync's carry sync codes", async () => {
  const files = await SealingKey.from(keyBytes(), "files");
  const sealed = await files.seal(PATH, ENCODER.encode("x"));
  const cut = await assertRejects(() => files.open(PATH, sealed.subarray(0, 50)), SealedFileError);
  assertEquals(cut.code, "vault.sealed-refused");
  assert(cut.message.includes("in the vault"), cut.message);
  const other = await SealingKey.from(keyBytes(9), "files");
  const wrong = await assertRejects(() => other.open(PATH, sealed), SealKeyError);
  assertEquals(wrong.code, "vault.key-refused");
  const sync = await SealingKey.from(keyBytes(), "sync");
  const syncCut = await assertRejects(
    () => sync.open(PATH, new Uint8Array(100).fill(1)),
    SealedFileError,
  );
  assertEquals(syncCut.code, "sync.file-refused");
  assert(syncCut.message.includes("on the backend"), syncCut.message);
});

Deno.test("sealed file: hostile: a purpose that is none of the three is refused, never read as a table key", async () => {
  for (const purpose of [...PROTOTYPE_WORDS, "File", "files ", "fіles", "", ...VALUE_EDGES]) {
    // A caller outside TypeScript can hand over anything as the purpose.
    const refused = await Reflect.apply(SealingKey.from, SealingKey, [keyBytes(), purpose]).then(
      () => null,
      (thrown: unknown) => thrown,
    );
    assert(refused instanceof ArgumentError, "a purpose that is no purpose was taken");
  }
});

Deno.test("sealed file: hostile: bytes that are not bytes are refused before they are sealed", async () => {
  const key = await SyncKey.from(keyBytes());
  for (const bytes of [...VALUE_EDGES, "text", [1, 2, 3], new ArrayBuffer(4)]) {
    await assertRejects(() => Reflect.apply(key.seal, key, [PATH, bytes]), ArgumentError);
  }
});

Deno.test("sealed file: nonce: two thousand seals of one file use two thousand nonces", async () => {
  const key = await SyncKey.from(keyBytes());
  const nonces = new Set<string>();
  const bytes = new Uint8Array(8);
  for (let i = 0; i < 2_000; i++) {
    const sealed = await key.seal(PATH, bytes);
    nonces.add(sealed.subarray(24, 36).join(","));
  }
  assertEquals(nonces.size, 2_000);
});
