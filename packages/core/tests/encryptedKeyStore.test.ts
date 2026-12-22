/**
 * The encrypted key file (#1462, ADR-0352), on a real file: shut until a passphrase opens it; a
 * first unlock makes it; the keys are sealed and the file holds neither a key nor the passphrase in
 * the clear; a wrong passphrase is refused by name and the file stays shut; an entry cannot be moved
 * to another model, a changed entry is never handed on, and a file that is not this shape is left
 * as it is and refused; hostile passphrases and ids are refused before anything is written; and
 * writes at once all land.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ArgumentError,
  InvalidOperationError,
  IOError,
  UnauthorizedError,
} from "@notorious/validation/errors";
import {
  ENCRYPTED_KEY_FILE,
  EncryptedFileKeyStore,
  KEY_STORE_LOCKED,
  KeyStoreLocked,
  MAX_ENCRYPTED_FILE_BYTES,
  MAX_PASSPHRASE,
  MIN_PASSPHRASE,
  PASSPHRASE_REFUSED,
  PASSPHRASE_UNUSABLE,
  usablePassphrase,
} from "../src/encryptedKeyStore.ts";
import { KEY_STORE_FAILED } from "../src/keyStore.ts";

const ONE = "01JB8Q00000000000000000MD1";
const TWO = "01JB8Q00000000000000000MD2";
const PASSPHRASE = "correct horse battery staple";
const ROUNDS = 1_000;
const SECRET = "sk-SECRETKEY-0123456789";

/**
 * A folder removed after `run`, with the key file's path in it.
 */
