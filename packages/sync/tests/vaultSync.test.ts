/**
 * Keeping one vault in step with one backend (#1423): the statuses it tells, its timers, its
 * retries waiting longer each time, asks made during a pass run as one, and a stop that lets the
 * pass running end.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { eventually } from "#test-kit";
import { StorageFailedError, type VaultStorage } from "@notorious/storage";
import { MemoryStorage } from "@notorious/storage/memory";
import { DisposedError } from "@notorious/validation/errors";
import {
  MAX_LISTED_REFUSALS,
  SyncKey,
  type SyncStatus,
  type SyncTiming,
  VaultSync,
} from "../module.ts";
import { chunk, InterceptedStorage, keyBytes, makeVault, REPLICA_A, utf8 } from "./syncKit.ts";

/**
 * Timers long enough that no timer pass runs while a test looks.
 */
const SLOW: SyncTiming = {
  fullEveryMs: 3_600_000,
  pushEveryMs: 3_600_000,
  retryFirstMs: 1_000,
  retryMostMs: 8_000,
};

/**
 * A sync of a fresh vault to `remote`, telling its statuses to `heard`.
 */
async function syncOf(
  remote: () => Promise<VaultStorage>,
  heard: SyncStatus[],
  options: { timing?: SyncTiming; key?: number; local?: MemoryStorage; clock?: () => number } = {},
): Promise<{ sync: VaultSync; local: MemoryStorage; records: MemoryStorage }> {
  const local = options.local ?? new MemoryStorage();
  if (options.local === undefined) await makeVault(local);
  const records = new MemoryStorage();
  const sync = new VaultSync({
    local,
    records,
    key: await SyncKey.from(keyBytes(options.key ?? 1)),
    openRemote: remote,
    timing: options.timing ?? SLOW,
    onStatus: (status) => heard.push(status),
    ...(options.clock === undefined ? {} : { now: options.clock }),
  });
  return { sync, local, records };
}

Deno.test("vault sync: the first pass says syncing then synced, and keeps its record", async () => {
  const remote = new MemoryStorage();
  const heard: SyncStatus[] = [];
  const { sync, records } = await syncOf(() => Promise.resolve(remote), heard, {
    clock: () => 1_000,
  });
  try {
    const status = await sync.start();
    assertEquals(heard.map((each) => each.state), ["syncing", "synced"]);
    assertEquals(status, sync.status);
    assertEquals([status.syncedAt, status.reason, status.refusedCount], [1_000, null, 0]);
    assertEquals((await records.list("")).map((entry) => entry.name), ["000001.record"]);
  } finally {
    await sync.stop();
  }
});

Deno.test("vault sync: a backend that cannot be reached is offline, tried again later each time", async () => {
  // The clock stands still at 0, so each retry's time is the wait itself.
  let reachable = false;
  const remote = new MemoryStorage();
  const heard: SyncStatus[] = [];
  const { sync } = await syncOf(
    () => {
      if (reachable) return Promise.resolve(remote);
      return Promise.reject(
        new StorageFailedError("failed", "the storage server could not be reached"),
      );
    },
    heard,
    { clock: () => 0 },
  );
  try {
    const first = await sync.start();
    assertEquals(first.state, "offline");
    assertEquals(first.reason, "the storage server could not be reached");
    assertEquals(first.code, "storage.failed");
    assertEquals(first.retryAt, 1_000);
    assertEquals((await sync.run("push")).retryAt, 2_000, "the wait doubles");
    assertEquals((await sync.run("push")).retryAt, 4_000);
    assertEquals((await sync.run("push")).retryAt, 8_000);
    assertEquals((await sync.run("push")).retryAt, 8_000, "up to the longest wait");
    reachable = true;
    const back = await sync.run("push");
    assertEquals([back.state, back.retryAt, back.reason], ["synced", null, null]);
  } finally {
    await sync.stop();
  }
});

