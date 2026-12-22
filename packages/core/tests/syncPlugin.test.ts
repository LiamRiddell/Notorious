/**
 * @module
 * The Sync switch in Labs (ADR-0383): with the sync plugin off, a vault whose backends this device
 * kept opens and is edited exactly as one with none, and nothing is reached: no sync starts, no
 * backend is probed and no storage command runs. The backends stay kept, so turning the plugin on
 * starts each open vault's syncs once, turning it off stops them, and turning it on again starts
 * them once more, never twice. Hostile: a switch flipped many times in a row leaves exactly one
 * sync running, and the switch never starts a sync once the core has closed. Sync is held back for
 * the alpha (ADR-0424), so these cores open it with the developer switch (ADR-0403), as a
 * development run does, until its release ships it.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { eventually, present } from "#test-kit";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import type { StorageProbe, StorageProbeOutcome } from "@notorious/protocol";
import { AppCore } from "../src/appCore.ts";
import { type AppCoreOptions } from "../src/appCoreOptions.ts";
import type { StorageProber } from "../src/storageProbePort.ts";
import type { SyncPort, SyncStartRequest } from "../src/storageSync.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";

const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: "wJalrXUtnFEMI-SECRETKEY",
} as const;

/**
 * Everything the host is asked to reach, recorded: each sync started and stopped, and each probe.
 */
function recordingHost() {
  const started: SyncStartRequest[] = [];
  const stopped: string[] = [];
  const probed: StorageProbe[] = [];
  const syncs: SyncPort = {
    available: true,
    start: (request) => {
      started.push(request);
      return Promise.resolve();
    },
    stop: (backend) => {
      stopped.push(backend);
      return Promise.resolve();
    },
  };
  const prober: StorageProber = {
    available: true,
    probe: (probe: StorageProbe): Promise<StorageProbeOutcome> => {
      probed.push(probe);
      return Promise.resolve({ ok: true, state: null, reason: null });
    },
  };
  return { started, stopped, probed, syncs, prober };
}

/**
 * The core options over one device's state, its secrets and the recording host, with the
 * developer switch that opens the held sync plugin.
 */
function deviceOptions(root: string, host: ReturnType<typeof recordingHost>) {
  const options: AppCoreOptions = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: root,
    secrets: standInSecrets().port,
    syncs: host.syncs,
    storageProber: host.prober,
    pluginCommands: [SYNC_STAND_INS],
    pluginDefaults: "public",
    unreleasedPlugins: true,
  };
  return options;
}

/**
 * A vault in `root` with one backend added while the plugin was on, then the plugin turned off;
 * the core stays open for `body`.
 */
