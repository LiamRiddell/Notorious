import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry, VALUE_EDGES } from "#test-kit";
import {
  appDataFolder,
  type AppState,
  AppStateError,
  checkVaultRecord,
  KvAppState,
  MemoryAppState,
  readVaultRecord,
  type VaultRecord,
} from "../module.ts";

const RECORD: VaultRecord = {
  id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1T",
  path: "/home/a/vault",
  name: "Work",
  lastOpened: "2026-10-04T12:00:00.000Z",
};

async function bothStores(run: (state: AppState) => Promise<void>): Promise<void> {
  await run(new MemoryAppState());
  const folder = await Deno.makeTempDir();
  const kv = await KvAppState.open(folder);
  try {
    await run(kv);
  } finally {
    kv.close();
    await removeWithRetry(folder);
  }
}

Deno.test("both app state stores keep vaults newest first and settings by key", async () => {
  await bothStores(async (state) => {
    await state.putVault(RECORD);
    await state.putVault({
      ...RECORD,
      id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1V",
      lastOpened: "2026-10-05T00:00:00.000Z",
    });
    assertEquals((await state.listVaults()).map((record) => record.id.at(-1)), ["V", "T"]);
    assertEquals(await state.getVault(RECORD.id), RECORD);
    await state.forgetVault(RECORD.id);
    assertEquals(await state.getVault(RECORD.id), undefined);
    await state.setSetting("appearance.theme", "dark");
    assertEquals(await state.getSetting("appearance.theme"), "dark");
    assertEquals(await state.getSetting("never.set"), undefined);
  });
});

Deno.test("both stores refuse a bad record and a bad setting key, and leave the prototype alone", async () => {
  await bothStores(async (state) => {
    // Each record breaks exactly one field's rule.
    for (
      const bad of [
        { ...RECORD, id: "nope" },
        { ...RECORD, path: "" },
        { ...RECORD, path: "a\0b" },
        { ...RECORD, name: "x".repeat(201) },
        { ...RECORD, lastOpened: "never" },
      ]
    ) {
      await assertRejects(() => state.putVault(bad), AppStateError);
    }
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        assertEquals(await state.getVault(word), undefined, word);
        if (word.startsWith("_")) {
          await assertRejects(() => state.setSetting(word, 1), AppStateError);
          continue;
        }
        assertEquals(await state.getSetting(word), undefined, word);
        await state.setSetting(word, word);
        assertEquals(await state.getSetting(word), word);
      }
    });
  });
});

Deno.test("the KV store ignores records someone else changed on disk", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const kv = await Deno.openKv(join(folder, "state.kv"));
    await kv.set(["vaults", "x"], { id: "x", path: "/", name: "n", lastOpened: "2026" });
    await kv.set(["vaults", RECORD.id], RECORD);
    await kv.set(["vaults", "y"], "a string");
    kv.close();
    const state = await KvAppState.open(folder);
    assertEquals(await state.listVaults(), [RECORD]);
    assertEquals(await state.getVault("y"), undefined);
    state.close();
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("readVaultRecord accepts a good record only and drops extra fields", () => {
  assertEquals(readVaultRecord({ ...RECORD, extra: 1 }), RECORD);
  for (const value of VALUE_EDGES) assertEquals(readVaultRecord(value), undefined);
});

Deno.test("appDataFolder follows each platform's convention", () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];
  assertEquals(
    appDataFolder("darwin", env({ HOME: "/Users/a" })),
    "/Users/a/Library/Application Support/Notorious",
  );
  assertEquals(
    appDataFolder("windows", env({ APPDATA: "C:\\Users\\a\\AppData\\Roaming\\" })),
    "C:\\Users\\a\\AppData\\Roaming\\Notorious",
  );
  assertEquals(appDataFolder("linux", env({ HOME: "/home/a" })), "/home/a/.local/share/notorious");
  assertEquals(
    appDataFolder("linux", env({ HOME: "/home/a", XDG_DATA_HOME: "/data/" })),
    "/data/notorious",
  );
});

