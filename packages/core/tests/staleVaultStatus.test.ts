/**
 * @module
 * A recent vault's row never shows a status an earlier build judged (#2044 follow-up): the app
 * state keeps each status with the vault format it was judged by, and one kept by an earlier build
 * is dropped. A vault of an earlier format that an earlier build called damaged shows no status
 * until it is tried, and from then on reads as made by an earlier version, never as damaged.
 * Hostile: a status with no format, another format, two formats, an unknown name and a prototype
 * name.
 */
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { AppCore } from "../src/appCore.ts";
import { statusKey } from "../src/vaultStatus.ts";
import { keptStatus, readKeptStatus } from "../src/keptVaultStatus.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, command, openVaultOf, send, snapshotOf } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

const FORMAT = FORMAT_VERSIONS.vault;

Deno.test("kept status: this build's status reads back, and one an earlier build kept is dropped", () => {
  for (const status of ["missing", "newer", "older", "damaged", "locked"] as const) {
    assertEquals(readKeptStatus(keptStatus(status)), status);
  }
  // What an earlier build kept: the bare word, or the word with an earlier format.
  assertEquals(readKeptStatus("damaged"), null);
  assertEquals(readKeptStatus(`damaged@${FORMAT - 1}`), null);
  assertEquals(readKeptStatus(`damaged@${FORMAT + 1}`), null);
  for (
    const hostile of [
      `older@${FORMAT}@${FORMAT}`,
      `broken@${FORMAT}`,
      `__proto__@${FORMAT}`,
      `constructor@${FORMAT}`,
      "",
      null,
      3,
      { status: "older" },
    ]
  ) {
    assertEquals(readKeptStatus(hostile), null, JSON.stringify(hostile));
  }
});

Deno.test("kept status: an earlier format's vault an earlier build called damaged reads as older once tried", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-status-" });
  const appState = new MemoryAppState();
  const core = await AppCore.start(
    { ...STICKY_CORE, appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const old = openVaultOf(
      await ask(
        bridge,
        command("app.vault.create", { name: "Old", location: join(root, "Documents") }),
      ),
    );
    // Another vault opens, letting the first go; the first is one an earlier build made: format 1
    // with no ledger.
    await ask(
      bridge,
      command("app.vault.create", { name: "Current", location: join(root, "Documents") }),
    );
    await Deno.writeTextFile(
      join(old.path, "notorious.json"),
      JSON.stringify({ format: 1, id: old.id, createdAt: new Date().toISOString() }),
    );
    // This device's record of it is the earlier build's: opened at format 1.
    const record = await appState.getVault(old.id);
    assert(record !== undefined);
    await appState.putVault({ ...record, format: 1 });
    // The earlier build tried it and kept the word it had then.
    await appState.setSetting(statusKey(old.id), "damaged");
    const shown = async () =>
      snapshotOf(await ask(bridge, { type: "app.state" })).recent.find((vault) =>
        vault.id === old.id
      )?.status;
    assertEquals(await shown(), null, "a status an earlier build judged is not shown");
    // Tried in this build, it is refused as made by an earlier version, and its row says so.
    const refused = await send(bridge, command("app.vault.open", { path: old.path }));
    assert(!refused.ok);
    assertEquals(await shown(), "older");
    assertEquals(await appState.getSetting(statusKey(old.id)), `older@${FORMAT}`);
  } finally {
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
});
