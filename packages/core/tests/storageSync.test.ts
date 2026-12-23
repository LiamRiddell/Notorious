/**
 * @module
 * Keeping each open vault syncing to its backends (storageSync.ts, #1424, ADR-0333): the backends
 * of open vaults that are not paused sync, and no others; pausing, removing or closing the vault
 * stops a backend's sync, carrying on starts it again; the credentials and the sync key reach the
 * host in the start alone; each status the worker tells shows as the backend's, a late one never
 * undoing a pause; and a sync that cannot start says why. Through the core, opening a vault starts
 * its syncs and closing the core stops them.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { ArgumentError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { CREDENTIALS_MISSING, StorageBackends } from "../src/storageBackends.ts";
import { StorageSecrets } from "../src/storageSecrets.ts";
import { StorageSyncs, type SyncPort, type SyncStartRequest } from "../src/storageSync.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";

const VAULT = "01JB8Q00000000000000000VA1";
const OTHER = "01JB8Q00000000000000000VA2";
const SECRET = "wJalrXUtnFEMI-SECRETKEY";
const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: SECRET,
} as const;

/**
 * A sync port that records every start and stop, refusing a start with `refuse` when given.
 */
function recordingPort(refuse?: unknown) {
  const started: SyncStartRequest[] = [];
  const stopped: string[] = [];
  const port: SyncPort = {
    available: true,
    start: (request) => {
      if (refuse !== undefined) return Promise.reject(refuse);
      started.push(request);
      return Promise.resolve();
    },
    stop: (backend) => {
      stopped.push(backend);
      return Promise.resolve();
    },
  };
  return { started, stopped, port };
}

/**
 * Backends, their secrets and the syncs over `port`, with a count of the times the page was told.
 */
function setUp(port: SyncPort) {
  const stand = standInSecrets();
  const secrets = new StorageSecrets(stand.port);
  const backends = new StorageBackends({ state: new MemoryAppState(), secrets, newId });
  const told = { count: 0 };
  const syncs = new StorageSyncs({
    backends,
    secrets,
    port,
    changed: () => void told.count++,
    now: () => new Date("2026-11-03T10:00:00.000Z"),
  });
  return { stand, backends, syncs, told };
}

/**
 * The status shown for the first backend of `vault`.
 */
async function statusOf(backends: StorageBackends, vault = VAULT) {
  return present((await backends.view(vault)).backends[0]).status;
}

Deno.test("syncs: an open vault's backends sync, with their credentials and key in the start alone", async () => {
  const { started, port } = recordingPort();
  const { backends, syncs, told } = setUp(port);
  await backends.add(VAULT, S3);
  await backends.add(OTHER, S3);
  await syncs.refresh(new Map([[VAULT, "C:/Vaults/Plans"]]));
  const start = present(started[0]);
  assertEquals(started.length, 1, "only the open vault's backend");
  assertEquals(start.vault, VAULT);
  assertEquals(start.folder, "C:/Vaults/Plans");
  assertEquals(start.settings, { ...S3, region: S3.region, bucket: S3.bucket });
  assertEquals(start.key.length, 43);
  assertEquals((await statusOf(backends)).state, "syncing");
  assert(told.count > 0, "the page is told");
  // A refresh with nothing changed starts nothing again.
  await syncs.refresh(new Map([[VAULT, "C:/Vaults/Plans"]]));
  assertEquals(started.length, 1);
});

Deno.test("syncs: pause, carry on, remove and close each start or stop the sync", async () => {
  const { started, stopped, port } = recordingPort();
  const { backends, syncs } = setUp(port);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  const open = new Map([[VAULT, "C:/V"]]);
  await syncs.refresh(open);
  await backends.setPaused(VAULT, id, true);
  await syncs.refresh(open);
  assertEquals(stopped, [id]);
  assertEquals(syncs.running, []);
  await backends.setPaused(VAULT, id, false);
  await syncs.refresh(open);
  assertEquals(started.length, 2);
  await syncs.refresh(new Map());
  assertEquals(stopped, [id, id], "closing the vault stops it");
  await syncs.refresh(open);
  await backends.remove(VAULT, id);
  await syncs.refresh(open);
  assertEquals(stopped.length, 3, "removing it stops it");
  await syncs.close();
  assertEquals(syncs.running, []);
});

Deno.test("syncs: after close a refresh for the vaults still open starts nothing", async () => {
  const { started, port } = recordingPort();
  const { backends, syncs } = setUp(port);
  await backends.add(VAULT, S3);
  await backends.add(OTHER, S3);
  const open = new Map([[VAULT, "C:/V"], [OTHER, "C:/O"]]);
  await syncs.refresh(open);
  assertEquals(started.length, 2);
  await syncs.close();
  // The core detaches each vault after closing the syncs, refreshing with the rest still open.
  await syncs.refresh(new Map([[OTHER, "C:/O"]]));
  assertEquals(started.length, 2, "no sync starts again while the core closes");
  assertEquals(syncs.running, []);
});

