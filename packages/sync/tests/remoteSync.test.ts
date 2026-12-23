/**
 * Syncing through real HTTP to an in-process fake S3 server and a fake WebDAV server (#1423),
 * never a real account: two devices end with the same files through one bucket, with the server's
 * clock an hour off; files cut short or changed on the server are refused by name; the wrong key
 * sends nothing; a dropped connection mid-upload is finished by the next pass; and a vault folder
 * moved while syncing stops the pass with nothing removed.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { StorageFailedError, VaultFenceError, type VaultStorage } from "@notorious/storage";
import { MemoryStorage } from "@notorious/storage/memory";
import { LocalFolderStorage } from "@notorious/storage-local";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { FAKE_DAV, FakeWebDavServer } from "@notorious/storage-webdav/fake";
import type { Fetcher } from "@notorious/storage/remote";
import { read } from "@notorious/validation";
import { fullPass, openBackend, pushPass, SYNC_BACKEND, SyncKeyError } from "../module.ts";
import {
  BOARD,
  chunk,
  contents,
  makeVault,
  REPLICA_A,
  REPLICA_B,
  sidesOf,
  utf8,
} from "./syncKit.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

/**
 * Opens the fake S3 server's bucket as the sync worker does, through its fenced opener.
 */
function openS3(server: FakeS3Server, fetcher?: Fetcher): Promise<VaultStorage> {
  const backend = read(SYNC_BACKEND, {
    kind: "s3",
    options: { ...FAKE_S3, endpoint: server.endpoint },
  });
  return openBackend(backend, fetcher === undefined ? {} : { fetcher });
}

/**
 * Opens the fake WebDAV server's folder as the sync worker does.
 */
function openDav(server: FakeWebDavServer): Promise<VaultStorage> {
  const backend = read(SYNC_BACKEND, {
    kind: "webdav",
    options: { url: server.url, username: FAKE_DAV.username, password: FAKE_DAV.password },
  });
  return openBackend(backend);
}

/**
 * Two devices that write at once and sync through `remote` until both end with the same files.
 */
async function twoDevices(open: () => Promise<VaultStorage>): Promise<void> {
  const deviceA = new MemoryStorage();
  const deviceB = new MemoryStorage();
  await makeVault(deviceA);
  const sidesA = await sidesOf(deviceA, await open());
  const sidesB = await sidesOf(deviceB, await open());
  await fullPass(sidesA);
  await fullPass(sidesB);
  for (let i = 2; i <= 4; i++) await deviceA.create(chunk(REPLICA_A, i), utf8(`a${i}`));
  for (let i = 1; i <= 3; i++) await deviceB.create(chunk(REPLICA_B, i), utf8(`b${i}`));
  await Promise.all([pushPass(sidesA), pushPass(sidesB)]);
  await Promise.all([fullPass(sidesA), fullPass(sidesB)]);
  assertEquals(await contents(deviceA), await contents(deviceB));
  assertEquals((await contents(deviceA)).size, 7 + 3 + 3);
}

Deno.test("remote sync: two devices through one S3 bucket, its clock an hour off, end with the same files", async () => {
  const server = FakeS3Server.start();
  try {
    server.faults.clockOffsetMs = 3_600_000;
    await twoDevices(() => openS3(server));
    // The bucket holds only sealed files under the vault's own names.
    const decoder = new TextDecoder("latin1");
    for (const [key, bytes] of server.objects) {
      if (key.startsWith(".")) continue;
      assert(!decoder.decode(bytes).includes("chunk"), `${key} is sealed`);
    }
  } finally {
    await server.close();
  }
});

Deno.test("remote sync: two devices through one WebDAV folder end with the same files", async () => {
  const server = FakeWebDavServer.start();
  try {
    await twoDevices(() => openDav(server));
  } finally {
    await server.close();
  }
});