Deno.test("vault sync: the wrong key is refused, said in one sentence, and tried at the full pass's pace", async () => {
  const remote = new MemoryStorage();
  const other = new MemoryStorage();
  await makeVault(other);
  const theirs = await syncOf(() => Promise.resolve(remote), [], { key: 2, local: other });
  await theirs.sync.start();
  await theirs.sync.stop();
  const heard: SyncStatus[] = [];
  const { sync } = await syncOf(() => Promise.resolve(remote), heard, { clock: () => 0 });
  try {
    const status = await sync.start();
    assertEquals(status.state, "refused");
    assertEquals(status.code, "sync.key-refused");
    assert(status.reason?.includes("another key"));
    assertEquals(status.retryAt, SLOW.fullEveryMs);
    // Nothing in a status holds the key.
    assert(!JSON.stringify(heard).includes(String(keyBytes(1))));
  } finally {
    await sync.stop();
  }
});

Deno.test("vault sync: asks made during a pass run as one pass after it", async () => {
  const remote = new MemoryStorage();
  let release = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  let passes = 0;
  const slow = new InterceptedStorage(remote, async (operation, path) => {
    if (operation === "list" && path === "") {
      passes += 1;
      if (passes === 1) await gate;
    }
  });
  const { sync } = await syncOf(() => Promise.resolve(slow), []);
  try {
    const first = sync.start();
    const asks = [sync.run("push"), sync.run("push"), sync.run("full")];
    release();
    const statuses = await Promise.all([first, ...asks]);
    assert(statuses.every((status) => status.state === "synced"));
    assertEquals(passes, 2, "the three asks ran as one full pass");
  } finally {
    await sync.stop();
  }
});

Deno.test("vault sync: the push timer sends a save without being asked", async () => {
  const remote = new MemoryStorage();
  const { sync, local } = await syncOf(() => Promise.resolve(remote), [], {
    timing: { fullEveryMs: 3_600_000, pushEveryMs: 20, retryFirstMs: 20, retryMostMs: 40 },
  });
  try {
    await sync.start();
    await local.create(chunk(REPLICA_A, 2), utf8("saved after the first pass"));
    await eventually(
      () => remote.read(chunk(REPLICA_A, 2)).then(() => true, () => false),
      "the timer's push",
    );
  } finally {
    await sync.stop();
  }
});

Deno.test("vault sync: a stop lets the pass running end, and refuses any after it", async () => {
  const remote = new MemoryStorage();
  const { sync } = await syncOf(() => Promise.resolve(remote), []);
  const running = sync.start();
  await sync.stop();
  assertEquals((await running).state, "synced");
  await assertRejects(() => sync.run("push"), DisposedError);
  await sync.stop();
});

Deno.test("vault sync: a status lists at most twenty refused files by name, and counts them all", async () => {
  const deviceA = new MemoryStorage();
  await makeVault(deviceA);
  for (let i = 2; i <= 30; i++) await deviceA.create(chunk(REPLICA_A, i), utf8(`chunk ${i}`));
  const remote = new MemoryStorage();
  const sender = await syncOf(() => Promise.resolve(remote), [], { local: deviceA });
  await sender.sync.start();
  await sender.sync.stop();
  // Every chunk on the backend is cut short.
  for (let i = 1; i <= 30; i++) {
    const bytes = await remote.read(chunk(REPLICA_A, i));
    await remote.remove(chunk(REPLICA_A, i));
    await remote.create(chunk(REPLICA_A, i), bytes.subarray(0, 40));
  }
  const { sync } = await syncOf(() => Promise.resolve(remote), [], { local: new MemoryStorage() });
  try {
    const status = await sync.start();
    assertEquals(status.state, "synced");
    assertEquals(status.refusedCount, 30);
    assertEquals(status.refused.length, MAX_LISTED_REFUSALS);
  } finally {
    await sync.stop();
  }
});
