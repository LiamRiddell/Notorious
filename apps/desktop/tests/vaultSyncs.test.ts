/**
 * The shell host's syncs (vaultSyncs.ts, #1424, ADR-0333): the core's start becomes one sync worker
 * per vault and backend, its record kept in the app data folder under the vault's and backend's
 * ids, its key decoded from the core's base64url, its settings those the adapter reads; a second
 * start of a backend stops the first; and a real fenced sync worker, started the way the core
 * starts it, syncs a real vault folder to the in-process fake S3 bucket (never a real account) and
 * says so.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64Url } from "@std/encoding";
import { eventually, PATH_ESCAPES, removeWithRetry } from "#test-kit";
import type { StorageProbe } from "@notorious/protocol";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import type { SyncStatus } from "@notorious/sync";
import { createVault } from "@notorious/vault";
import type { SyncRequest } from "../syncThread.ts";
import { type RunningSync, VaultSyncs, type VaultSyncStart } from "../vaultSyncs.ts";

const VAULT = "01JB8Q00000000000000000VA1";
const BACKEND = "01JB8Q00000000000000000ST1";
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 5 + 1) % 256);

/**
 * The bucket on the fake server at `endpoint`.
 */
function bucket(endpoint: string): StorageProbe {
  return {
    kind: "s3",
    endpoint,
    region: FAKE_S3.region,
    bucket: FAKE_S3.bucket,
    user: FAKE_S3.accessKeyId,
    secret: FAKE_S3.secretAccessKey,
  };
}

/**
 * A start of `backend` for the vault in `folder`.
 */
function startOf(folder: string, endpoint: string, backend = BACKEND): VaultSyncStart {
  return { vault: VAULT, folder, backend, settings: bucket(endpoint), key: encodeBase64Url(KEY) };
}

/**
 * A launcher that records every request and stop, and starts nothing.
 */
function recording() {
  const requests: SyncRequest[] = [];
  const stopped: string[] = [];
  const launch = (request: SyncRequest, onStatus: (status: SyncStatus) => void) => {
    requests.push(request);
    onStatus({
      state: "syncing",
      reason: null,
      code: null,
      refused: [],
      refusedCount: 0,
      syncedAt: null,
      retryAt: null,
    });
    const running: RunningSync = {
      stop: () => {
        stopped.push(request.records);
        return Promise.resolve();
      },
    };
    return Promise.resolve(running);
  };
  return { requests, stopped, launch };
}

Deno.test("vault syncs: a start is one worker with the adapter's settings, the key decoded and the record in the app data folder", async () => {
  // The launcher records the request the core's start became, and tells one status.
  const { requests, launch } = recording();
  const syncs = new VaultSyncs(true, launch);
  const heard: string[] = [];
  await syncs.start(startOf("C:/Vaults/Plans", "https://s3.eu-west-1.amazonaws.com"), "C:/App", (
    backend,
    status,
  ) => heard.push(`${backend} ${status.state}`));
  const request = requests[0];
  assert(request !== undefined);
  assertEquals(request.vault, "C:/Vaults/Plans");
  assertEquals(request.records, join("C:/App", "sync", VAULT, BACKEND));
  assertEquals([...request.key], [...KEY]);
  assertEquals(request.backend, {
    kind: "s3",
    options: {
      endpoint: "https://s3.eu-west-1.amazonaws.com",
      region: FAKE_S3.region,
      bucket: FAKE_S3.bucket,
      accessKeyId: FAKE_S3.accessKeyId,
      secretAccessKey: FAKE_S3.secretAccessKey,
    },
  });
  assertEquals(heard, [`${BACKEND} syncing`]);
  assertEquals(syncs.running, [BACKEND]);
});

Deno.test("vault syncs: a second start stops the first, so one backend never has two workers", async () => {
  const { requests, stopped, launch } = recording();
  const syncs = new VaultSyncs(true, launch);
  await syncs.start(startOf("C:/V", "https://a.example.com"), "C:/App", () => {});
  await syncs.start(startOf("C:/V", "https://a.example.com"), "C:/App", () => {});
  assertEquals(requests.length, 2);
  assertEquals(stopped.length, 1);
  assertEquals(syncs.running, [BACKEND]);
  await syncs.stop("01JB8Q00000000000000000ST9");
  await syncs.stop(BACKEND);
  assertEquals(syncs.running, []);
  await syncs.start(startOf("C:/V", "https://a.example.com"), "C:/App", () => {});
  await syncs.closeAll();
  assertEquals([syncs.running, stopped.length], [[], 3]);
});

Deno.test("vault syncs: hostile: an id that would reach outside the app data folder starts nothing", async () => {
  const { requests, launch } = recording();
  const syncs = new VaultSyncs(true, launch);
  for (const escape of PATH_ESCAPES) {
    await assertRejects(() =>
      syncs.start(
        { ...startOf("C:/V", "https://a.example.com"), vault: escape },
        "C:/App",
        () => {},
      )
    );
  }
  assertEquals(requests, []);
});

Deno.test("vault syncs: a real fenced sync worker syncs a vault folder to the fake bucket and says so", async () => {
  const server = FakeS3Server.start();
  const root = await Deno.makeTempDir({ prefix: "notorious-vault-syncs-" });
  const syncs = new VaultSyncs(true);
  try {
    const folder = join(root, "Plans");
    await createVault(folder);
    const heard: SyncStatus[] = [];
    await syncs.start(
      startOf(folder, server.endpoint),
      join(root, "app-data"),
      (_backend, status) => heard.push(status),
    );
    await eventually(
      () => heard.some((status) => status.state === "synced" || status.state === "refused"),
      "the first pass",
    );
    assertEquals(heard.at(-1)?.state, "synced", JSON.stringify(heard.at(-1)));
    assert(server.objects.size > 0, "the vault's files reached the bucket");
  } finally {
    await syncs.closeAll();
    await server.close();
    await removeWithRetry(root);
  }
});