Deno.test("remote sync: hostile: a file cut short on the server, or changed, is refused by name and never imported", async () => {
  const server = FakeS3Server.start();
  try {
    const deviceA = new MemoryStorage();
    await makeVault(deviceA);
    await fullPass(await sidesOf(deviceA, await openS3(server)));
    // A half-uploaded file the server kept, and a byte changed in another.
    const snapshot = `${BOARD}/snapshots/aaaa.snap`;
    const whole = server.objects.get(snapshot) ?? new Uint8Array();
    server.objects.set(snapshot, whole.subarray(0, Math.floor(whole.byteLength / 2)));
    const blob = (server.objects.get("blobs/abcd.png") ?? new Uint8Array()).slice();
    blob[40] = (blob[40] ?? 0) ^ 0x10;
    server.objects.set("blobs/abcd.png", blob);
    const deviceB = new MemoryStorage();
    const report = await fullPass(await sidesOf(deviceB, await openS3(server)));
    assertEquals(report.refused.map((file) => file.path).sort(), ["blobs/abcd.png", snapshot]);
    assert(report.refused.every((file) => file.reason.includes(file.path)));
    assertEquals((await contents(deviceB)).has(snapshot), false);
    assertEquals((await contents(deviceB)).has("blobs/abcd.png"), false);
    assertEquals(report.downloaded, 5);
  } finally {
    await server.close();
  }
});

Deno.test("remote sync: the wrong key sends no vault file to the server", async () => {
  const server = FakeWebDavServer.start();
  try {
    const deviceA = new MemoryStorage();
    await makeVault(deviceA);
    await fullPass(await sidesOf(deviceA, await openDav(server)));
    const deviceB = new MemoryStorage();
    await makeVault(deviceB);
    await deviceB.create(chunk(REPLICA_B, 1), utf8("b1"));
    server.requests.length = 0;
    const sides = await sidesOf(deviceB, await openDav(server), new MemoryStorage(), 2);
    await assertRejects(() => fullPass(sides), SyncKeyError);
    const puts = server.requests.filter((request) => request.startsWith("PUT"));
    assert(puts.every((request) => request.split("/").at(-1)?.startsWith(".")), puts.join(", "));
    assertEquals(server.files().includes(chunk(REPLICA_B, 1)), false);
  } finally {
    await server.close();
  }
});

Deno.test("remote sync: a connection dropped mid-upload stops the pass; the next finishes it with nothing doubled", async () => {
  const server = FakeS3Server.start();
  try {
    let drops = 1;
    // The first upload of the snapshot reaches the server cut short and the connection drops: the
    // server refuses the body by its signed hash, and the pass stops.
    const dropping: Fetcher = (url, options) => {
      const body = options.body;
      if (
        options.method === "PUT" && url.pathname.endsWith(".snap") && drops > 0 &&
        body instanceof Uint8Array
      ) {
        drops -= 1;
        return fetch(url, { ...options, body: new Uint8Array(body.subarray(0, 10)) });
      }
      return fetch(url, options);
    };
    const local = new MemoryStorage();
    await makeVault(local);
    const records = new MemoryStorage();
    const sides = await sidesOf(local, await openS3(server, dropping), records);
    await assertRejects(() => fullPass(sides), StorageFailedError);
    assertEquals(server.objects.has(`${BOARD}/snapshots/aaaa.snap`), false, "nothing half-kept");
    await sides.record.save();
    await fullPass(await sidesOf(local, await openS3(server, dropping), records));
    const held = [...server.objects.keys()].filter((key) => !key.startsWith("."));
    assertEquals(held.length, 7);
    const deviceB = new MemoryStorage();
    await fullPass(await sidesOf(deviceB, await openS3(server)));
    assertEquals(await contents(deviceB), await contents(local));
  } finally {
    await server.close();
  }
});

Deno.test("remote sync: a vault folder moved while syncing stops the pass, and nothing is removed from the server", async () => {
  const server = FakeS3Server.start();
  const root = await Deno.makeTempDir({ prefix: "notorious-sync-" });
  try {
    const folder = join(root, "vault");
    const local = await LocalFolderStorage.make(folder, []);
    await makeVault(local);
    const sides = await sidesOf(local, await openS3(server));
    await fullPass(sides);
    // The person moves the vault folder while the next pass lists the bucket.
    const remote = sides.remote;
    let moved = false;
    const watched: VaultStorage = {
      list: async (path) => {
        if (!moved) {
          moved = true;
          await renameWithRetry(folder, join(root, "moved"));
        }
        return await remote.list(path);
      },
      read: (path) => remote.read(path),
      create: (path, data) => remote.create(path, data),
      remove: (path) => remote.remove(path),
    };
    const refused = await assertRejects(
      () => fullPass({ ...sides, remote: watched }),
      VaultFenceError,
    );
    assertEquals(refused.problem, "vault_moved");
    const held = [...server.objects.keys()].filter((key) => !key.startsWith("."));
    assertEquals(held.length, 7, "the server keeps every file");
  } finally {
    await server.close();
    await removeWithRetry(root);
  }
});
