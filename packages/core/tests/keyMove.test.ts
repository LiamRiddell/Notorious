/**
 * Moving the keys out of the interim file into Credential Manager (#1439), over a stand-in secret
 * port and a real file: every key moves and the file goes; a move that fails part way, or keys
 * that do not read back, keep the file and lose no key, and the next start finishes the move; a
 * newer key in Credential Manager is never overwritten; a damaged file is left as it is; a model
 * removed while its key moves leaves nothing behind; and a system without Credential Manager keeps
 * the file as its store.
 */
import { assert, assertEquals, assertFalse, assertInstanceOf, assertRejects } from "@std/assert";
import { dirname, join } from "@std/path";
import { eventually, removeWithRetry } from "#test-kit";
import { IOError, UnauthorizedError } from "@notorious/validation/errors";
import { CredentialKeyStore } from "../src/credentialKeyStore.ts";
import { KeyStoreLocked } from "../src/encryptedKeyStore.ts";
import { FileKeyStore, KEY_FILE } from "../src/fileKeyStore.ts";
import { keyStoreFor, moveKeys, MovingKeyStore } from "../src/keyMove.ts";
import { NO_SECRETS, type SecretPort } from "../src/secretPort.ts";
import { type StandInFaults, standInSecrets } from "./fixtures/standInSecrets.ts";

const ONE = "01JB8Q00000000000000000MD1";
const TWO = "01JB8Q00000000000000000MD2";
const THREE = "01JB8Q00000000000000000MD3";

/**
 * A folder removed after `run`, with the key file's path in it.
 */
async function inFolder(run: (path: string) => Promise<void>): Promise<void> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-key-move-" }));
  try {
    await run(join(folder, KEY_FILE));
  } finally {
    await removeWithRetry(folder);
  }
}

/**
 * A key file holding three keys, as an earlier version left it.
 */
async function earlierFile(path: string): Promise<FileKeyStore> {
  const file = new FileKeyStore(path);
  await file.put(ONE, "key-one");
  await file.put(TWO, "key-two");
  await file.put(THREE, "key-three");
  return file;
}

/**
 * The moving store over a stand-in Credential Manager that misbehaves as `faults` says.
 */
function moving(path: string, faults: StandInFaults = {}) {
  const secrets = standInSecrets(faults);
  const store = new MovingKeyStore(new CredentialKeyStore(secrets.port), new FileKeyStore(path));
  return { store, secrets };
}

/**
 * Whether the key file is still there.
 */
async function fileThere(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, (error) => {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  });
}

Deno.test("key move: every key moves into Credential Manager, reads back, and the file goes", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store, secrets } = moving(path);
    assertEquals(store.kind, "credentialManager");
    assertEquals(await store.move(), { moved: 3, left: 0, removed: true });
    assertEquals(await fileThere(path), false);
    assertEquals(secrets.kept.get(`Notorious/model/${TWO}`), "key-two");
    assertEquals(
      [await store.get(ONE), await store.get(TWO), await store.get(THREE)],
      ["key-one", "key-two", "key-three"],
    );
  });
});

Deno.test("key move: a failure part way keeps the file, loses no key, and the next start finishes", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const first = moving(path, { failPut: [2] });
    assertEquals(await first.store.move(), { moved: 2, left: 1, removed: false });
    assert(await fileThere(path), "the file stays");
    // Every key still reads: two from Credential Manager, the one that failed from the file.
    assertEquals(
      [await first.store.get(ONE), await first.store.get(TWO), await first.store.get(THREE)],
      ["key-one", "key-two", "key-three"],
    );
    assertEquals(await new FileKeyStore(path).entries(), [
      [ONE, "key-one"],
      [TWO, "key-two"],
      [THREE, "key-three"],
    ]);
    // The next start, with Credential Manager answering, finishes the move.
    const next = new MovingKeyStore(
      new CredentialKeyStore(first.secrets.port),
      new FileKeyStore(path),
    );
    assertEquals(await next.move(), { moved: 3, left: 0, removed: true });
    assertEquals(await fileThere(path), false);
    assertEquals(await next.get(TWO), "key-two");
  });
});

