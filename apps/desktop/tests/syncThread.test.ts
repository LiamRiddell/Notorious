/**
 * Syncing a vault through the shell host (#1423): the sync worker's fence, read from its
 * permissions; a backend refused before any worker starts; and two devices, each a real fenced sync
 * worker over a real vault folder, syncing through one in-process fake S3 bucket (never a real
 * account) until both open the same boards, with edits on both sides at once.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { eventually, PATH_ESCAPES } from "#test-kit";
import { startThread, threadPermissions } from "@notorious/core";
import { StorageEndpointError } from "@notorious/storage/remote";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { SYNC_WORKER_URL, type SyncStatus } from "@notorious/sync";
import { createBoard, createVault, newId, openBoard, openTree, openVault } from "@notorious/vault";
import { ValidationError } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { syncRecordFolder, syncThread, VaultSyncThread } from "../syncThread.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256);
const QUICK = {
  fullEveryMs: 3_600_000,
  pushEveryMs: 3_600_000,
  retryFirstMs: 60_000,
  retryMostMs: 60_000,
};

Deno.test("sync thread: the worker may touch its vault and record folders and reach its backend's host, nothing else", () => {
  const folders = { vault: "C:/Vaults/Plans", records: "C:/AppData/Notorious/sync/V/B" };
  const permissions = threadPermissions(syncThread(folders, "s3.eu-west-1.amazonaws.com:443"), {
    vault: "",
    searchIndex: "",
  });
  // Its own code and the protocol's, then its two folders.
  assert(Array.isArray(permissions.read));
  assertEquals(permissions.read.slice(2), [folders.vault, folders.records]);
  assertEquals(permissions.read[0], fromFileUrl(new URL("..", SYNC_WORKER_URL)));
  assertEquals(permissions.write, [folders.vault, folders.records]);
  assertEquals(permissions.net, ["s3.eu-west-1.amazonaws.com:443"]);
  assertEquals([permissions.env, permissions.run, permissions.ffi, permissions.sys], [
    false,
    false,
    false,
    false,
  ]);
});

Deno.test("sync thread: hostile: a record folder id that reaches anywhere else is refused", () => {
  assertEquals(
    syncRecordFolder("C:/AppData/Notorious", "01JB8Q00000000000000000VAU", "backend-1"),
    join("C:/AppData/Notorious", "sync", "01JB8Q00000000000000000VAU", "backend-1"),
  );
  for (
    const id of [...PATH_ESCAPES, "", "a/b", "a\\b", "C:", ".", "..", "x".repeat(65), "\u0430"]
  ) {
    assertThrows(() => syncRecordFolder("C:/AppData", id, "backend"), ArgumentError, undefined, id);
    assertThrows(() => syncRecordFolder("C:/AppData", "vault", id), ArgumentError, undefined, id);
  }
});

Deno.test("sync thread: hostile: a backend out of shape, or with credentials in its address, starts no worker", async () => {
  // A starter that counts: the backend must be refused before it is ever called.
  let started = 0;
  const starter = () => {
    started += 1;
    return Promise.reject(new ArgumentError({ message: "no worker should start" }));
  };
  const request = { vault: "C:/v", records: "C:/r", key: KEY };
  await assertRejects(
    () => VaultSyncThread.start({ ...request, backend: { kind: "ftp" } }, () => {}, starter),
    ValidationError,
  );
  await assertRejects(
    () =>
      VaultSyncThread.start(
        {
          ...request,
          backend: {
            kind: "s3",
            options: { ...FAKE_S3, endpoint: "https://key:secret@s3.amazonaws.com" },
          },
        },
        () => {},
        starter,
      ),
    StorageEndpointError,
  );
  assertEquals(started, 0);
});

/**
 * One device: a vault folder, its record folder, and its sync worker on the fake bucket.
 */
interface Device {
  readonly folder: string;
  readonly sync: VaultSyncThread;
  readonly heard: SyncStatus[];
}

/**
 * Starts a device's sync worker on `folder`, its record kept under `root`.
 */
async function startDevice(
  root: string,
  name: string,
  folder: string,
  server: FakeS3Server,
): Promise<Device> {
  const heard: SyncStatus[] = [];
  const sync = await VaultSyncThread.start({
    vault: folder,
    records: syncRecordFolder(join(root, `${name}-app-data`), "vault", "bucket"),
    backend: { kind: "s3", options: { ...FAKE_S3, endpoint: server.endpoint } },
    key: KEY,
    timing: QUICK,
  }, (status) => heard.push(status));
  await eventually(
    () => sync.status?.state === "synced" || sync.status?.state === "refused",
    `${name}'s first pass`,
  );
  return { folder, sync, heard };
}

/**
 * Every board of a vault folder, by name, with its blocks' ids and texts, as the app would open them.
 */
