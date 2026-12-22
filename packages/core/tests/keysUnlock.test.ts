/**
 * Unlocking the encrypted key file through the core (#1462, ADR-0352): the snapshot says where the
 * keys are kept and that they wait for a passphrase; `app.keys.unlock` opens the file or makes it,
 * refuses a wrong passphrase by name, is the person's alone, and a model's key is kept sealed once
 * it is open and refused while it is shut. Any other store has nothing to unlock.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { IOError, NotSupportedError, UnauthorizedError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import {
  ENCRYPTED_KEY_FILE,
  EncryptedFileKeyStore,
  KeyStoreLocked,
  PASSPHRASE_REFUSED,
} from "../src/encryptedKeyStore.ts";
import { type KeyStore, MemoryKeyStore } from "../src/keyStore.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { setUpModel } from "./providerSetup.ts";

const PASSPHRASE = "correct horse battery staple";
const SECRET = "sk-SECRETKEY-0123456789";
const HOSTED = { provider: "hosted", model: "model-1", endpoint: "https://models.example.com/v1" };

/**
 * A core with the keys in `keys`, closed after `run`.
 */
async function withKeys(
  keys: KeyStore,
  run: (core: AppCore, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      keyStore: keys,
      pluginCommands: [AI_AGENT_STAND_INS],
    },
    () => newId(),
  );
  try {
    await run(core, root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("keys unlock: the snapshot says the keys wait for a passphrase until the file is opened", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-file-" }));
  try {
    const keys = new EncryptedFileKeyStore(join(root, ENCRYPTED_KEY_FILE), 1_000);
    await withKeys(keys, async (core) => {
      const before = await core.snapshot();
      assertEquals(before.keyStore, "encryptedFile");
      assertEquals(before.keysLocked, true);
      const after = await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE });
      assert("keyStore" in after);
      assertEquals(after.keysLocked, false);
      assertFalse(keys.locked);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: a model added while the file is shut is refused, and kept sealed once it is open", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-add-" }));
  try {
    const file = join(root, ENCRYPTED_KEY_FILE);
    await withKeys(new EncryptedFileKeyStore(file, 1_000), async (core) => {
      await assertRejects(
        async () =>
          await core.runCommand("app.provider.add", {
            kind: HOSTED.provider,
            address: HOSTED.endpoint,
            key: SECRET,
          }),
        KeyStoreLocked,
      );
      await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE });
      await setUpModel(core, { ...HOSTED, key: SECRET });
      assertEquals((await core.snapshot()).models.length, 1);
    });
    assertFalse((await Deno.readTextFile(file)).includes("SECRETKEY"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: a wrong passphrase is refused by name and the keys stay shut", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-wrong-" }));
  try {
    const file = join(root, ENCRYPTED_KEY_FILE);
    await new EncryptedFileKeyStore(file, 1_000).unlock(PASSPHRASE);
    const keys = new EncryptedFileKeyStore(file, 1_000);
    await withKeys(keys, async (core) => {
      const failure = await assertRejects(
        async () => await core.runCommand("app.keys.unlock", { passphrase: "not the passphrase" }),
        UnauthorizedError,
      );
      assertEquals(failure.message, PASSPHRASE_REFUSED);
      assertEquals((await core.snapshot()).keysLocked, true);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: a store with nothing to unlock refuses by name, and says it is not locked", async () => {
  await withKeys(new MemoryKeyStore(), async (core) => {
    assertEquals((await core.snapshot()).keysLocked, false);
    await assertRejects(
      async () => await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE }),
      NotSupportedError,
    );
  });
});

Deno.test("keys unlock: hostile: a passphrase that is not one is refused before the file is asked", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-bad-" }));
  try {
    const keys = new EncryptedFileKeyStore(join(root, ENCRYPTED_KEY_FILE), 1_000);
    await withKeys(keys, async (core) => {
      for (const passphrase of ["", "short", "x".repeat(300), 12345678, null, { a: 1 }]) {
        await assertRejects(
          async () => await core.runCommand("app.keys.unlock", { passphrase }),
        );
      }
      assert(keys.locked);
      assertFalse(await keys.exists(), "no file was made");
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: a model whose key is in the shut file is not called, and the person is told to unlock", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-call-" }));
  try {
    // Unlocked to add a model, then shut again, as a restart would leave it.
    const file = join(root, ENCRYPTED_KEY_FILE);
    const shutAgain = new EncryptedFileKeyStore(file, 1_000);
    await withKeys(shutAgain, async (core) => {
      await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE });
      await setUpModel(core, { ...HOSTED, key: SECRET });
      const provider = (await core.snapshot()).providers[0]?.id;
      assert(provider !== undefined);
      shutAgain.lock();
      await assertRejects(
        async () => await core.runCommand("app.provider.remove", { provider }),
        KeyStoreLocked,
      );
      const failure = await assertRejects(
        async () => await core.runCommand("app.provider.test", { provider }),
        KeyStoreLocked,
      );
      assertFalse(failure.message.includes("SECRETKEY"));
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: the snapshot says whether the key file exists, so Settings asks once or twice (#1538)", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unlock-made-" }));
  try {
    const file = join(root, ENCRYPTED_KEY_FILE);
    await withKeys(new EncryptedFileKeyStore(file, 1_000), async (core) => {
      // Nothing is made yet: the next passphrase makes the file.
      assertEquals((await core.snapshot()).keysFileMade, false);
      const after = await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE });
      assert("keyStore" in after);
      // Open, the snapshot has nothing to say of the file.
      assertFalse("keysFileMade" in after);
    });
    // Another start finds the file, locked again: the passphrase it was made with is asked for.
    await withKeys(new EncryptedFileKeyStore(file, 1_000), async (core) => {
      const again = await core.snapshot();
      assertEquals(again.keysLocked, true);
      assertEquals(again.keysFileMade, true);
      // The snapshot never carries the passphrase or the keys' file contents.
      assertFalse(JSON.stringify(again).includes(PASSPHRASE));
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("keys unlock: a file that cannot be looked at is taken to exist, and the snapshot still comes", async () => {
  const shut: KeyStore = {
    kind: "encryptedFile",
    unlocking: {
      locked: true,
      exists: () => Promise.reject(new IOError({ message: "the app data folder cannot be read" })),
      unlock: () => Promise.resolve(),
    },
    put: () => Promise.reject(new KeyStoreLocked()),
    get: () => Promise.reject(new KeyStoreLocked()),
    has: () => Promise.reject(new KeyStoreLocked()),
    remove: () => Promise.reject(new KeyStoreLocked()),
  };
  await withKeys(shut, async (core) => {
    const snapshot = await core.snapshot();
    assertEquals([snapshot.keysLocked, snapshot.keysFileMade], [true, true]);
  });
});

Deno.test("keys unlock: only a locked encrypted file has a word on its file", async () => {
  await withKeys(new MemoryKeyStore(), async (core) => {
    assertFalse("keysFileMade" in await core.snapshot());
  });
});
