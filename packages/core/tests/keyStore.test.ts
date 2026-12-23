/**
 * @module
 * The key store (#926, ADR-0207): the in-memory store and the interim file store behind the same
 * interface. The file store keeps keys in one file in the app data folder with owner-only
 * permissions, writes whole, serializes writers, reads a damaged, oversized or hostile file as
 * empty, refuses a model id or a key the file could not read back, and never puts a path or a
 * key in what it throws.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry, TEXT_EDGES } from "#test-kit";
import {
  FileKeyStore,
  KEY_FILE,
  KEY_STORE_FAILED,
  MAX_KEY_FILE_BYTES,
} from "../src/fileKeyStore.ts";
import { type KeyStore, MemoryKeyStore } from "../src/keyStore.ts";

const ONE = "01JB8Q00000000000000000MD1";
const TWO = "01JB8Q00000000000000000MD2";

/**
 * A folder removed after `run`.
 */
async function inFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-keys-" }));
  try {
    await run(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

/**
 * The behavior every store has.
 */
async function behaves(store: KeyStore): Promise<void> {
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
  assertEquals(await store.get(TWO), "key-two", "removing one keeps the other");
  await store.remove(ONE);
}

Deno.test("key store: the memory store keeps, replaces and removes keys", async () => {
  await behaves(new MemoryKeyStore());
});

Deno.test("key store: the file store keeps, replaces and removes keys", async () => {
  await inFolder(async (folder) => await behaves(new FileKeyStore(join(folder, KEY_FILE))));
});

Deno.test("key store: the file store says it is interim, and keeps keys across a restart", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    const store = new FileKeyStore(path);
    assertEquals(store.kind, "interimFile");
    await store.put(ONE, "key-one");
    assertEquals(await new FileKeyStore(path).get(ONE), "key-one");
  });
});

Deno.test("key store: the file is readable by its owner alone where the system has modes", async () => {
  if (Deno.build.os === "windows") return;
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    await new FileKeyStore(path).put(ONE, "key-one");
    const mode = (await Deno.stat(path)).mode ?? 0;
    assertEquals(mode & 0o077, 0, "no group or other access");
    assertEquals(await Deno.stat(`${path}.part`).catch(() => null), null, "no part file left");
  });
});

Deno.test("key store: writers at once each land", async () => {
  await inFolder(async (folder) => {
    const store = new FileKeyStore(join(folder, KEY_FILE));
    await Promise.all([store.put(ONE, "a"), store.put(TWO, "b"), store.remove("0".repeat(26))]);
    assertEquals([await store.get(ONE), await store.get(TWO)], ["a", "b"]);
  });
});

Deno.test("key store: a missing, damaged, oversized or hostile file reads as no keys, and is not written over", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    const store = new FileKeyStore(path);
    assertEquals(await store.get(ONE), null);
    for (
      const content of [
        "",
        "not json",
        "[]",
        "null",
        '{"__proto__": "x"}',
        `{"${ONE}": 5}`,
        `{"${ONE}": "has space"}`,
        `{"${ONE}": "\\u0430bc"}`,
        '{"constructor": "x"}',
        `{"short": "x"}`,
        "x".repeat(MAX_KEY_FILE_BYTES + 1),
        "\u0000\u0000",
      ]
    ) {
      await Deno.writeTextFile(path, content);
      assertEquals(await store.get(ONE), null, content.slice(0, 40));
      assertFalse(await store.has(ONE));
    }
    // A damaged file is not written over (a put would drop every key in it); once it is gone, or
    // was never there, the next key is kept.
    await assertRejects(() => store.put(ONE, "fresh"));
    await Deno.remove(path);
    await store.put(ONE, "fresh");
    assertEquals(await store.get(ONE), "fresh");
  });
});