async function inFolder(run: (path: string) => Promise<void>): Promise<void> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-enc-keys-" }));
  try {
    await run(join(folder, ENCRYPTED_KEY_FILE));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * An unlocked store over `path`.
 */
async function unlocked(path: string, passphrase = PASSPHRASE): Promise<EncryptedFileKeyStore> {
  const store = new EncryptedFileKeyStore(path, ROUNDS);
  await store.unlock(passphrase);
  return store;
}

Deno.test("encrypted keys: shut until a passphrase opens it, and every request says so", async () => {
  await inFolder(async (path) => {
    const store = new EncryptedFileKeyStore(path, ROUNDS);
    assertEquals(store.kind, "encryptedFile");
    assert(store.locked);
    assertEquals(store.unlocking, store);
    for (
      const run of [
        () => store.put(ONE, "key-one"),
        () => store.get(ONE),
        () => store.has(ONE),
        () => store.remove(ONE),
      ]
    ) {
      const failure = await assertRejects(async () => await run(), InvalidOperationError);
      assert(failure instanceof KeyStoreLocked);
      assertEquals(failure.message, KEY_STORE_LOCKED);
      assertEquals(failure.code, "key.locked");
    }
    assertFalse(await store.exists());
  });
});

Deno.test("encrypted keys: the first unlock makes the file, and the keys are kept and read back", async () => {
  await inFolder(async (path) => {
    const store = await unlocked(path);
    assertFalse(store.locked);
    assert(await store.exists());
    assertEquals(await store.get(ONE), null);
    assertFalse(await store.has(ONE));
    await store.put(ONE, "key-one");
    await store.put(TWO, "key-two");
    assertEquals(await store.get(ONE), "key-one");
    assert(await store.has(TWO));
    await store.put(ONE, "key-one-b");
    assertEquals(await store.get(ONE), "key-one-b", "a second put replaces the first");
    await store.remove(ONE);
    assertEquals(await store.get(ONE), null);
    assertEquals(await store.get(TWO), "key-two");
    await store.remove(ONE);
  });
});

Deno.test("encrypted keys: a new run opens the file with the same passphrase and finds the keys", async () => {
  await inFolder(async (path) => {
    await (await unlocked(path)).put(ONE, SECRET);
    const later = new EncryptedFileKeyStore(path, ROUNDS);
    assert(await later.exists());
    assert(later.locked);
    await later.unlock(PASSPHRASE);
    assertEquals(await later.get(ONE), SECRET);
    later.lock();
    assert(later.locked);
    await assertRejects(async () => await later.get(ONE), KeyStoreLocked);
  });
});

Deno.test("encrypted keys: the file holds neither a key nor the passphrase in the clear", async () => {
  await inFolder(async (path) => {
    const store = await unlocked(path);
    await store.put(ONE, SECRET);
    const text = await Deno.readTextFile(path);
    assertFalse(text.includes(SECRET));
    assertFalse(text.includes("SECRETKEY"));
    assertFalse(text.includes(PASSPHRASE));
    assertFalse(text.includes("battery"));
    assert(text.includes(ONE), "an entry is named by its model, which is not secret");
    if (Deno.build.os !== "windows") {
      assertEquals(((await Deno.stat(path)).mode ?? 0) & 0o777, 0o600);
    }
  });
});

Deno.test("encrypted keys: a wrong passphrase is refused by name and the file stays shut", async () => {
  await inFolder(async (path) => {
    await (await unlocked(path)).put(ONE, SECRET);
    const store = new EncryptedFileKeyStore(path, ROUNDS);
    for (const wrong of ["wrong passphrase!", `${PASSPHRASE} `, PASSPHRASE.toUpperCase()]) {
      const failure = await assertRejects(async () => await store.unlock(wrong), UnauthorizedError);
      assertEquals(failure.message, PASSPHRASE_REFUSED);
      assertEquals(failure.code, "key.passphrase-refused");
      assert(store.locked);
    }
    await assertRejects(async () => await store.get(ONE), KeyStoreLocked);
    await store.unlock(PASSPHRASE);
    assertEquals(await store.get(ONE), SECRET);
  });
});

Deno.test("encrypted keys: an entry moved to another model, or changed, is never handed on", async () => {
  await inFolder(async (path) => {
    const store = await unlocked(path);
    await store.put(ONE, "key-one");
    await store.put(TWO, "key-two");
    const file = JSON.parse(await Deno.readTextFile(path));
    // Someone who can write the file puts one model's sealed key under the other's name.
    const swapped = { ...file, keys: { [ONE]: file.keys[TWO], [TWO]: file.keys[ONE] } };
    await Deno.writeTextFile(path, JSON.stringify(swapped));
    for (const model of [ONE, TWO]) {
      await assertRejects(async () => await store.get(model), IOError, KEY_STORE_FAILED);
    }
    // A sealed key with one character changed does not open either.
    const first = String(file.keys[ONE].data);
    const changed = first.slice(0, 4) + (first[4] === "A" ? "B" : "A") + first.slice(5);
    await Deno.writeTextFile(
      path,
      JSON.stringify({ ...file, keys: { [ONE]: { ...file.keys[ONE], data: changed } } }),
    );
    await assertRejects(async () => await store.get(ONE), IOError, KEY_STORE_FAILED);
  });
});

Deno.test("encrypted keys: a changed check entry is a wrong passphrase, never an opened file", async () => {
  await inFolder(async (path) => {
    await (await unlocked(path)).put(ONE, "key-one");
    const file = JSON.parse(await Deno.readTextFile(path));
    const data = String(file.check.data);
    const changed = data.slice(0, 2) + (data[2] === "A" ? "B" : "A") + data.slice(3);
    await Deno.writeTextFile(
      path,
      JSON.stringify({ ...file, check: { ...file.check, data: changed } }),
    );
    const store = new EncryptedFileKeyStore(path, ROUNDS);
    await assertRejects(async () => await store.unlock(PASSPHRASE), UnauthorizedError);
    assert(store.locked);
  });
});

Deno.test("encrypted keys: a file that is not this shape is refused and left where it is", async () => {
  await inFolder(async (path) => {
    const damaged = [
      "not json at all",
      "{}",
      JSON.stringify({ format: 2, rounds: 1000, salt: "x", check: {}, keys: {} }),
      JSON.stringify({
        format: 1,
        rounds: 5,
        salt: "A".repeat(22),
        check: { iv: "A".repeat(16), data: "AA" },
        keys: {},
      }),
      // Written as text: an object literal with that key would set a prototype, not a key.
      `{"format":1,"rounds":1000,"salt":"${"A".repeat(22)}","check":{"iv":"${
        "A".repeat(16)
      }","data":"AA"},` +
      `"keys":{"__proto__":{"iv":"${"A".repeat(16)}","data":"AA"}}}`,
      "x".repeat(MAX_ENCRYPTED_FILE_BYTES + 1),
    ];
    for (const content of damaged) {
      await Deno.writeTextFile(path, content);
      const store = new EncryptedFileKeyStore(path, ROUNDS);
      await assertRejects(async () => await store.unlock(PASSPHRASE), IOError, KEY_STORE_FAILED);
      assert(store.locked);
      assertEquals(await Deno.readTextFile(path), content, "the file is left as it was");
    }
  });
});

Deno.test("encrypted keys: hostile: a passphrase that cannot make a file is refused before anything is written", async () => {
  await inFolder(async (path) => {
    // Too short, too long, broken text and the text edges that are neither.
    const store = new EncryptedFileKeyStore(path, ROUNDS);
    const refused = [
      "",
      "short",
      "x".repeat(MIN_PASSPHRASE - 1),
      "y".repeat(MAX_PASSPHRASE + 1),
      "lone \ud800 surrogate passphrase",
      ...TEXT_EDGES.filter((edge) =>
        edge.length < MIN_PASSPHRASE || edge.length > MAX_PASSPHRASE || !edge.isWellFormed()
      ),
    ];
    for (const passphrase of refused) {
      const failure = await assertRejects(
        async () => await store.unlock(passphrase),
        ArgumentError,
      );
      assertEquals(failure.message, PASSPHRASE_UNUSABLE);
      assertFalse(usablePassphrase(passphrase));
    }
    assertFalse(await store.exists(), "no file was made");
    assert(
      usablePassphrase("x".repeat(MIN_PASSPHRASE)) && usablePassphrase("y".repeat(MAX_PASSPHRASE)),
    );
    assertFalse(usablePassphrase(12_345_678));
  });
});

Deno.test("encrypted keys: hostile: an id or a key that cannot be kept is refused, and nothing is written", async () => {
  await inFolder(async (path) => {
    const store = await unlocked(path);
    const before = await Deno.readTextFile(path);
    for (const model of [...PROTOTYPE_WORDS, "", "short", ONE.toLowerCase(), `${ONE}x`]) {
      await assertRejects(
        async () => await store.put(model, "key-one"),
        ArgumentError,
        KEY_STORE_FAILED,
      );
    }
    for (const key of ["", "has space", "line\nbreak", "éntry", "x".repeat(5_000)]) {
      await assertRejects(async () => await store.put(ONE, key), ArgumentError, KEY_STORE_FAILED);
    }
    assertEquals(await Deno.readTextFile(path), before);
    for (const model of PROTOTYPE_WORDS) assertEquals(await store.get(model), null);
  });
});

Deno.test("encrypted keys: writes at once all land, and the file is made again if it is removed meanwhile", async () => {
  await inFolder(async (path) => {
    const store = await unlocked(path);
    await Promise.all([store.put(ONE, "key-one"), store.put(TWO, "key-two")]);
    assertEquals(await store.get(ONE), "key-one");
    assertEquals(await store.get(TWO), "key-two");
    await Deno.remove(path);
    assertEquals(await store.get(ONE), null, "a file that is gone holds no keys");
    await store.put(ONE, "key-again");
    const later = new EncryptedFileKeyStore(path, ROUNDS);
    await later.unlock(PASSPHRASE);
    assertEquals(await later.get(ONE), "key-again");
  });
});

Deno.test("encrypted keys: a file kept by a build with more rounds is opened with its own", async () => {
  await inFolder(async (path) => {
    await (await unlocked(path)).put(ONE, SECRET);
    const other = new EncryptedFileKeyStore(path, 5_000);
    await other.unlock(PASSPHRASE);
    assertEquals(await other.get(ONE), SECRET);
    assertEquals(JSON.parse(await Deno.readTextFile(path)).rounds, ROUNDS);
  });
});
