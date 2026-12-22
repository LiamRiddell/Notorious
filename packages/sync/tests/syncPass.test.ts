/**
 * A sync pass between a vault folder and a backend (#1423), on in-memory storage: what is copied
 * each way, sealed on the backend; removals the vault's rules made carried over and losses brought
 * back; and the paths real people take: a dropped connection mid-upload, files cut short or changed
 * on the backend, the wrong key, another vault, a vault moved while syncing, and two devices at once.
 */
import { assert, assertEquals, assertFalse, assertNotEquals, assertRejects } from "@std/assert";
import { StorageFailedError, StorageMissingError, VaultFenceError } from "@notorious/storage";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  fullPass,
  isOlderChunk,
  MANIFEST_PATH,
  pushPass,
  SyncKey,
  SyncKeyError,
  SyncRecord,
  SyncVaultError,
} from "../module.ts";
import {
  BOARD,
  chunk,
  contents,
  InterceptedStorage,
  keyBytes,
  makeVault,
  REPLICA_A,
  REPLICA_B,
  sidesOf,
  utf8,
} from "./syncKit.ts";

Deno.test("sync pass: a vault is sent to an empty backend whole, every file sealed under its own name", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const sides = await sidesOf(local, remote);
  const report = await fullPass(sides);
  assertEquals(report.uploaded, 7);
  assertEquals(report.downloaded, 0);
  const ours = await contents(local);
  assertEquals([...(await contents(remote)).keys()], [...ours.keys()], "names stay the vault's");
  for (const [path, text] of ours) {
    const sealed = await remote.read(path);
    assertNotEquals(new TextDecoder().decode(sealed), text, `${path} is sealed`);
    assertEquals(new TextDecoder().decode(await sides.key.open(path, sealed)), text);
  }
  assertEquals(sides.record.paths.size, 7);
  // A second pass finds both sides in step and copies nothing.
  const again = await fullPass(sides);
  assertEquals([again.uploaded, again.downloaded, again.removed], [0, 0, 0]);
});

Deno.test("sync pass: a second device with an empty folder brings the whole vault, manifest first", async () => {
  const deviceA = new MemoryStorage();
  const remote = new MemoryStorage();
  const deviceB = new MemoryStorage();
  await makeVault(deviceA);
  await fullPass(await sidesOf(deviceA, remote));
  const order: string[] = [];
  const watched = new InterceptedStorage(deviceB, (operation, path) => {
    if (operation === "create") order.push(path);
  });
  const report = await fullPass(await sidesOf(watched, remote));
  assertEquals(report.downloaded, 7);
  assertEquals(order[0], MANIFEST_PATH);
  assertEquals(await contents(deviceB), await contents(deviceA));
});

Deno.test("sync pass: two devices adding at once end with the same files", async () => {
  const deviceA = new MemoryStorage();
  const deviceB = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(deviceA);
  const sidesA = await sidesOf(deviceA, remote);
  const sidesB = await sidesOf(deviceB, remote);
  await fullPass(sidesA);
  await fullPass(sidesB);
  // Each writes its own chunks, and both put the same blob, as two people dropping one picture do.
  for (let i = 2; i <= 6; i++) await deviceA.create(chunk(REPLICA_A, i), utf8(`a${i}`));
  for (let i = 1; i <= 5; i++) await deviceB.create(chunk(REPLICA_B, i), utf8(`b${i}`));
  await deviceA.create("blobs/same.png", utf8("one picture"));
  await deviceB.create("blobs/same.png", utf8("one picture"));
  await Promise.all([fullPass(sidesA), fullPass(sidesB)]);
  await Promise.all([fullPass(sidesA), fullPass(sidesB)]);
  assertEquals(await contents(deviceA), await contents(deviceB));
  assertEquals((await contents(deviceA)).size, 7 + 5 + 5 + 1);
});