Deno.test("key store: a model id or a key the file could not read back is refused, and nothing is lost", async () => {
  await inFolder(async (folder) => {
    const store = new FileKeyStore(join(folder, KEY_FILE));
    await store.put(ONE, "kept");
    const bad: [string, string][] = [
      ...PROTOTYPE_WORDS.map((word): [string, string] => [word, "key"]),
      ...TEXT_EDGES.map((edge): [string, string] => [edge, "key"]),
      [TWO, ""],
      [TWO, "has space"],
      [TWO, "line\nbreak"],
      [TWO, "аbc"],
      [TWO, "x".repeat(513)],
    ];
    for (const [model, key] of bad) {
      const failure = await assertRejects(() => store.put(model, key));
      assertEquals(failure instanceof Error ? failure.message : "", KEY_STORE_FAILED);
    }
    assertEquals(await store.get(ONE), "kept", "every key is still there");
  });
});

Deno.test("key store: lookups by hostile names find nothing and change nothing", async () => {
  await inFolder(async (folder) => {
    const store = new FileKeyStore(join(folder, KEY_FILE));
    await store.put(ONE, "kept");
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
        assertEquals(await store.get(word), null);
        assertFalse(await store.has(word));
        await store.remove(word);
      }
    });
    assertEquals(await store.get(ONE), "kept");
  });
});

Deno.test("key store: a write that cannot happen says one sentence with no path and no key", async () => {
  await inFolder(async (folder) => {
    const store = new FileKeyStore(join(folder, "missing", "deeper", KEY_FILE));
    const failure = await assertRejects(() => store.put(ONE, "SECRETKEY"));
    const message = failure instanceof Error ? failure.message : "";
    assertEquals(message, KEY_STORE_FAILED);
    assertFalse(message.includes(folder) || message.includes("SECRETKEY"));
  });
});

Deno.test("key store: the file lists its keys for the move, and says when it does not read as keys", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    const store = new FileKeyStore(path);
    assertEquals(await store.entries(), [], "no file holds no keys");
    await store.put(ONE, "key-one");
    await store.put(TWO, "key-two");
    assertEquals(await store.entries(), [[ONE, "key-one"], [TWO, "key-two"]]);
    for (const content of ["not json", `{"${ONE}": 5}`, "x".repeat(MAX_KEY_FILE_BYTES + 1)]) {
      await Deno.writeTextFile(path, content);
      assertEquals(await store.entries(), null, content.slice(0, 20));
    }
  });
});

Deno.test("key store: discard removes the file after the writes before it, and a missing one is fine", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    const store = new FileKeyStore(path);
    const writing = store.put(ONE, "key-one");
    const discarding = store.discard();
    await Promise.all([writing, discarding]);
    assertEquals(await Deno.stat(path).catch(() => null), null, "the file is gone");
    await store.discard();
    assertEquals(await store.get(ONE), null);
  });
});

Deno.test("key store: removing a key the file does not hold writes no file", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    const store = new FileKeyStore(path);
    await store.remove(ONE);
    assertEquals(await Deno.stat(path).catch(() => null), null, "no empty file is made");
    await store.put(TWO, "key-two");
    const before = await Deno.readTextFile(path);
    await store.remove(ONE);
    assertEquals(await Deno.readTextFile(path), before);
  });
});

Deno.test("key store: the file store never writes over a file it cannot read, so a put or a remove cannot wipe it", async () => {
  await inFolder(async (folder) => {
    const path = join(folder, KEY_FILE);
    await new FileKeyStore(path).put(ONE, "key-one");
    // A file another build made too large or in another shape, or a damaged disk, reads as unreadable.
    for (const damaged of ["{not json", JSON.stringify({ [ONE]: 5 }), "x".repeat(2_000_000)]) {
      await Deno.writeTextFile(path, damaged);
      const store = new FileKeyStore(path);
      await assertRejects(() => store.put(TWO, "key-two"));
      await assertRejects(() => store.remove(ONE));
      assertEquals(await Deno.readTextFile(path), damaged, "left where it is");
    }
  });
});
