/**
 * @module
 * Encrypted vaults in the core (#1484, ADR-0340): a new vault encrypted from its first file with its
 * key kept before anything is written, an open vault of plain files sealed in place with its key
 * made or reused, a conversion cut off by a quit carried on when the vault opens, a locked vault
 * unlocked with a key copied from another device and a wrong key refused by name, and the key shown
 * only to the person's own window. A key store that fails refuses before anything changes, and no
 * refusal repeats a key.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { decodeBase64Url, encodeBase64Url } from "@std/encoding";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId, VaultService } from "@notorious/vault";
import { InvalidOperationError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { NO_SECRETS, type SecretPort } from "../src/secretPort.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";
import { ENCRYPTION_STAND_INS } from "./encryptionStandIns.ts";

const REPLICA = "01JB8Q00000000000000000AAA";
const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: "wJalrXUtnFEMI-SECRETKEY-EXAMPLE",
} as const;

/**
 * The 43-character text of a new vault key.
 */
function newKeyText(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * A core over `appState` and the key store `secrets`, in `root`.
 */
function startCore(root: string, appState: MemoryAppState, secrets: SecretPort): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
    secrets,
    pluginCommands: [SYNC_STAND_INS, ENCRYPTION_STAND_INS],
  }, () => newId());
}

/**
 * A core and its key store over a folder it may use, closed after `run`.
 */