Deno.test("sync pass: a push sends what was saved without listing the backend", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const listed: string[] = [];
  const watchedRemote = new InterceptedStorage(remote, (operation, path) => {
    if (operation === "list") listed.push(path);
  });
  const sides = await sidesOf(local, watchedRemote);
  await pushPass(sides);
  assert(listed.length > 0, "the first push is a full pass, which pairs the two sides");
  listed.length = 0;
  await local.create(chunk(REPLICA_A, 2), utf8("board chunk 2"));
  const report = await pushPass(sides);
  assertEquals(report.kind, "push");
  assertEquals(report.uploaded, 1);
  assertEquals(listed, [], "a push lists nothing on the backend");
  assert(await remote.read(chunk(REPLICA_A, 2)));
});

Deno.test("sync pass: a removal the vault's rules made here goes from the backend; another device keeps its copy", async () => {
  const deviceA = new MemoryStorage();
  const deviceB = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(deviceA);
  for (let i = 2; i <= 4; i++) await deviceA.create(chunk(REPLICA_A, i), utf8(`a${i}`));
  const sidesA = await sidesOf(deviceA, remote);
  const sidesB = await sidesOf(deviceB, remote);
  await fullPass(sidesA);
  await fullPass(sidesB);
  // Compaction on A: a new snapshot, the old one and all but the last chunk removed.
  await deviceA.create(`${BOARD}/snapshots/bbbb.snap`, utf8("snapshot b"));
  await deviceA.remove(`${BOARD}/snapshots/aaaa.snap`);
  for (let i = 1; i <= 3; i++) await deviceA.remove(chunk(REPLICA_A, i));
  const pushed = await pushPass(sidesA);
  assertEquals([pushed.uploaded, pushed.removed], [1, 4]);
  await assertRejects(() => remote.read(chunk(REPLICA_A, 1)), StorageMissingError);
  // B brings the new snapshot, sends back nothing A removed, and removes nothing of its own on
  // the backend's word.
  const pulled = await fullPass(sidesB);
  assertEquals([pulled.uploaded, pulled.downloaded, pulled.removed], [0, 1, 0]);
  assert(await deviceB.read(chunk(REPLICA_A, 1)), "B keeps its copy");
  assertFalse((await contents(remote)).has(chunk(REPLICA_A, 1)));
  // B's own compaction later takes the old snapshot, and the backend has nothing more to lose.
  await deviceB.remove(`${BOARD}/snapshots/aaaa.snap`);
  assertEquals((await pushPass(sidesB)).removed, 0);
  assertFalse(sidesB.record.paths.has(`${BOARD}/snapshots/aaaa.snap`));
});

Deno.test("sync pass: a file lost here, not removed by the rules, is brought back, never removed from the backend", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const sides = await sidesOf(local, remote);
  await fullPass(sides);
  // A board's folder deleted by hand: its manifest, its only chunk and its only snapshot.
  for (const path of [`${BOARD}/doc.json`, chunk(REPLICA_A, 1), `${BOARD}/snapshots/aaaa.snap`]) {
    await local.remove(path);
  }
  assertEquals((await pushPass(sides)).removed, 0, "a push removes nothing that was lost");
  const report = await fullPass(sides);
  assertEquals([report.downloaded, report.removed], [3, 0]);
  assertEquals(new TextDecoder().decode(await local.read(chunk(REPLICA_A, 1))), "board chunk 1");
});

Deno.test("sync pass: a backend emptied since the last pass is sent everything again", async () => {
  const local = new MemoryStorage();
  let remote = new MemoryStorage();
  await makeVault(local);
  const records = new MemoryStorage();
  const first = await sidesOf(local, remote, records);
  await fullPass(first);
  await first.record.save();
  remote = new MemoryStorage();
  const sides = await sidesOf(local, remote, records);
  assertEquals(sides.record.paths.size, 7, "the record says the backend held the vault");
  const report = await fullPass(sides);
  assert(report.backendReset);
  assertEquals(report.uploaded, 7);
  assertEquals((await contents(remote)).size, 7);
});