Deno.test("appDataFolder refuses a missing or relative home rather than writing into the working folder", () => {
  const env = (vars: Record<string, string>) => (name: string) => vars[name];
  assertThrows(() => appDataFolder("darwin", env({})), AppStateError);
  assertThrows(() => appDataFolder("linux", env({ HOME: "relative" })), AppStateError);
  assertThrows(() => appDataFolder("windows", env({ APPDATA: "..\\x" })), AppStateError);
  assertEquals(
    appDataFolder("linux", env({ HOME: "/h", XDG_DATA_HOME: "rel" })),
    "/h/.local/share/notorious",
  );
  assert(appDataFolder("linux", env({ HOME: "/" })).startsWith("/"));
});

Deno.test("a refused record names the field at fault", () => {
  const cases: [VaultRecord, string][] = [
    [{ ...RECORD, id: "nope" }, "vault record.id: must be a vault id"],
    [{ ...RECORD, path: "" }, "vault record.path: must be at least 1 character"],
    [{ ...RECORD, path: "a\0b" }, "vault record.path: must not hold a null character"],
    [{ ...RECORD, path: "x".repeat(4_097) }, "vault record.path: must be at most 4096 characters"],
    [{ ...RECORD, name: "x".repeat(201) }, "vault record.name: must be at most 200 characters"],
    [{ ...RECORD, name: "broken \uD800" }, "vault record.name: holds a broken character"],
    [{ ...RECORD, lastOpened: "never" }, "vault record.lastOpened: must be a date"],
    [{ ...RECORD, lastOpened: "2026".repeat(30) }, "vault record.lastOpened: must be at most"],
  ];
  for (const [record, message] of cases) {
    assertThrows(() => checkVaultRecord(record), AppStateError, message);
  }
  // Boundaries: a name of exactly 200 characters and an empty name are kept.
  checkVaultRecord({ ...RECORD, name: "x".repeat(200) });
  checkVaultRecord({ ...RECORD, name: "" });
});

Deno.test("readVaultRecord: hostile: an inherited or smuggled record is never read", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(readVaultRecord(Object.create(RECORD)), undefined);
    const smuggled = JSON.parse(`{"__proto__":${JSON.stringify(RECORD)}}`);
    assertEquals(readVaultRecord(smuggled), undefined);
    assertEquals(readVaultRecord({ ...RECORD, id: "__proto__" }), undefined);
  });
});

Deno.test("KvAppState: closing twice does nothing, and the folder can be removed after", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-appstate-close-" });
  try {
    const state = await KvAppState.open(folder);
    await state.setSetting("theme", "dark");
    state.close();
    state.close();
    const again = await KvAppState.open(folder);
    assertEquals(await again.getSetting("theme"), "dark");
    again.close();
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("both stores drop the settings under a prefix and no other", async () => {
  await bothStores(async (state) => {
    const kept = ["lastLooked.va", "lastLooked.vab.b1", "lastLooked.v.b1", "boardCamera.b1"];
    const dropped = ["lastLooked.va.b1", "lastLooked.va.b2", "lastLooked.va.b1.deeper"];
    for (const key of [...kept, ...dropped]) await state.setSetting(key, key);
    await state.dropSettings("lastLooked.va");
    for (const key of kept) assertEquals(await state.getSetting(key), key);
    for (const key of dropped) assertEquals(await state.getSetting(key), undefined);
    // Dropping what is not there is no error.
    await state.dropSettings("lastLooked.va");
  });
});

Deno.test("both stores: hostile: a prefix that is no setting key drops nothing", async () => {
  await bothStores(async (state) => {
    await state.setSetting("lastLooked.va.b1", "kept");
    for (const prefix of ["", ".", "lastLooked.", "last looked", "a/b", "x".repeat(101)]) {
      await assertRejects(() => state.dropSettings(prefix), AppStateError);
    }
    assertEquals(await state.getSetting("lastLooked.va.b1"), "kept");
  });
});
