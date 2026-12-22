/**
 * @module
 * The core's side of vault format 3 (ADR-0404 §1, ADR-0408 §2, #1663): each vault's format and
 * encryption are remembered in app state, and a vault file that lost its `encryption` or went down
 * a format is refused by name before its worker starts; a vault of format 1 or 2 is refused in
 * calm words with nothing written; and a vault a newer Notorious wrote opens read-only, every board
 * refused to the person and to agents with the update words, with no crash journal kept for it.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, EVENTUALLY_LIMIT_MS, PROTOTYPE_WORDS } from "#test-kit";
import { InvalidOperationError } from "@notorious/validation/errors";
import { MANIFEST_FILE, MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { READ_ONLY_MESSAGES } from "../src/boardReadOnly.ts";
import {
  checkRemembered,
  isNewerVault,
  rememberEncrypted,
  type VaultFileFacts,
} from "../src/vaultFiles.ts";
import { VaultRefusal } from "../src/vaultThread.ts";
import { recordOf } from "../testing.ts";

const ID = "01JB8Q6Z3V4K5M6N7P8Q9R0S1T";

/**
 * A record of the vault ID as this device keeps it.
 */
function record(fields: { format?: number; encrypted?: boolean }) {
  return { id: ID, path: "C:\\Vaults\\Trip", name: "Trip", lastOpened: "2026-11-19", ...fields };
}

/**
 * The problem `checkRemembered` refuses `found` with against `kept`, or null when it lets it by.
 */
async function refusalOf(
  kept: ReturnType<typeof record> | null,
  found: VaultFileFacts | null,
): Promise<string | null> {
  const state = new MemoryAppState();
  if (kept !== null) await state.putVault(kept);
  try {
    await checkRemembered(state, found);
    return null;
  } catch (error) {
    if (error instanceof VaultRefusal) return error.problem;
    throw error;
  }
}

Deno.test("remembered manifest: a vault once encrypted that now names no encryption, or went down a format, is refused", async () => {
  const plain = { id: ID, encrypted: false, format: 3 };
  assertEquals(await refusalOf(record({ encrypted: true, format: 3 }), plain), "manifest_changed");
  assertEquals(await refusalOf(record({ format: 4 }), plain), "manifest_changed");
  // What agrees, or was never remembered, passes: the vault worker still reads it in full.
  assertEquals(
    await refusalOf(record({ encrypted: true, format: 3 }), { ...plain, encrypted: true }),
    null,
  );
  assertEquals(await refusalOf(record({ encrypted: false, format: 3 }), plain), null);
  assertEquals(await refusalOf(record({ format: 3 }), { ...plain, format: 4 }), null);
  assertEquals(await refusalOf(record({}), plain), null);
  assertEquals(await refusalOf(null, plain), null);
  assertEquals(await refusalOf(record({ encrypted: true }), null), null);
  // A format that did not read is the worker's to refuse, never compared here.
  assertEquals(await refusalOf(record({ format: 3 }), { ...plain, format: null }), null);
  // Another id is another vault: no record speaks for it.
  assertEquals(
    await refusalOf(record({ encrypted: true }), { ...plain, id: "01JB8Q00000000000000000VAU" }),
    null,
  );
});

Deno.test("remembered manifest: hostile app state never stands in for a record", async () => {
  const state = new MemoryAppState();
  for (const word of PROTOTYPE_WORDS) {
    await assertRejects(() => state.putVault({ ...record({}), format: Number.NaN, name: word }));
    await assertRejects(() => state.putVault({ ...record({}), format: 0 }));
  }
  assertEquals(await state.listVaults(), []);
  // A newer format is told by its number alone.
  assertEquals(isNewerVault({ id: ID, encrypted: false, format: 4 }), true);
  assertEquals(isNewerVault({ id: ID, encrypted: false, format: 3 }), false);
  assertEquals(isNewerVault({ id: ID, encrypted: false, format: null }), false);
  assertEquals(isNewerVault(null), false);
  // A conversion that finished is remembered, and nothing is invented for an unknown vault.
  await state.putVault(record({ format: 3, encrypted: false }));
  await rememberEncrypted(state, ID);
  assertEquals((await state.getVault(ID))?.encrypted, true);
  await rememberEncrypted(state, "01JB8Q00000000000000000VAU");
  assertEquals((await state.listVaults()).length, 1);
});