Deno.test("sync pass: the wrong key: nothing is sent to a backend sealed with another key", async () => {
  const deviceA = new MemoryStorage();
  const deviceB = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(deviceA);
  await fullPass(await sidesOf(deviceA, remote));
  await makeVault(deviceB);
  await deviceB.create(chunk(REPLICA_B, 1), utf8("b1"));
  const before = await contents(remote);
  const ours = await contents(deviceB);
  const refused = await assertRejects(
    async () => fullPass(await sidesOf(deviceB, remote, new MemoryStorage(), 2)),
    SyncKeyError,
  );
  assertEquals(refused.problem, "other_key");
  assertEquals(await contents(remote), before, "the backend is as it was");
  assertEquals(await contents(deviceB), ours, "nothing came here either");
});

Deno.test("sync pass: hostile: a backend holding another vault, or files but no vault, is refused", async () => {
  const local = new MemoryStorage();
  await makeVault(local, "01JB8Q00000000000000000ONE");
  const other = new MemoryStorage();
  await makeVault(other, "01JB8Q00000000000000000TWO");
  const remote = new MemoryStorage();
  await fullPass(await sidesOf(other, remote));
  const refused = await assertRejects(
    async () => fullPass(await sidesOf(local, remote)),
    SyncVaultError,
  );
  assertEquals(refused.problem, "other_vault");
  // A folder of someone's other files, and a folder with neither side a vault.
  const stray = new MemoryStorage();
  await stray.create("photos/beach.jpg", utf8("jpeg"));
  const strayRefusal = await assertRejects(
    async () => fullPass(await sidesOf(local, stray)),
    SyncVaultError,
  );
  assertEquals(strayRefusal.problem, "backend_not_a_vault");
  assertEquals((await contents(stray)).size, 1, "nothing was sent into it");
  const none = await assertRejects(
    async () => fullPass(await sidesOf(new MemoryStorage(), new MemoryStorage())),
    SyncVaultError,
  );
  assertEquals(none.problem, "no_vault");
});

Deno.test("sync pass: hostile: two vaults sent to one empty backend at once are never mixed", async () => {
  const local = new MemoryStorage();
  await makeVault(local, "01JB8Q00000000000000000ONE");
  const other = new MemoryStorage();
  await makeVault(other, "01JB8Q00000000000000000TWO");
  const bucket = new MemoryStorage();
  let raced = false;
  const remote = new InterceptedStorage(bucket, async (operation, path) => {
    if (operation !== "create" || path !== MANIFEST_PATH || raced) return;
    raced = true;
    // The other vault's device listed the same empty folder and sends its vault first.
    await fullPass(await sidesOf(other, bucket));
  });
  const refused = await assertRejects(
    async () => fullPass(await sidesOf(local, remote)),
    SyncVaultError,
  );
  assertEquals(refused.problem, "other_vault");
  assert(raced);
  const sent = await contents(bucket);
  assertEquals(sent.size, 7, "the backend holds the other vault's files and none of this one's");
  assertEquals((await contents(local)).size, 7, "nothing came here");
});

Deno.test("sync pass: a vault folder that lost its manifest syncs nothing and removes nothing", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const sides = await sidesOf(local, remote);
  await fullPass(sides);
  await local.remove(MANIFEST_PATH);
  await local.remove(chunk(REPLICA_A, 1));
  for (const pass of [pushPass, fullPass]) {
    const refused = await assertRejects(() => pass(sides), SyncVaultError);
    assertEquals(refused.problem, "device_not_a_vault");
  }
  assertEquals((await contents(remote)).size, 7, "the backend keeps everything");
});

