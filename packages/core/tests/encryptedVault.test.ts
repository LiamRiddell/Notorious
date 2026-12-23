/**
 * @module
 * The core opens an encrypted vault with the key from the key store (#1483, ADR-0339): the key goes
 * to the vault worker in its one start message, a vault whose key is missing, wrong or out of reach
 * is refused in calm words that say the files are safe, and a failing key store is a fault the core
 * logs and answers, never a vault opened as empty. Nothing in a refusal repeats a key.
 */
import { vaultForCore } from "#vault-devices";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64Url } from "@std/encoding";
import { MemoryAppState, newId } from "@notorious/vault";
import { InvalidOperationError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { vaultFileIn } from "../src/vaultFiles.ts";
import { NO_SECRETS } from "../src/secretPort.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { removeWithRetry } from "#test-kit";

/**
 * The 32 random bytes of a new vault key.
 */
function newKeyBytes(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(32));
}

/**
 * A core whose key store is `secrets`, over a folder it may use, closed after `run`.
 */
async function withCore(
  secrets: Parameters<typeof AppCore.start>[0]["secrets"],
  run: (core: AppCore, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-encrypted-core-" }));
  appState = new MemoryAppState();
  const core = await AppCore.start(
    {
      appState,
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      journalFolder: join(root, "journal"),
      ...(secrets === undefined ? {} : { secrets }),
    },
    () => newId(),
  );
  try {
    await run(core, root);
  } finally {
    await core.close().catch(() => {});
    await removeWithRetry(root);
  }
}

/**
 * The app state of the core the test runs, so a vault made by hand is made as its device.
 */
let appState = new MemoryAppState();

/**
 * Makes an encrypted vault in `root` as the core's device and answers its folder, id and key.
 */
async function encryptedVault(root: string) {
  const key = newKeyBytes();
  const folder = join(root, "Documents", "Secret");
  await Deno.mkdir(join(root, "Documents"), { recursive: true });
  const { manifest } = await vaultForCore(appState, folder, key);
  return { folder, id: manifest.id, key };
}

/**
 * The files of a folder with their sizes, to show a refusal wrote nothing.
 */
async function listing(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    const details = await Deno.stat(join(folder, entry.name));
    found.push(`${entry.name}:${entry.isDirectory ? "dir" : details.size}`);
  }
  return found.sort();
}

Deno.test("an encrypted vault opens with the key the key store holds for it", async () => {
  const store = standInSecrets();
  await withCore(store.port, async (core, root) => {
    const { folder, id, key } = await encryptedVault(root);
    store.kept.set(`Notorious/vault/${id}`, encodeBase64Url(key));
    const opened = await core.openVault(folder);
    assertEquals(opened.vault?.id, id);
    // The key was asked for once, by the vault's own name, and written nowhere.
    assertEquals(store.asked.filter((request) => request.startsWith("get")), [
      `get Notorious/vault/${id}`,
    ]);
    assertFalse(JSON.stringify(opened).includes(encodeBase64Url(key)));
  });
});

Deno.test("an encrypted vault with no key on this device is refused in calm words and left as it was", async () => {
  const store = standInSecrets();
  await withCore(store.port, async (core, root) => {
    const { folder } = await encryptedVault(root);
    const before = await listing(folder);
    const refused = await assertRejects(() => core.openVault(folder), InvalidOperationError);
    assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
    assert(refused.message.includes("does not have its key"), refused.message);
    assertEquals(await listing(folder), before);
    // Nothing was kept for the vault: it is not marked damaged, and no key was invented.
    assertEquals([...store.kept.keys()], []);
    assertEquals((await core.snapshot()).vault, null);
  });
});