async function boardsOf(folder: string, replica: string): Promise<Record<string, string[]>> {
  const { storage } = await openVault(folder);
  const { tree } = await openTree(storage, replica);
  const boards: Record<string, string[]> = {};
  for (const entry of tree.entries()) {
    if (entry.documentId === null) continue;
    const { board } = await openBoard(storage, entry.documentId, replica);
    boards[entry.name] = [...board.blocks().values()]
      .map((block) => `${block.id}:${"text" in block ? String(block.text) : ""}:${block.x}`)
      .sort();
  }
  return boards;
}

Deno.test("sync thread: two devices, each a fenced sync worker, end with the same boards through one bucket", async () => {
  const server = FakeS3Server.start();
  const root = await Deno.makeTempDir({ prefix: "notorious-sync-thread-" });
  const devices: Device[] = [];
  try {
    // Device A makes a vault with a project and a board of two notes.
    const folderA = join(root, "vault-a");
    const { storage } = await createVault(folderA);
    const { store: treeStore, tree } = await openTree(storage, REPLICA_A);
    const project = tree.createProject("Plans", null);
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "launch on Tuesday" });
    board.addBlock({ id: "n2", kind: "note", x: 5, y: 0, w: 1, h: 1, text: "book the room" });
    await store.save();
    tree.createBoard("Launch", id, project);
    tree.commit();
    await treeStore.save();
    devices.push(await startDevice(root, "a", folderA, server));
    assertEquals(devices[0]?.sync.status?.state, "synced");
    // Device B starts from an empty folder and brings the vault.
    const folderB = join(root, "vault-b");
    await Deno.mkdir(folderB);
    devices.push(await startDevice(root, "b", folderB, server));
    const [deviceA, deviceB] = devices;
    assert(deviceA !== undefined && deviceB !== undefined);
    assertEquals(deviceB.sync.status?.state, "synced");
    assertEquals((await openVault(folderB)).manifest, (await openVault(folderA)).manifest);
    assertEquals(await boardsOf(folderB, REPLICA_B), await boardsOf(folderA, REPLICA_A));
    // Both edit at once: B moves a note, A adds one. Each pushes, then each brings the other's.
    const onB = await openBoard((await openVault(folderB)).storage, id, REPLICA_B);
    onB.board.moveBlock("n1", 40, 40);
    await onB.store.save();
    const onA = await openBoard(storage, id, REPLICA_A);
    onA.board.addBlock({ id: "n3", kind: "note", x: 9, y: 0, w: 1, h: 1, text: "send invites" });
    await onA.store.save();
    await Promise.all([deviceA.sync.run("push"), deviceB.sync.run("push")]);
    await Promise.all([deviceA.sync.run("full"), deviceB.sync.run("full")]);
    const boardsA = await boardsOf(folderA, REPLICA_A);
    assertEquals(await boardsOf(folderB, REPLICA_B), boardsA);
    assertEquals(boardsA["Launch"]?.length, 3);
    assert(boardsA["Launch"]?.includes("n1:launch on Tuesday:40"));
    // The bucket holds only sealed files under the vault's own names.
    const decoder = new TextDecoder("latin1");
    for (const [key, bytes] of server.objects) {
      assert(!decoder.decode(bytes).includes("Tuesday"), `${key} is sealed`);
    }
  } finally {
    for (const device of devices) await device.sync.stop();
    await server.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("sync thread: hostile: a worker fenced to another port reaches nothing, and says it is refused", async () => {
  // The worker is started with a fence naming another port, so Deno itself refuses its requests.
  const server = FakeS3Server.start();
  const root = await Deno.makeTempDir({ prefix: "notorious-sync-fence-" });
  let sync: VaultSyncThread | null = null;
  try {
    const folder = join(root, "vault");
    await createVault(folder);
    const heard: SyncStatus[] = [];
    sync = await VaultSyncThread.start(
      {
        vault: folder,
        records: syncRecordFolder(join(root, "app-data"), "vault", newId().slice(0, 20)),
        backend: { kind: "s3", options: { ...FAKE_S3, endpoint: server.endpoint } },
        key: KEY,
        timing: QUICK,
      },
      (status) => heard.push(status),
      (specification) =>
        startThread({
          ...specification,
          access: (paths) => ({ ...specification.access(paths), net: ["127.0.0.1:1"] }),
        }, { vault: "", searchIndex: "" }),
    );
    const status = await eventually(
      () => heard.find((each) => each.state === "offline" || each.state === "refused"),
      "the fenced worker's first pass",
    );
    assertEquals([status.state, status.code], ["refused", "access.denied"]);
    assertEquals(server.requests, [], "the bucket heard nothing");
  } finally {
    await sync?.stop();
    await server.close();
    await Deno.remove(root, { recursive: true });
  }
});