Deno.test("syncs: a status the worker tells shows as the backend's, and a late one never undoes a pause", async () => {
  const { port } = recordingPort();
  const { backends, syncs } = setUp(port);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  const open = new Map([[VAULT, "C:/V"]]);
  await syncs.refresh(open);
  const syncedAt = Date.parse("2026-11-03T09:59:00.000Z");
  syncs.heard(id, { state: "synced", reason: null, syncedAt });
  assertEquals(await statusOf(backends), {
    state: "synced",
    reason: null,
    at: "2026-11-03T09:59:00.000Z",
  });
  syncs.heard(id, {
    state: "refused",
    reason: "The bucket refused the access key.",
    syncedAt: null,
  });
  assertEquals((await statusOf(backends)).reason, "The bucket refused the access key.");
  await backends.setPaused(VAULT, id, true);
  await syncs.refresh(open);
  syncs.heard(id, { state: "synced", reason: null, syncedAt });
  assertEquals((await statusOf(backends)).state, "paused");
  // A status for a backend that never synced is not heard at all.
  syncs.heard("01JB8Q00000000000000000ST9", { state: "synced", reason: null, syncedAt: null });
});

Deno.test("syncs: hostile: a reason the worker tells is cut to one sentence with hidden characters out", async () => {
  const { port } = recordingPort();
  const { backends, syncs } = setUp(port);
  await backends.add(VAULT, S3);
  const id = present((await backends.view(VAULT)).backends[0]).id;
  await syncs.refresh(new Map([[VAULT, "C:/V"]]));
  syncs.heard(id, { state: "refused", reason: `a\u202Eb${"x".repeat(1_000)}`, syncedAt: 9e15 });
  const status = await statusOf(backends);
  assert((status.reason ?? "").length <= 300);
  assertFalse((status.reason ?? "").includes("\u202E"));
  assertEquals(status.at, "2026-11-03T10:00:00.000Z", "a time that is not one is not believed");
});

Deno.test("syncs: a sync that cannot start says why, and a backend with no credentials is refused unasked", async () => {
  const refusing = recordingPort(
    new ArgumentError({ message: "The sync key does not open this vault's files." }),
  );
  // A refusal of ours shows in its own words; anything else reads as offline, its words unsaid.
  const first = setUp(refusing.port);
  await first.backends.add(VAULT, S3);
  await first.syncs.refresh(new Map([[VAULT, "C:/V"]]));
  assertEquals(await statusOf(first.backends), {
    state: "refused",
    reason: "The sync key does not open this vault's files.",
    at: "2026-11-03T10:00:00.000Z",
  });
  const failing = setUp(recordingPort(new Error(`boom ${SECRET}`)).port);
  await failing.backends.add(VAULT, S3);
  await failing.syncs.refresh(new Map([[VAULT, "C:/V"]]));
  const offline = await statusOf(failing.backends);
  assertEquals(offline.state, "offline");
  assertFalse(JSON.stringify(offline).includes(SECRET));
  const { started, port } = recordingPort();
  const gone = setUp(port);
  await gone.backends.add(VAULT, S3);
  const id = present((await gone.backends.view(VAULT)).backends[0]).id;
  gone.stand.kept.delete(`Notorious/storage/${id}`);
  await gone.syncs.refresh(new Map([[VAULT, "C:/V"]]));
  assertEquals((await statusOf(gone.backends)).reason, CREDENTIALS_MISSING);
  assertEquals(started, []);
});

Deno.test("syncs: with no host to run them nothing syncs and the backend stays waiting", async () => {
  const { started, port } = recordingPort();
  const { backends, syncs } = setUp({ ...port, available: false });
  await backends.add(VAULT, S3);
  await syncs.refresh(new Map([[VAULT, "C:/V"]]));
  assertEquals(started, []);
  assertEquals((await statusOf(backends)).state, "waiting");
});

Deno.test("syncs: through the core, a vault's backends sync while it is open and stop as the core closes", async () => {
  // A core over the recording port, with Credential Manager stood in for.
  const { started, stopped, port } = recordingPort();
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-syncs-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: root,
    secrets: standInSecrets().port,
    syncs: port,
    pluginCommands: [SYNC_STAND_INS],
    // Sync is held back from the public alpha (ADR-0424), so only the developer switch runs it.
    unreleasedPlugins: true,
  }, () => newId());
  try {
    await core.createVault("Plans", root);
    await core.runCommand("app.storage.add", S3);
    const start = present(started[0], "the sync started");
    assert(start.folder.endsWith("Plans"), start.folder);
    const shown = await core.snapshot();
    const backend = present(shown.storage?.backends[0]);
    assertEquals(backend.status.state, "syncing");
    core.storageSyncHeard(backend.id, { state: "synced", reason: null, syncedAt: null });
    assertEquals((await core.snapshot()).storage?.backends[0]?.status.state, "synced");
    await core.runCommand("app.storage.pause", { backend: backend.id, paused: true });
    assertEquals(stopped, [backend.id]);
    await core.runCommand("app.storage.pause", { backend: backend.id, paused: false });
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
  assertEquals(stopped.length, 2, "closing the core stops the sync");
});