Deno.test("sync pass: hostile: a backend file cut short or changed is refused by name and never imported", async () => {
  const deviceA = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(deviceA);
  await deviceA.create(chunk(REPLICA_A, 2), utf8("board chunk 2"));
  const sidesA = await sidesOf(deviceA, remote);
  await fullPass(sidesA);
  // One file is cut short partway, as a half-written upload a backend kept; another has one byte
  // changed, as a tampered one.
  const cut = await remote.read(chunk(REPLICA_A, 1));
  await remote.remove(chunk(REPLICA_A, 1));
  await remote.create(chunk(REPLICA_A, 1), cut.subarray(0, cut.byteLength - 5));
  const changed = await remote.read("blobs/abcd.png");
  changed[changed.byteLength - 1] = (changed[changed.byteLength - 1] ?? 0) ^ 0xff;
  await remote.remove("blobs/abcd.png");
  await remote.create("blobs/abcd.png", changed);
  const deviceB = new MemoryStorage();
  const sidesB = await sidesOf(deviceB, remote);
  const report = await fullPass(sidesB);
  assertEquals(report.refused.map((file) => [file.path, file.code]).sort(), [
    ["blobs/abcd.png", "sync.file-refused"],
    [chunk(REPLICA_A, 1), "sync.file-refused"],
  ]);
  assert(report.refused.every((file) => file.reason.includes(file.path)), "refused by name");
  await assertRejects(() => deviceB.read(chunk(REPLICA_A, 1)), StorageMissingError);
  await assertRejects(() => deviceB.read("blobs/abcd.png"), StorageMissingError);
  assertEquals(report.downloaded, 6, "every other file came");
  assertFalse(sidesB.record.paths.has(chunk(REPLICA_A, 1)), "a refused file is tried again");
});

Deno.test("sync pass: a connection dropped mid-upload stops the pass, and the next one finishes it", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  let drops = 1;
  const flaky = new InterceptedStorage(remote, (operation, path) => {
    if (operation === "create" && path === `${BOARD}/snapshots/aaaa.snap` && drops > 0) {
      drops -= 1;
      throw new StorageFailedError("failed", "the storage server dropped the connection");
    }
  });
  const records = new MemoryStorage();
  const sides = await sidesOf(local, flaky, records, 1);
  await assertRejects(() => fullPass(sides), StorageFailedError);
  await assertRejects(() => remote.read(`${BOARD}/snapshots/aaaa.snap`), StorageMissingError);
  // What landed is on the record; the next pass sends the rest and nothing twice.
  await sides.record.save();
  const landed = sides.record.paths.size;
  assert(landed >= 1 && landed < 7, `${landed} files landed before the drop`);
  const next = await fullPass(await sidesOf(local, flaky, records, 1));
  assertEquals(next.uploaded, 7 - landed);
  assertEquals(await contents(remote).then((files) => files.size), 7);
});

Deno.test("sync pass: an upload whose answer was lost is on both sides the next time", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const lostAnswer = new InterceptedStorage(remote);
  lostAnswer.create = async (path, data) => {
    await remote.create(path, data);
    if (path === "blobs/abcd.png") {
      throw new StorageFailedError("failed", "the connection dropped before the answer");
    }
  };
  const sides = await sidesOf(local, lostAnswer);
  await assertRejects(() => fullPass(sides), StorageFailedError);
  const next = await fullPass(sides);
  assert(sides.record.paths.has("blobs/abcd.png"));
  assertEquals(next.refused, []);
});

Deno.test("sync pass: a vault moved while syncing stops the pass with nothing removed from the backend", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const sides = await sidesOf(local, remote);
  await fullPass(sides);
  // The folder goes while the pass walks it: the walk sees it half, then the check says moved.
  const moving = new InterceptedStorage(local, (operation, path) => {
    if (operation === "list" && path === "docs") local.takeAway("moved");
  });
  const moved = await assertRejects(
    () => fullPass({ ...sides, local: moving }),
    VaultFenceError,
  );
  assertEquals(moved.problem, "vault_moved");
  assertEquals((await contents(remote)).size, 7);
  await assertRejects(() => pushPass({ ...sides, local: moving }), VaultFenceError);
});

Deno.test("sync pass: a file removed here between the list and its read is passed over", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const racing = new InterceptedStorage(local, async (operation, path) => {
    if (operation === "read" && path === chunk(REPLICA_A, 1)) await local.remove(path);
  });
  const sides = await sidesOf(racing, remote);
  const report = await fullPass(sides);
  assertEquals(report.uploaded, 6);
  assertFalse(sides.record.paths.has(chunk(REPLICA_A, 1)));
});