Deno.test("key move: keys that do not read back keep the file", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store } = moving(path, { dropWrites: true });
    assertEquals(await store.move(), { moved: 0, left: 3, removed: false });
    assert(await fileThere(path));
    assertEquals(await store.get(THREE), "key-three", "read from the file meanwhile");
  });
});

Deno.test("key move: Credential Manager refusing every request keeps the file and every key", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store } = moving(path, { fail: true });
    assertEquals(await store.move(), { moved: 0, left: 3, removed: false });
    assertEquals(await store.get(ONE), "key-one", "the file answers while the keychain fails");
    await assertRejects(() => store.get("01JB8Q00000000000000000MD9"), IOError);
  });
});

Deno.test("key move: a newer key already in Credential Manager is never overwritten by the file's", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store, secrets } = moving(path);
    secrets.kept.set(`Notorious/model/${ONE}`, "key-one-newer");
    assertEquals(await store.move(), { moved: 3, left: 0, removed: true });
    assertEquals(await store.get(ONE), "key-one-newer");
  });
});

Deno.test("key move: hostile: a damaged file is left where it is, and nothing is put", async () => {
  await inFolder(async (path) => {
    for (const content of ["not json", `{"${ONE}": "has space"}`, '{"__proto__": "x"}']) {
      await Deno.writeTextFile(path, content);
      const { store, secrets } = moving(path);
      assertEquals(await store.move(), { moved: 0, left: 1, removed: false });
      assertEquals(await Deno.readTextFile(path), content, "the file is untouched");
      assertEquals(secrets.asked.filter((request) => request.startsWith("put")), []);
    }
  });
});

Deno.test("key move: with no file nothing moves, and no file is made afterwards", async () => {
  await inFolder(async (path) => {
    const { store, secrets } = moving(path);
    assertEquals(await store.move(), { moved: 0, left: 0, removed: true });
    await store.put(ONE, "key-one");
    await store.remove(ONE);
    await store.put(TWO, "key-two");
    assertEquals(
      await fileThere(path),
      false,
      "a key written now goes to Credential Manager alone",
    );
    assertEquals(secrets.kept.get(`Notorious/model/${TWO}`), "key-two");
  });
});

Deno.test("key move: a key written while the file is still there drops the file's copy", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store, secrets } = moving(path, { failPut: [1, 2, 3] });
    await store.move();
    await store.put(ONE, "key-one-new");
    assertEquals(secrets.kept.get(`Notorious/model/${ONE}`), "key-one-new");
    const left = await new FileKeyStore(path).entries();
    assertEquals(left?.map(([model]) => model), [TWO, THREE]);
    assertEquals(await store.get(ONE), "key-one-new");
  });
});

Deno.test("key move: a model removed while its key moves leaves its key nowhere", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store, secrets } = moving(path);
    const moved = store.move();
    const removed = store.remove(ONE);
    await Promise.all([moved, removed]);
    assertEquals(secrets.kept.has(`Notorious/model/${ONE}`), false);
    assertEquals(await store.get(ONE), null);
    assertEquals(await store.get(TWO), "key-two");
  });
});

Deno.test("key move: a system without Credential Manager keeps the interim file as its store", async () => {
  await inFolder(async (path) => {
    const store = keyStoreFor(path, NO_SECRETS, "windows");
    assertInstanceOf(store, FileKeyStore);
    assertEquals(store.kind, "interimFile");
    await store.put(ONE, "key-one");
    assert(await fileThere(path));
  });
});

Deno.test("key move: where Credential Manager answers, the store starts the move beside the start", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const secrets = standInSecrets();
    const store = keyStoreFor(path, secrets.port, "windows");
    assertEquals(store.kind, "credentialManager");
    // Every key reads at once, from the file or Credential Manager, while the move runs.
    assertEquals(await store.get(THREE), "key-three");
    await eventually(async () => !(await fileThere(path)), "the file to be removed");
    assertEquals(secrets.kept.size, 3);
  });
});