async function withCore(
  run: (core: AppCore, root: string, store: ReturnType<typeof standInSecrets>) => Promise<void>,
  faults: Parameters<typeof standInSecrets>[0] = {},
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vault-enc-" }));
  const store = standInSecrets(faults);
  const core = await startCore(root, new MemoryAppState(), store.port);
  try {
    await run(core, root, store);
  } finally {
    await core.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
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
 * Whether every file of the vault but its manifest starts with the sealed-file mark.
 */
async function allSealed(folder: string): Promise<boolean> {
  for (const path of await filesUnder(folder)) {
    if (path === "notorious.json") continue;
    const bytes = await Deno.readFile(join(folder, path));
    if (new TextDecoder("latin1").decode(bytes.subarray(0, 4)) !== "NTSE") return false;
  }
  return true;
}

/**
 * Waits until the open vault's encryption is in `state`, or fails after 30 seconds.
 */
async function until(core: AppCore, state: "converting" | "encrypted"): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    const shown = (await core.snapshot()).encryption;
    if (shown?.state === state && !shown.running) return;
    if (shown?.failed === true) throw new RangeError("the conversion stopped");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new RangeError(`the vault never reached ${state}`);
}

/**
 * The names of the open vault's projects and boards.
 */
async function namesOf(core: AppCore): Promise<string[]> {
  return (await core.snapshot()).entries.map((entry) => entry.name).sort();
}

/**
 * Makes a plain vault with a project and a board, and answers its folder and id.
 */
async function plainVault(core: AppCore, root: string): Promise<{ folder: string; id: string }> {
  const shown = await core.createVault("Plans", join(root, "Documents"));
  const project = (await core.createProject("The launch is on Tuesday", null)).created;
  await core.createBoard("Budget", project);
  return { folder: shown.vault?.path ?? "", id: shown.vault?.id ?? "" };
}

Deno.test("create encrypted: the key is kept before the first file, every file but the manifest is sealed and the snapshot holds no key", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vault-enc-" }));
  const store = standInSecrets();
  const folder = join(root, "Documents", "Secret");
  const seenAtKeeping: boolean[] = [];
  // At the moment the key is kept the vault's folder must not exist yet.
  const port: SecretPort = {
    ...store.port,
    put: async (target, secret) => {
      seenAtKeeping.push(await Deno.stat(folder).then(() => true, () => false));
      return store.port.put(target, secret);
    },
  };
  const core = await startCore(root, new MemoryAppState(), port);
  try {
    await core.runCommand("app.vault.create", {
      name: "Secret",
      location: join(root, "Documents"),
      encrypted: true,
    });
    // The vault's key and this device's own key for it (ADR-0404) are both kept first.
    assertEquals(seenAtKeeping, [false, false]);
    const id = (await core.snapshot()).vault?.id ?? "";
    const key = store.kept.get(`Notorious/vault/${id}`) ?? "";
    assertEquals(key.length, 43);
    assertEquals((await core.snapshot()).encryption?.state, "encrypted");
    assertFalse(JSON.stringify(await core.snapshot()).includes(key));
    await core.createProject("The launch is on Tuesday", null);
    await core.close();
    assert(await allSealed(folder));
    const manifest = await Deno.readTextFile(join(folder, "notorious.json"));
    assert(manifest.includes('"encryption"'));
    assertFalse(manifest.includes(key));
    for (const path of await filesUnder(folder)) {
      const text = new TextDecoder("latin1").decode(await Deno.readFile(join(folder, path)));
      assertFalse(text.includes("launch"), `${path} shows a word`);
    }
  } finally {
    await core.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("create encrypted: a key store that cannot keep the key makes no vault, and says why", async () => {
  for (const faults of [{ fail: true }, { failPut: [1] }] as const) {
    await withCore(async (core, root, store) => {
      const refused = await assertRejects(
        () =>
          core.runCommand("app.vault.create", {
            name: "Secret",
            location: join(root, "Documents"),
            encrypted: true,
          }),
        InvalidOperationError,
      );
      assert(refused.message.startsWith("No vault was made"), refused.message);
      assertFalse(await Deno.stat(join(root, "Documents", "Secret")).then(() => true, () => false));
      assertEquals((await core.snapshot()).recent, []);
      assertEquals([...store.kept.keys()], []);
    }, faults);
  }
  // A computer with no key store at all.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vault-enc-" }));
  const core = await startCore(root, new MemoryAppState(), NO_SECRETS);
  try {
    const refused = await assertRejects(
      () => core.createVault("Secret", join(root, "Documents"), "main", true),
      InvalidOperationError,
    );
    assert(refused.message.includes("cannot reach Windows Credential Manager"), refused.message);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("encrypt: an open vault is sealed in place, its key made and kept, and it reopens in a fresh core", async () => {
  await withCore(async (core, root, store) => {
    const { folder, id } = await plainVault(core, root);
    const names = await namesOf(core);
    assertEquals((await core.snapshot()).encryption?.state, "plain");
    await core.runCommand("app.vault.encrypt", {});
    await until(core, "encrypted");
    assertEquals(store.asked.filter((request) => request.startsWith("put")).length, 1);
    const key = store.kept.get(`Notorious/vault/${id}`) ?? "";
    assertEquals(key.length, 43);
    // The page can read its own key, once, on its own press.
    assertEquals(await core.runCommand("app.vault.key.show", {}), { key });
    assertEquals(await namesOf(core), names);
    await core.close();
    assert(await allSealed(folder));

    const again = await startCore(root, new MemoryAppState(), store.port);
    try {
      assertEquals((await again.openVault(folder)).vault?.id, id);
      assertEquals(await namesOf(again), names);
    } finally {
      await again.close();
    }
  });
});

Deno.test("encrypt: a key already kept for the vault is the one used, and nothing new is kept", async () => {
  await withCore(async (core, root, store) => {
    const { id } = await plainVault(core, root);
    const kept = newKeyText();
    store.kept.set(`Notorious/vault/${id}`, kept);
    await core.runCommand("app.vault.encrypt", {});
    await until(core, "encrypted");
    assertEquals(store.kept.get(`Notorious/vault/${id}`), kept);
    assertEquals(store.asked.filter((request) => request.startsWith("put")), []);
  });
});

Deno.test("encrypt: a key store that fails changes nothing, and the vault stays plain and open", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vault-enc-" }));
  const failing = standInSecrets({ fail: true });
  const core = await startCore(root, new MemoryAppState(), failing.port);
  try {
    const { folder } = await plainVault(core, root);
    const before = await filesUnder(folder);
    const refused = await assertRejects(
      () => core.runCommand("app.vault.encrypt", {}),
      InvalidOperationError,
    );
    assert(refused.message.startsWith("Nothing was changed"), refused.message);
    assertEquals(await filesUnder(folder), before);
    assertEquals((await core.snapshot()).encryption?.state, "plain");
    assertEquals((await core.snapshot()).vault?.path, folder);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("encrypt: refused for a vault that syncs to a backend, an encrypted one and no open vault", async () => {
  await withCore(async (core, root) => {
    await assertRejects(() => core.runCommand("app.vault.encrypt", {}), InvalidOperationError);
    const { folder } = await plainVault(core, root);
    await core.runCommand("app.storage.add", S3);
    const before = await filesUnder(folder);
    const refused = await assertRejects(
      () => core.runCommand("app.vault.encrypt", {}),
      InvalidOperationError,
    );
    assert(refused.message.includes("syncs to a storage backend"), refused.message);
    assertEquals(await filesUnder(folder), before);
    assertFalse(JSON.stringify(refused.message).includes(S3.secret));
  });
  await withCore(async (core, root) => {
    await core.createVault("Secret", join(root, "Documents"), "main", true);
    const again = await assertRejects(
      () => core.runCommand("app.vault.encrypt", {}),
      InvalidOperationError,
    );
    assert(again.message.includes("encrypted already"), again.message);
  });
});

Deno.test("key show: only an encrypted vault has a key to show, and a plain vault gets none made", async () => {
  await withCore(async (core, root, store) => {
    await plainVault(core, root);
    const refused = await assertRejects(
      () => core.runCommand("app.vault.key.show", {}),
      InvalidOperationError,
    );
    assert(refused.message.includes("not encrypted"), refused.message);
    assertEquals([...store.kept.keys()], []);
  });
});

Deno.test("resume: a vault found half way through being encrypted opens and is carried on with its kept key", async () => {
  await withCore(async (core, root, store) => {
    const { folder, id } = await plainVault(core, root);
    const names = await namesOf(core);
    await core.close();
    // A quit mid-way: the key was kept, some files sealed, the staged manifest left.
    const keyText = newKeyText();
    store.kept.set(`Notorious/vault/${id}`, keyText);
    const service = await VaultService.start(folder, REPLICA, false);
    const keyBytes = decodeBase64Url(keyText);
    await service.beginEncryption(keyBytes);
    await service.stepEncryption(1);
    await service.close();
    assertFalse(await allSealed(folder));

    const again = await startCore(root, new MemoryAppState(), store.port);
    try {
      const opened = await again.openVault(folder);
      assertEquals(opened.vault?.id, id);
      await until(again, "encrypted");
      assertEquals(await namesOf(again), names);
      await again.close();
      assert(await allSealed(folder));
    } finally {
      await again.close().catch(() => {});
    }
  });
});

Deno.test("resume: a conversion cut off with no key on this device opens as locked, never as empty", async () => {
  await withCore(async (core, root, store) => {
    const { folder, id } = await plainVault(core, root);
    await core.close();
    const keyBytes = crypto.getRandomValues(new Uint8Array(32));
    const service = await VaultService.start(folder, REPLICA, false);
    await service.beginEncryption(keyBytes);
    await service.stepEncryption(1);
    await service.close();
    const again = await startCore(root, new MemoryAppState(), store.port);
    try {
      const refused = await assertRejects(() => again.openVault(folder), InvalidOperationError);
      assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
      assertEquals(id.length, 26);
    } finally {
      await again.close();
    }
  });
});

/**
 * An encrypted vault known to a core, then locked: its key gone from the store and the core
 * started again. Answers the new core, the vault's folder and id, and the key.
 */
async function lockedVault(root: string, store: ReturnType<typeof standInSecrets>) {
  const state = new MemoryAppState();
  const first = await startCore(root, state, store.port);
  const shown = await first.createVault("Secret", join(root, "Documents"), "main", true);
  const id = shown.vault?.id ?? "";
  const folder = shown.vault?.path ?? "";
  const key = store.kept.get(`Notorious/vault/${id}`) ?? "";
  await first.createProject("Plans", null);
  await first.close();
  store.kept.delete(`Notorious/vault/${id}`);
  const core = await startCore(root, state, store.port);
  return { core, folder, id, key };
}

Deno.test("unlock: a locked vault shows as locked, and the key copied from another device opens it", async () => {
  await withCore(async (_unused, root, store) => {
    const { core, folder, id, key } = await lockedVault(root, store);
    try {
      const refused = await assertRejects(() => core.openVault(folder), InvalidOperationError);
      assert(refused.message.includes("does not have its key"), refused.message);
      assertEquals((await core.snapshot()).recent[0]?.status, "locked");
      assertEquals((await core.snapshot()).vault, null);
      await core.runCommand("app.vault.unlock", { vault: id, key });
      assertEquals((await core.snapshot()).vault?.id, id);
      assertEquals(store.kept.get(`Notorious/vault/${id}`), key);
      assertEquals((await core.snapshot()).recent[0]?.status, null);
      assert((await namesOf(core)).includes("Plans"));
    } finally {
      await core.close();
    }
  });
});

Deno.test("unlock: a wrong key is refused by name, nothing is kept and the vault stays locked", async () => {
  await withCore(async (_unused, root, store) => {
    const { core, folder, id } = await lockedVault(root, store);
    try {
      await assertRejects(() => core.openVault(folder), InvalidOperationError);
      const wrong = newKeyText();
      const refused = await assertRejects(
        () => core.runCommand("app.vault.unlock", { vault: id, key: wrong }),
        InvalidOperationError,
      );
      assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
      assert(refused.message.includes("does not open this vault"), refused.message);
      assertFalse(refused.message.includes(wrong));
      assertEquals(store.kept.get(`Notorious/vault/${id}`), undefined);
      assertEquals((await core.snapshot()).recent[0]?.status, "locked");
    } finally {
      await core.close();
    }
  });
});

Deno.test("unlock: hostile: key text that is not a key, a vault that is not known and a vault that needs no key are each refused", async () => {
  await withCore(async (_unused, root, store) => {
    const { core, id } = await lockedVault(root, store);
    try {
      const hostile = [
        "",
        "short",
        "a".repeat(42),
        "a".repeat(44),
        "!".repeat(43),
        `${"a".repeat(42)}а`, // a Cyrillic look-alike for the last letter
        "a".repeat(40) + "\u0000\u0000\u0000",
        ...PROTOTYPE_WORDS,
      ];
      for (const key of hostile) {
        await assertRejects(
          () => core.runCommand("app.vault.unlock", { vault: id, key }),
          Error,
          undefined,
          `key ${JSON.stringify(key).slice(0, 30)}`,
        );
      }
      await assertRejects(() =>
        core.runCommand("app.vault.unlock", { vault: "../x", key: newKeyText() })
      );
      await assertRejects(
        () =>
          core.runCommand("app.vault.unlock", {
            vault: "01JB8Q00000000000000000ZZZ",
            key: newKeyText(),
          }),
        Error,
      );
      assertEquals([...store.kept.keys()], []);
      // A plain vault needs no key and is never given one.
      const plain = await core.createVault("Plain", join(root, "Documents"));
      const plainId = plain.vault?.id ?? "";
      await assertRejects(
        () => core.runCommand("app.vault.unlock", { vault: plainId, key: newKeyText() }),
        InvalidOperationError,
      );
      assertEquals(store.kept.get(`Notorious/vault/${plainId}`), undefined);
    } finally {
      await core.close();
    }
  });
});