/**
 * A core over `appState` with a crash journal, closed after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
  }, () => newId());
  try {
    await run(core);
  } finally {
    await core.close().catch(() => {});
  }
}

/**
 * A vault made through a core, holding one board; `run` gets the app state, the folder, the board
 * and the root folder, with the core closed again.
 */
async function withMadeVault(
  run: (appState: MemoryAppState, path: string, board: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-remembered-" }));
  const appState = new MemoryAppState();
  try {
    let path = "";
    let board = "";
    await withCore(appState, root, async (core) => {
      const made = await core.runCommand("app.vault.create", { name: "Trip", location: root });
      path = String(recordOf(recordOf(made)["vault"])["path"]);
      board = String(recordOf(await runBoardCommand(core, { name: "Plan" }))["board"]);
    });
    await run(appState, path, board, root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Writes `change` over the vault's manifest, as someone with the folder could.
 */
async function forgeManifest(path: string, change: Record<string, unknown>): Promise<void> {
  const file = join(path, MANIFEST_FILE);
  const manifest: unknown = JSON.parse(await Deno.readTextFile(file));
  await Deno.writeTextFile(file, JSON.stringify({ ...Object(manifest), ...change }));
}

Deno.test("remembered manifest: the record keeps the format and encryption the vault opened with", async () => {
  await withMadeVault(async (appState) => {
    const [kept] = await appState.listVaults();
    assertEquals([kept?.format, kept?.encrypted], [3, false]);
  });
});

Deno.test("format 2: a vault of an earlier format is refused in calm words, with nothing written", async () => {
  await withMadeVault(async (appState, path, _board, root) => {
    await forgeManifest(path, { format: 2 });
    await Deno.remove(join(root, "journal"), { recursive: true }).catch(() => {});
    await withCore(appState, root, async (core) => {
      // This device opened it at format 3, so the lower number is a changed manifest.
      const changed = await assertRejects(() => core.openVault(path), InvalidOperationError);
      assert(changed.message.startsWith("Your files are safe and unchanged."), changed.message);
      assert(changed.message.includes("was changed since it was written"), changed.message);
      // A device that never opened it is told it is from an earlier version.
      const [kept] = await appState.listVaults();
      await appState.forgetVault(kept?.id ?? "");
      const older = await assertRejects(() => core.openVault(path), InvalidOperationError);
      assert(older.message.startsWith("Your files are safe and unchanged."), older.message);
      assert(older.message.includes("earlier version"), older.message);
      assertEquals((await core.snapshot()).vault, null);
    });
    assertFalse(await Deno.stat(join(root, "journal")).then(() => true, () => false));
  });
});

Deno.test("format 4: a vault a newer Notorious wrote opens read-only, with the update words for the person and agents", async () => {
  await withMadeVault(async (appState, path, board, root) => {
    await forgeManifest(path, { format: 4 });
    await Deno.remove(join(root, "journal"), { recursive: true }).catch(() => {});
    await withCore(appState, root, async (core) => {
      const opened = await core.openVault(path);
      assert(opened.vault !== null);
      await core.openBoard(board);
      const shut = () => core.readOnlyReason(board) === "newer_vault";
      assert(await eventually(shut, "the vault is read-only", EVENTUALLY_LIMIT_MS, 50));
      assert(READ_ONLY_MESSAGES.newer_vault.startsWith("Update Notorious to open this vault"));
      // The format went up, which is the update's to settle, never a refusal; its record keeps 4.
      assertEquals((await appState.listVaults())[0]?.format, 4);
    });
    // No crash journal was kept for a vault this build only reads.
    assertFalse(await Deno.stat(join(root, "journal")).then(() => true, () => false));
  });
});