Deno.test("key move: a Linux computer with no keyring keeps the keys in an encrypted file, shut until unlocked (#1462)", async () => {
  await inFolder(async (path) => {
    const store = keyStoreFor(path, NO_SECRETS, "linux");
    assertEquals(store.kind, "encryptedFile");
    assert(store.unlocking !== undefined && store.unlocking.locked);
    // A key added while the file is shut is refused with the one sentence, never kept in plain text.
    await assertRejects(async () => await store.put(ONE, "key-one"), KeyStoreLocked);
    assertFalse(await fileThere(path), "no plain file was made");
  });
});

Deno.test("key move: the keys an earlier version left are read while the file is shut and move in once it is unlocked (#1462)", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const store = keyStoreFor(path, NO_SECRETS, "linux");
    assertEquals(await store.get(TWO), "key-two", "read from the interim file meanwhile");
    const unlocking = store.unlocking;
    assert(unlocking !== undefined);
    assertFalse(await unlocking.exists());
    await unlocking.unlock("a good passphrase");
    assertFalse(unlocking.locked);
    assertFalse(await fileThere(path), "the interim file is removed once every key is in");
    assertEquals(await store.get(ONE), "key-one");
    assertEquals(await store.get(THREE), "key-three");
    const text = await Deno.readTextFile(join(dirname(path), "modelKeys.enc"));
    assertFalse(text.includes("key-two"));
  });
});

Deno.test("key move: a wrong passphrase leaves the interim keys where they are (#1462)", async () => {
  await inFolder(async (path) => {
    const first = keyStoreFor(path, NO_SECRETS, "linux").unlocking;
    assert(first !== undefined);
    await first.unlock("a good passphrase");
    await earlierFile(path);
    const store = keyStoreFor(path, NO_SECRETS, "linux");
    await assertRejects(
      async () => await store.unlocking?.unlock("not the passphrase"),
      UnauthorizedError,
    );
    assert(await fileThere(path));
    assertEquals(await store.get(ONE), "key-one");
  });
});

Deno.test("key move: macOS and Linux with a store keep the keys there, under their own kind (#1462)", async () => {
  await inFolder(async (path) => {
    for (
      const [os, kind] of [["darwin", "keychain"], ["linux", "secretService"], [
        "windows",
        "credentialManager",
      ]] as const
    ) {
      const secrets = standInSecrets();
      const store = keyStoreFor(path, secrets.port, os);
      assertEquals(store.kind, kind);
      assertEquals(store.unlocking, undefined);
      await store.put(ONE, "key-one");
      assertEquals(secrets.kept.get(`Notorious/model/${ONE}`), "key-one");
    }
  });
});

Deno.test("key move: macOS and the systems with no store keep the interim file, as before (#1462)", async () => {
  await inFolder((path) => {
    for (const os of ["darwin", "windows", "freebsd"]) {
      const store = keyStoreFor(path, NO_SECRETS, os);
      assertInstanceOf(store, FileKeyStore);
      assertEquals(store.kind, "interimFile");
    }
    return Promise.resolve();
  });
});

Deno.test("key move: a store that is there and fails keeps no key, on Windows and macOS, and leaves no file (#4108)", async () => {
  // The app as built always counts the store as there (tools/tests/securityPages.test.ts), so this is
  // what a person meets when it fails: the website says the key is not kept.
  for (const os of ["windows", "darwin"]) {
    await inFolder(async (path) => {
      const store = keyStoreFor(path, standInSecrets({ fail: true }).port, os);
      await assertRejects(() => store.put(ONE, "key-one"), IOError, "could not keep the key");
      const left: string[] = [];
      for await (const entry of Deno.readDir(dirname(path))) left.push(entry.name);
      assertEquals(left, [], os);
    });
  }
});

/**
 * The moving store over a stand-in Credential Manager whose first read of a model's key runs
 * `between` once it has answered, so the interleaving of a read with the background move is the
 * test's and not the machine's: the store has read Credential Manager and not yet the file.
 */
