/**
 * Turning the sync plugin off and on again (ADR-0383), with a real fenced sync worker over a real
 * vault folder and an in-process fake S3 bucket (never a real account). Off, the core stops the
 * vault's sync worker: the vault is edited as ever, and the bucket hears no request at all. On
 * again, a worker starts over the same record folder and sends the changes made meanwhile once:
 * another device brings every change and no block twice, no file is written to the bucket twice,
 * and a further stop and start with nothing new sends nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { eventually, removeWithRetry } from "#test-kit";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { createBoard, createVault, openBoard, openTree, openVault } from "@notorious/vault";
import { syncRecordFolder, VaultSyncThread } from "../syncThread.ts";

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 5 + 1) % 256);
const QUICK = {
  fullEveryMs: 3_600_000,
  pushEveryMs: 3_600_000,
  retryFirstMs: 60_000,
  retryMostMs: 60_000,
};

/**
 * Starts a device's sync worker on `folder`, its record kept under `root`, and waits for its first
 * pass, as the core does each time the plugin is turned on.
 */
async function startSync(
  root: string,
  name: string,
  folder: string,
  server: FakeS3Server,
): Promise<VaultSyncThread> {
  const sync = await VaultSyncThread.start({
    vault: folder,
    records: syncRecordFolder(join(root, `${name}-app-data`), "vault", "bucket"),
    backend: { kind: "s3", options: { ...FAKE_S3, endpoint: server.endpoint } },
    key: KEY,
    timing: QUICK,
  }, () => {});
  await eventually(() => sync.status?.state === "synced", `${name}'s first pass`);
  return sync;
}

/**
 * The ids of every block of a vault's boards, by board name, sorted.
 */
async function blocksOf(folder: string, replica: string): Promise<Record<string, string[]>> {
  const { storage } = await openVault(folder);
  const { tree } = await openTree(storage, replica);
  const boards: Record<string, string[]> = {};
  for (const entry of tree.entries()) {
    if (entry.documentId === null) continue;
    const { board } = await openBoard(storage, entry.documentId, replica);
    boards[entry.name] = [...board.blocks().keys()].sort();
  }
  return boards;
}

/**
 * The vault's files in the bucket, leaving out the probes each worker writes as it starts.
 */
function vaultFiles(server: FakeS3Server): string[] {
  return [...server.objects.keys()].filter((key) => !key.includes(".notorious-probe-")).sort();
}

/**
 * How many times each of the vault's files was written to the bucket. The probe a worker writes
 * twice on purpose, to check the bucket refuses an overwrite, is not one of them.
 */
function writesByKey(server: FakeS3Server): Map<string, number> {
  const writes = new Map<string, number>();
  for (const request of server.requests) {
    if (!request.startsWith("PUT ")) continue;
    const key = request.slice(4).split("?")[0] ?? "";
    if (key.includes("/.notorious-probe-")) continue;
    writes.set(key, (writes.get(key) ?? 0) + 1);
  }
  return writes;
}

Deno.test("sync resume: off, the bucket hears nothing; on again, each change made meanwhile is sent once", async () => {
  const server = FakeS3Server.start();
  const root = await Deno.makeTempDir({ prefix: "notorious-sync-resume-" });
  const running: VaultSyncThread[] = [];
  try {
    const folderA = join(root, "vault-a");
    const { storage } = await createVault(folderA);
    const { store: treeStore, tree } = await openTree(storage, REPLICA_A);
    const { id, store, board } = await createBoard(storage, REPLICA_A);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1, text: "launch on Tuesday" });
    await store.save();
    tree.createBoard("Launch", id, null);
    tree.commit();
    await treeStore.save();
    const first = await startSync(root, "a", folderA, server);
    // The plugin is turned off: the core stops the worker.
    await first.stop();
    const heard = server.requests.length;
    const objects = vaultFiles(server).length;
    // Off, the vault is edited as ever, and nothing reaches the bucket.
    const onA = await openBoard(storage, id, REPLICA_A);
    onA.board.addBlock({ id: "n2", kind: "note", x: 5, y: 0, w: 1, h: 1, text: "book the room" });
    await onA.store.save();
    onA.board.moveBlock("n1", 40, 40);
    await onA.store.save();
    assertEquals(server.requests.length, heard, "no request while the plugin is off");
    assertEquals(vaultFiles(server).length, objects);
    // On again: a worker over the same record folder sends what changed meanwhile.
    running.push(await startSync(root, "a", folderA, server));
    assert(vaultFiles(server).length > objects, "the changes made while off were sent");
    // Another device brings every change, and no block twice.
    const folderB = join(root, "vault-b");
    await Deno.mkdir(folderB);
    running.push(await startSync(root, "b", folderB, server));
    assertEquals(await blocksOf(folderB, REPLICA_B), { Launch: ["n1", "n2"] });
    assertEquals(await blocksOf(folderB, REPLICA_B), await blocksOf(folderA, REPLICA_A));
    // No file was ever written to the bucket twice.
    for (const [key, count] of writesByKey(server)) assertEquals(count, 1, key);
    // Off and on again with nothing new sends no file at all.
    const sent = vaultFiles(server);
    const writes = [...writesByKey(server).values()].reduce((sum, count) => sum + count, 0);
    await running.shift()?.stop();
    running.unshift(await startSync(root, "a", folderA, server));
    assertEquals(vaultFiles(server), sent);
    assertEquals([...writesByKey(server).values()].reduce((sum, count) => sum + count, 0), writes);
  } finally {
    for (const sync of running) await sync.stop();
    await server.close();
    await removeWithRetry(root);
  }
});