Deno.test("an encrypted vault with another key is refused by name, and the wrong key is never echoed", async () => {
  const store = standInSecrets();
  await withCore(store.port, async (core, root) => {
    const { folder, id } = await encryptedVault(root);
    const wrong = encodeBase64Url(newKeyBytes());
    store.kept.set(`Notorious/vault/${id}`, wrong);
    const before = await listing(folder);
    const refused = await assertRejects(() => core.openVault(folder), InvalidOperationError);
    assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
    assert(refused.message.includes("does not open this vault"), refused.message);
    assertFalse(JSON.stringify(refused.message).includes(wrong));
    assertEquals(await listing(folder), before);
  });
});

Deno.test("fault injection: a key store that cannot be reached refuses the vault, and one that fails is logged and refused", async () => {
  // No key store on this computer at all.
  await withCore(NO_SECRETS, async (core, root) => {
    const { folder } = await encryptedVault(root);
    const refused = await assertRejects(() => core.openVault(folder), InvalidOperationError);
    assert(refused.message.includes("Windows Credential Manager"), refused.message);
    assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
  });
  // A key store that fails every request: Credential Manager stopped answering.
  const failing = standInSecrets({ fail: true });
  await withCore(failing.port, async (core, root) => {
    const { folder, id } = await encryptedVault(root);
    const before = await listing(folder);
    const refused = await assertRejects(() => core.openVault(folder), InvalidOperationError);
    assert(refused.message.includes("Windows Credential Manager"), refused.message);
    assertFalse(refused.message.includes(id), "the refusal names no id");
    assertEquals(await listing(folder), before);
  });
});

Deno.test("fault injection: a kept key that is no key is refused, and the vault opens once the right one is back", async () => {
  const store = standInSecrets();
  await withCore(store.port, async (core, root) => {
    const { folder, id, key } = await encryptedVault(root);
    for (const junk of ["short", "!".repeat(43), "a".repeat(43)]) {
      store.kept.set(`Notorious/vault/${id}`, junk);
      await assertRejects(() => core.openVault(folder), InvalidOperationError);
    }
    store.kept.set(`Notorious/vault/${id}`, encodeBase64Url(key));
    assertEquals((await core.openVault(folder)).vault?.id, id);
  });
});

Deno.test("a plain vault opens without asking the key store, even for a vault file that names no encryption", async () => {
  const store = standInSecrets();
  await withCore(store.port, async (core, root) => {
    await core.createVault("Plain", join(root, "Documents"));
    const folder = (await core.snapshot()).vault?.path ?? "";
    await core.openVault(folder);
    // Only this device's own key for the vault is kept there (ADR-0404), which the stand-in keeps
    // apart from what it counts.
    assertEquals(store.asked, []);
  });
});

Deno.test("vaultFileIn: the id and whether the vault is encrypted, read without trusting the file", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-vault-facts-" });
  const id = "01JB8Q00000000000000000VAT";
  const write = (value: string) => Deno.writeTextFile(join(root, "notorious.json"), value);
  try {
    assertEquals(await vaultFileIn(root), null, "no vault file");
    await write(JSON.stringify({ id, format: 3 }));
    assertEquals(await vaultFileIn(root), { id, encrypted: false, format: 3 });
    await write(JSON.stringify({ id, format: 3, encryption: { scheme: "x", keyCheck: "y" } }));
    assertEquals(await vaultFileIn(root), { id, encrypted: true, format: 3 });
    await write(JSON.stringify({ id, format: 4, encryption: null }));
    assertEquals(await vaultFileIn(root), { id, encrypted: false, format: 4 });
    // A format that is not a whole number from 1 reads as none; the worker refuses it by name.
    for (const format of ["3", 0, -1, 2.5, 1e300, null]) {
      await write(JSON.stringify({ id, format }));
      assertEquals((await vaultFileIn(root))?.format, null, String(format));
    }
    // An inherited field is no field of the file.
    await write(`{"id":"${id}","__proto__":{"encryption":{"scheme":"x"},"format":9}}`);
    assertEquals(await vaultFileIn(root), { id, encrypted: false, format: null });
    await write(JSON.stringify({ id: "../x", encryption: {} }));
    assertEquals(await vaultFileIn(root), null);
  } finally {
    await removeWithRetry(root);
  }
});