function movingBetweenReads(
  path: string,
  between: (secrets: ReturnType<typeof standInSecrets>) => Promise<void>,
  faults: StandInFaults = {},
) {
  const secrets = standInSecrets(faults);
  let reads = 0;
  const port: SecretPort = {
    ...secrets.port,
    get: async (target) => {
      const answer = await secrets.port.get(target);
      reads += 1;
      if (reads === 1) await between(secrets);
      return answer;
    },
  };
  const store = new MovingKeyStore(new CredentialKeyStore(port), new FileKeyStore(path));
  return { store, secrets, reads: () => reads };
}

Deno.test("key move: a key that moves between the two reads is still found, never answered as missing (#2974)", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    // The move copies the key into Credential Manager and removes the file after the first read
    // missed and before the file is read: the one moment both reads used to answer null.
    const { store, secrets, reads } = movingBetweenReads(path, async (kept) => {
      const move = await moveKeys(new CredentialKeyStore(kept.port), new FileKeyStore(path));
      assertEquals(move, { moved: 3, left: 0, removed: true });
    });
    assertEquals(await store.get(ONE), "key-one");
    assertFalse(await fileThere(path), "the move finished between the reads");
    assertEquals(secrets.kept.get(`Notorious/model/${ONE}`), "key-one");
    assert(reads() >= 2, "Credential Manager was read again once the file said nothing");
    // The same for has, which reads the same way.
    assertEquals(await store.has(TWO), true);
  });
});

Deno.test("key move: a key written between the two reads is the one answered (#2974)", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store } = movingBetweenReads(path, async (kept) => {
      // A newer key lands in Credential Manager, and the file's copy goes, as `put` does.
      await new MovingKeyStore(new CredentialKeyStore(kept.port), new FileKeyStore(path))
        .put(ONE, "key-newer");
    });
    // Whatever the second read finds is a key that was put, never the older file copy and never null.
    const answered = await store.get(ONE);
    assert(answered === "key-one" || answered === "key-newer", `answered ${answered}`);
  });
});

Deno.test("key move: with the key in neither place the answer is an honest no key, after both stores were read (#2974)", async () => {
  await inFolder(async (path) => {
    const { store, secrets, reads } = movingBetweenReads(path, async () => {});
    assertEquals(await store.get(ONE), null);
    assertEquals(await store.has(ONE), false);
    // Nothing is made by asking: no file, no key kept.
    assertFalse(await fileThere(path));
    assertEquals(secrets.kept.size, 0);
    assertEquals(
      reads(),
      4,
      "two reads for each ask: Credential Manager, the file, Credential Manager",
    );
  });
});

Deno.test("key move: a move that fails between the reads leaves the key in the file, which is read (#2974)", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store } = movingBetweenReads(path, async (kept) => {
      const failing = standInSecrets({ failPut: [1, 2, 3] });
      const move = await moveKeys(new CredentialKeyStore(failing.port), new FileKeyStore(path));
      assertEquals(move.removed, false);
      assertEquals(kept.kept.size, 0);
    });
    assertEquals(await store.get(ONE), "key-one");
    assert(await fileThere(path), "the file stays for the next start");
  });
});

Deno.test("key move: a crash part way, with the key in both places, answers the key (#2974)", async () => {
  await inFolder(async (path) => {
    await earlierFile(path);
    const { store } = movingBetweenReads(path, async (kept) => {
      // The app quit after the key reached Credential Manager and before the file was removed.
      await new CredentialKeyStore(kept.port).put(ONE, "key-one");
    });
    assertEquals(await store.get(ONE), "key-one");
    assert(await fileThere(path), "the file was never removed");
  });
});

Deno.test("key move: hostile: Credential Manager failing on the second read is a failure, never a missing key (#2974)", async () => {
  await inFolder(async (path) => {
    const secrets = standInSecrets();
    let reads = 0;
    const port: SecretPort = {
      ...secrets.port,
      get: (target) => {
        reads += 1;
        return reads === 1 ? secrets.port.get(target) : Promise.reject(
          new IOError({ message: "the store refused the second read", part: "shell" }),
        );
      },
    };
    const store = new MovingKeyStore(new CredentialKeyStore(port), new FileKeyStore(path));
    await assertRejects(async () => await store.get(ONE), IOError);
  });
});