Deno.test("sync pass: a file past the backend's limit is refused by name, and the rest go", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage({ maxFileBytes: 200 });
  await makeVault(local);
  await local.create("blobs/large.png", new Uint8Array(400));
  await local.create(chunk(REPLICA_A, 2), utf8("chunk 2"));
  await local.remove(chunk(REPLICA_A, 1));
  const sides = await sidesOf(local, remote);
  const report = await fullPass(sides);
  assertEquals(report.refused.map((file) => [file.path, file.code]), [
    ["blobs/large.png", "storage.too-large"],
  ]);
  assertEquals(report.uploaded, 7);
});

Deno.test("sync pass: a record kept between runs means a restart copies nothing again", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  const records = new MemoryStorage();
  await makeVault(local);
  const first = await sidesOf(local, remote, records);
  await fullPass(first);
  await first.record.save();
  const key = await SyncKey.from(keyBytes(1));
  const restarted = await fullPass({
    local,
    remote,
    key,
    record: await SyncRecord.load(records, key.checkHex),
  });
  assertEquals([restarted.uploaded, restarted.downloaded, restarted.removed], [0, 0, 0]);
});

/**
 * Bytes that start like a chunk of `format`, with `fill` after: enough for the sync pass, which
 * reads only the magic and the format byte.
 */
function chunkOf(format: number, fill = 0): Uint8Array {
  return Uint8Array.from([0x4e, 0x54, 0x43, 0x48, format, 0, 0, 0, ...new Array(40).fill(fill)]);
}

Deno.test("sync pass: a chunk older than format 3 that arrives is refused by name and never written (ADR-0444)", async () => {
  const deviceA = new MemoryStorage();
  const remote = new MemoryStorage();
  const deviceB = new MemoryStorage();
  await makeVault(deviceA);
  const laptop = await sidesOf(deviceA, remote);
  await fullPass(laptop);
  // Another device (or anyone with the backend) adds a format 2 chunk and a format 3 one.
  const older = chunk(REPLICA_B, 1);
  const current = chunk(REPLICA_B, 2);
  await remote.create(older, await laptop.key.seal(older, chunkOf(2)));
  await remote.create(current, await laptop.key.seal(current, chunkOf(3)));
  const report = await fullPass(await sidesOf(deviceB, remote));
  assertEquals(report.refused.map((file) => file.path), [older]);
  assertEquals(report.refused[0]?.code, "sync.file-refused");
  const held = await contents(deviceB);
  assertFalse(held.has(older), "the older chunk is not written here");
  assert(held.has(current), "a current chunk arrives with the rest");
  assert(held.has(MANIFEST_PATH));
});

Deno.test("sync pass: a chunk already on this device's disk from before format 3 is left, and sent on", async () => {
  const local = new MemoryStorage();
  const remote = new MemoryStorage();
  await makeVault(local);
  const own = chunk(REPLICA_A, 2);
  await local.create(own, chunkOf(2));
  const report = await fullPass(await sidesOf(local, remote));
  assertEquals(report.refused, []);
  assert((await contents(remote)).has(own), "this device's own chunk is not lost");
});

Deno.test("isOlderChunk: only a chunk path with the chunk magic and a format below 3", () => {
  const path = chunk(REPLICA_A, 4);
  assertEquals(
    [chunkOf(1), chunkOf(2), chunkOf(3), chunkOf(4)].map((bytes) => isOlderChunk(path, bytes)),
    [true, true, false, false],
  );
  // Not a chunk path, no magic, or too short: not judged here, the vault names the damage.
  assertFalse(isOlderChunk("docs/x/doc.json", chunkOf(2)));
  assertFalse(isOlderChunk(`${BOARD}/changes/${REPLICA_A}/000001.chg.part`, chunkOf(2)));
  assertFalse(isOlderChunk(path, utf8("board chunk 1")));
  assertFalse(isOlderChunk(path, new Uint8Array([0x4e, 0x54, 0x43, 0x48])));
  assertFalse(isOlderChunk(path, new Uint8Array()));
  for (const hostile of ["changes/../x/1.chg", "changes//1.chg", "__proto__", "constructor"]) {
    assertFalse(isOlderChunk(hostile, chunkOf(0)), hostile);
  }
});
