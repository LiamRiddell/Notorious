import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { createText, readText } from "@notorious/storage";
import { join } from "@std/path";
import { VALUE_EDGES } from "#test-kit";
import {
  createVault,
  ID_PATTERN,
  KvAppState,
  MANIFEST_FILE,
  openVault,
  parseManifest,
  VAULT_FORMAT_VERSION,
  VaultError,
} from "../module.ts";

async function withTemporaryFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-vault-" }));
  try {
    await run(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("createVault writes the manifest and the top folders, and openVault reads them back", async () => {
  await withTemporaryFolder(async (root) => {
    const made = await createVault(join(root, "My vault"), new Date("2026-10-04T12:00:00Z"));
    assert(ID_PATTERN.test(made.manifest.id));
    // Every new vault, plain or encrypted, is written in format 3 (ADR-0404 section 1).
    assertEquals(made.manifest.format, 3);
    assertEquals(VAULT_FORMAT_VERSION, 3);
    assertEquals((await made.storage.list("")).map((entry) => entry.name), [
      "blobs",
      "docs",
      MANIFEST_FILE,
      "tree",
    ]);
    const opened = await openVault(join(root, "My vault"));
    assertEquals(opened.manifest, made.manifest);
  });
});

Deno.test("createVault uses an existing empty folder and refuses one with files in it", async () => {
  await withTemporaryFolder(async (root) => {
    await Deno.mkdir(join(root, "empty"));
    await createVault(join(root, "empty"));
    await Deno.mkdir(join(root, "busy"));
    await Deno.writeTextFile(join(root, "busy", "taxes.pdf"), "");
    const error = await assertRejects(() => createVault(join(root, "busy")), VaultError);
    assertEquals(error.problem, "folder_not_empty");
    assertEquals([...Deno.readDirSync(join(root, "busy"))].map((entry) => entry.name), [
      "taxes.pdf",
    ]);
  });
});

Deno.test("openVault refuses a folder that is not a vault", async () => {
  await withTemporaryFolder(async (root) => {
    assertEquals((await assertRejects(() => openVault(root), VaultError)).problem, "not_a_vault");
  });
});

Deno.test("openVault refuses a manifest that is a link out of the vault", async () => {
  await withTemporaryFolder(async (root) => {
    await Deno.mkdir(join(root, "v"));
    await Deno.writeTextFile(
      join(root, "elsewhere.json"),
      JSON.stringify({ format: 3, id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1T", createdAt: "2026-10-04" }),
    );
    await Deno.symlink(join(root, "elsewhere.json"), join(root, "v", MANIFEST_FILE));
    assertEquals(
      (await assertRejects(() => openVault(join(root, "v")), VaultError)).problem,
      "bad_manifest",
    );
  });
});

Deno.test("parseManifest names what is wrong, and a newer format is refused politely", () => {
  const good = {
    format: 3,
    id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1T",
    createdAt: "2026-10-04T12:00:00.000Z",
  };
  // Start from a good manifest and break one field at a time.
  assertEquals(parseManifest(JSON.stringify(good)), {
    ...good,
    encryption: null,
    ledger: null,
    mac: null,
  });
  assertEquals(
    assertThrows(
      () => parseManifest(JSON.stringify({ ...good, format: VAULT_FORMAT_VERSION + 1 })),
      VaultError,
    ).problem,
    "newer_format",
  );
  for (
    const bad of [{ ...good, format: 0 }, { ...good, format: 1.5 }, { ...good, id: "../x" }, {
      ...good,
      createdAt: "soon",
    }]
  ) {
    assertEquals(
      assertThrows(() => parseManifest(JSON.stringify(bad)), VaultError).problem,
      "bad_manifest",
    );
  }
  assertEquals(assertThrows(() => parseManifest("{"), VaultError).problem, "bad_manifest");
  for (const value of VALUE_EDGES) {
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch {
      continue;
    }
    if (text !== undefined) assertThrows(() => parseManifest(text), VaultError);
  }
});

Deno.test("deleting the app data folder loses only preferences: the vault opens again from its folder", async () => {
  await withTemporaryFolder(async (root) => {
    // Remember a vault and a preference, then delete the app data folder they live in.
    const appData = join(root, "app data");
    const state = await KvAppState.open(appData);
    const vault = await createVault(join(root, "vault"));
    await createText(vault.storage, "docs/01JB8Q6Z3V4K5M6N7P8Q9R0S1T/doc.json", '{"type":"board"}');
    await state.putVault({
      id: vault.manifest.id,
      path: join(root, "vault"),
      name: "vault",
      lastOpened: new Date().toISOString(),
    });
    await state.setSetting("appearance.theme", "dark");
    state.close();

    await Deno.remove(appData, { recursive: true });

    const fresh = await KvAppState.open(appData);
    assertEquals(await fresh.listVaults(), []);
    assertEquals(await fresh.getSetting("appearance.theme"), undefined);
    const reopened = await openVault(join(root, "vault"));
    assertEquals(reopened.manifest.id, vault.manifest.id);
    assertEquals(
      await readText(reopened.storage, "docs/01JB8Q6Z3V4K5M6N7P8Q9R0S1T/doc.json"),
      '{"type":"board"}',
    );
    fresh.close();
  });
});

Deno.test("parseManifest: a refusal names the field at fault", () => {
  const good = { format: 3, id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1T", createdAt: "2026-10-04" };
  const cases: [unknown, string][] = [
    [{ ...good, format: 0 }, "notorious.json.format: must be a positive whole number"],
    [{ ...good, id: "../x" }, "notorious.json.id: must be a vault id"],
    [{ ...good, createdAt: "soon" }, "notorious.json.createdAt: must be a date"],
    [{ format: 3, id: good.id }, 'notorious.json: missing field "createdAt"'],
    [[good], "notorious.json: must be a plain object"],
  ];
  for (const [value, message] of cases) {
    assertEquals(
      assertThrows(() => parseManifest(JSON.stringify(value)), VaultError).message,
      message,
    );
  }
  // A newer format is refused as newer even when its other fields changed shape.
  const newer = assertThrows(() => parseManifest('{"format":4,"vault":{"id":1}}'), VaultError);
  assertEquals(newer.problem, "newer_format");
  // Fields a newer build adds are left unread.
  assertEquals(parseManifest(JSON.stringify({ ...good, later: true })), {
    ...good,
    encryption: null,
    ledger: null,
    mac: null,
  });
});