async function withKeptBackend(
  body: (core: AppCore, host: ReturnType<typeof recordingHost>, vault: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-sync-switch-" }));
  const host = recordingHost();
  const core = await AppCore.start(deviceOptions(root, host), () => newId());
  try {
    await core.runCommand("app.plugin.set", { name: "sync", value: "on" });
    await core.createVault("Plans", root);
    await core.runCommand("app.storage.add", S3);
    assertEquals(host.started.length, 1, "on, the backend syncs");
    await core.runCommand("app.plugin.set", { name: "sync", value: "off" });
    await body(core, host, present((await core.snapshot()).vault).path);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Waits for the syncs the switch asked for: they start on a later turn than the switch.
 */
async function settled(core: AppCore): Promise<void> {
  await core.snapshot();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Waits for the syncs the switch asked for to stop changing with `running` of them going. They
 * start and stop on a later turn than the switch, and a count read at once can be an earlier
 * one, so the test waits for what it needs to see, never one turn of the thread (#2977,
 * ADR-0315): the counts have held for a poll and the running syncs are the ones expected.
 */
async function syncsSettled(host: ReturnType<typeof recordingHost>, running: number) {
  let last = "";
  await eventually(
    () => {
      const now = `${host.started.length}/${host.stopped.length}`;
      const steady = now === last;
      last = now;
      return steady && host.started.length - host.stopped.length === running;
    },
    `${running} sync running and the counts steady`,
    30_000,
    25,
  );
}

Deno.test("sync switch: off, the vault works as before and nothing is reached", async () => {
  await withKeptBackend(async (core, host) => {
    await syncsSettled(host, 0);
    assertEquals(host.stopped.length, 1, "turning it off stopped the sync");
    const reached = { started: host.started.length, probed: host.probed.length };
    // The local vault works as it does with no backend: a board is made, edited and read back.
    const project = await core.runCommand("vault.project.create", { name: "Plans" });
    const parent = String(ownField(project, "created"));
    const made = await core.runCommand("vault.board.create", { name: "Launch", parent });
    const created = String(ownField(made, "created"));
    const entry = (await core.snapshot()).entries.find((one) => one.id === created);
    const board = present(entry?.documentId ?? undefined, "the board's document");
    const note = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180 };
    const ran = await core.run(
      board,
      [{ command: "board.block.add", input: { block: note } }],
      null,
    );
    assert(ran.ok, JSON.stringify(ran));
    // The board batches its writes, so the note is read once it has landed.
    await eventually(
      async () => (await core.openBoard(board)).blocks.some((block) => block.id === "n1"),
      "the note on the board",
    );
    // No storage command runs while the plugin is off, so nothing is probed or started.
    const backend = present((await core.snapshot()).storage?.backends[0]).id;
    await assertRejects(() => core.runCommand("app.storage.test", { backend }));
    await assertRejects(() => core.runCommand("app.storage.add", S3));
    await settled(core);
    assertEquals(
      { started: host.started.length, probed: host.probed.length },
      reached,
      "off, nothing reaches a backend",
    );
    // The backend is still kept, for when the plugin is on again.
    assertEquals((await core.snapshot()).storage?.backends.length, 1);
  });
});

Deno.test("sync switch: on again resumes each open vault's sync once, off stops it, and on once more", async () => {
  await withKeptBackend(async (core, host, folder) => {
    await core.runCommand("app.plugin.set", { name: "sync", value: "on" });
    await syncsSettled(host, 1);
    assertEquals(host.started.length, 2, "turned on, the sync started again");
    const resumed = present(host.started[1]);
    const first = present(host.started[0]);
    assertEquals([resumed.vault, resumed.backend, resumed.folder], [
      first.vault,
      first.backend,
      folder,
    ]);
    assertEquals(resumed.key, first.key, "the same sync key, so the files seal alike");
    await core.runCommand("app.plugin.set", { name: "sync", value: "off" });
    await syncsSettled(host, 0);
    assertEquals(host.stopped.length, 2);
    await core.runCommand("app.plugin.set", { name: "sync", value: "on" });
    await syncsSettled(host, 1);
    assertEquals(host.started.length, 3);
  });
});

Deno.test("sync switch: hostile: flipped many times, one sync runs, and none after the core closes", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-sync-flips-" }));
  const host = recordingHost();
  const core = await AppCore.start(deviceOptions(root, host), () => newId());
  try {
    await core.runCommand("app.plugin.set", { name: "sync", value: "on" });
    await core.createVault("Plans", root);
    await core.runCommand("app.storage.add", S3);
    for (let flip = 0; flip < 9; flip += 1) {
      await core.runCommand("app.plugin.set", {
        name: "sync",
        value: flip % 2 === 0 ? "off" : "on",
      });
    }
    // Nine flips from on end off; every start was matched by a stop.
    await syncsSettled(host, 0);
    assertEquals(host.started.length, host.stopped.length);
    await core.runCommand("app.plugin.set", { name: "sync", value: "on" });
    await syncsSettled(host, 1);
    assertEquals(host.started.length - host.stopped.length, 1, "exactly one sync runs");
  } finally {
    await core.close();
  }
  const started = host.started.length;
  assertEquals(host.started.length, host.stopped.length, "closing stopped it");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(host.started.length, started);
  await Deno.remove(root, { recursive: true });
});
