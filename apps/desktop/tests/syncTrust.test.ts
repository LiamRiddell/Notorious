/**
 * Sync trusts nothing (ADR-0444, #1680): the sync worker parses no vault content, so a file gone
 * from one side counts as removed only on the vault worker's word, asked on a real message port
 * and answered from real signed chunks. The security review's case A, on in-memory storage and
 * through real HTTP to a fake S3 bucket and a fake WebDAV server: the backend drops a chunk no
 * snapshot holds and plants a higher number, and the chunk ends on the backend again and on a new
 * device, with the board whole there.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  type OpenStorage,
  StorageFailedError,
  StorageMissingError,
  type VaultStorage,
} from "@notorious/storage";
import { FAKE_S3, FakeS3Server } from "@notorious/storage-s3/fake";
import { FAKE_DAV, FakeWebDavServer } from "@notorious/storage-webdav/fake";
import {
  fullPass,
  openBackend,
  PortWarden,
  pushPass,
  SYNC_BACKEND,
  SyncKey,
  SyncRecord,
  walkFiles,
} from "@notorious/sync";
import { read } from "@notorious/validation";
import {
  boardFolder,
  chunkName,
  createBoard,
  createVault,
  type DeviceIdentity,
  DocumentError,
  HeldChunks,
  type HeldStore,
  openBoard,
  serveWarden,
} from "@notorious/vault";
import { SchemaError } from "@notorious/model";
import "#sticky-kind";

const LAPTOP: DeviceIdentity = {
  replica: "01JB8Q00000000000000000AAA",
  seed: new Uint8Array(32).fill(1),
  name: "Laptop",
  plugins: {},
};
const NEW_DEVICE = "01JB8Q00000000000000000CCC";
const KEY = Uint8Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256);

/**
 * One device's side of a sync: its vault folder, its record, and a warden served by its own vault
 * worker's code over a real message channel.
 */
interface Device {
  readonly local: OpenStorage;
  pass(): ReturnType<typeof fullPass>;
  push(): ReturnType<typeof pushPass>;
  close(): void;
}

async function deviceOn(
  local: OpenStorage,
  remote: VaultStorage,
  held: () => Promise<readonly string[]> = () => Promise.resolve([]),
): Promise<Device> {
  const key = await SyncKey.from(KEY);
  const record = await SyncRecord.load(new MemoryStorage(), key.checkHex);
  const channel = new MessageChannel();
  serveWarden(channel.port2, { storage: () => local, held });
  const warden = new PortWarden(channel.port1, 30_000);
  return {
    local,
    pass: () => fullPass({ local, remote, key, record, warden }),
    push: () => pushPass({ local, remote, key, record, warden }),
    close: () => {
      warden.close();
      channel.port2.close();
    },
  };
}

/**
 * Case A against the backend `open` reaches: the laptop saves a board three times and syncs; the
 * backend drops chunk 2, which no snapshot holds, and plants bytes as chunk 9; the laptop's next
 * pass sends chunk 2 again and removes nothing, and a new device brings the whole board.
 */
async function caseA(open: () => Promise<VaultStorage>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-sync-trust-" });
  const devices: Device[] = [];
  try {
    const { storage } = await createVault(join(base, "laptop"), new Date(), null, null, LAPTOP);
    const { id, store, board } = await createBoard(storage, LAPTOP.replica);
    for (const block of ["n1", "n2", "n3"]) {
      board.addBlock({ id: block, kind: "note", x: 0, y: 0, w: 10, h: 10 });
      await store.save();
    }
    const changes = `${boardFolder(id)}/changes/${LAPTOP.replica}`;
    const dropped = `${changes}/${chunkName(2)}`;
    const planted = `${changes}/${chunkName(9)}`;
    const remote = await open();
    const laptop = await deviceOn(storage, remote);
    devices.push(laptop);
    await laptop.pass();
    // The backend drops a chunk no snapshot holds, and plants a higher number in its place.
    await remote.remove(dropped);
    await remote.create(planted, new TextEncoder().encode("planted"));
    const again = await laptop.pass();
    assertEquals(again.removed, 0);
    assert(
      again.refused.some((refused) => refused.path === planted),
      "the planted chunk is refused",
    );
    assertEquals((await walkFiles(storage)).has(planted), false);
    assert((await walkFiles(remote)).has(dropped), "the dropped chunk is on the backend again");
    // A new device brings the chunk, and the board opens whole there.
    const fresh = await deviceOn(new MemoryStorage(), remote);
    devices.push(fresh);
    await fresh.pass();
    assertEquals(await fresh.local.read(dropped), await storage.read(dropped));
    const opened = await openBoard(fresh.local, id, NEW_DEVICE);
    assertEquals([...opened.board.blocks().keys()].sort(), ["n1", "n2", "n3"]);
    // Every device holds the same doc.json, so none lists a conflict.
    assertEquals(opened.store.skipped.filter((file) => file.problem === "conflict"), []);
    // The warden is live on the port: once a signed snapshot holds them and the laptop
    // removes chunks 1 to 3 as compaction does, the pass removes them from the backend too.
    await store.compact();
    for (const number of [1, 2, 3]) await storage.remove(`${changes}/${chunkName(number)}`);
    const compacted = await laptop.pass();
    assertEquals(compacted.removed, 3);
    const left = await walkFiles(remote);
    assertEquals([1, 2, 3, 4].map((number) => left.has(`${changes}/${chunkName(number)}`)), [
      false,
      false,
      false,
      true,
    ]);
  } finally {
    for (const device of devices) device.close();
    await Deno.remove(base, { recursive: true });
  }
}

Deno.test("sync trust: case A: a chunk the backend drops comes back, on in-memory storage", async () => {
  const remote = new MemoryStorage();
  await caseA(() => Promise.resolve(remote));
});

Deno.test("sync trust: case A: a chunk the backend drops comes back, through an S3 bucket", async () => {
  const server = FakeS3Server.start();
  try {
    const backend = read(SYNC_BACKEND, {
      kind: "s3",
      options: { ...FAKE_S3, endpoint: server.endpoint },
    });
    await caseA(() => openBackend(backend));
  } finally {
    await server.close();
  }
});

Deno.test("sync trust: case A: a chunk the backend drops comes back, through a WebDAV server", async () => {
  const server = FakeWebDavServer.start();
  try {
    const backend = read(SYNC_BACKEND, {
      kind: "webdav",
      options: { url: server.url, username: FAKE_DAV.username, password: FAKE_DAV.password },
    });
    await caseA(() => openBackend(backend));
  } finally {
    await server.close();
  }
});

const PHONE = "01JB8Q00000000000000000BBB";

Deno.test("sync trust: case B: two devices holding different doc.json files both report the conflict", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-sync-trust-" });
  const devices: Device[] = [];
  try {
    const remote = new MemoryStorage();
    const { storage } = await createVault(join(base, "laptop"));
    const { id, store, board } = await createBoard(storage, LAPTOP.replica);
    board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await store.save();
    const laptop = await deviceOn(storage, remote);
    const phone = await deviceOn(new MemoryStorage(), remote);
    devices.push(laptop, phone);
    await laptop.pass();
    await phone.pass();
    // The phone holds a doc.json of other bytes: write-once, so no pass ever replaces either.
    const manifest = `${boardFolder(id)}/doc.json`;
    await phone.local.remove(manifest);
    const other = JSON.stringify({ format: 1, kind: "board" }) + "\n";
    await phone.local.create(manifest, new TextEncoder().encode(other));
    const onPhone = await openBoard(phone.local, id, PHONE);
    onPhone.board.addBlock({ id: "p1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await onPhone.store.save();
    await phone.pass();
    await laptop.pass();
    // Each device reads the other's chunk vouching for its own doc.json, and lists the conflict.
    const conflict = [{ path: manifest, problem: "conflict" }];
    for (const local of [storage, phone.local]) {
      const opened = await openBoard(local, id, local === storage ? LAPTOP.replica : PHONE);
      assertEquals(opened.store.skipped.filter((file) => file.problem === "conflict"), conflict);
    }
  } finally {
    for (const device of devices) device.close();
    await Deno.remove(base, { recursive: true });
  }
});

/**
 * A record of held chunks kept in memory, as the file in the app data folder keeps it.
 */
class MemoryHeld implements HeldStore {
  written: string[] = [];
  read(): Promise<unknown> {
    return Promise.resolve([...this.written]);
  }
  write(paths: readonly string[]): Promise<void> {
    this.written = [...paths];
    return Promise.resolve();
  }
}

/**
 * Case D against the backend `open` reaches: the laptop holds four of its chunks back, and
 * neither a full pass, a push pass nor a pass after a restart sends one; released, they go.
 */
async function caseD(open: () => Promise<VaultStorage>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-sync-held-" });
  const devices: Device[] = [];
  try {
    const remote = await open();
    const { storage } = await createVault(join(base, "laptop"), new Date(), null, null, LAPTOP);
    const { id, store, board } = await createBoard(storage, LAPTOP.replica);
    const changes = `${boardFolder(id)}/changes/${LAPTOP.replica}`;
    const held = [2, 3, 4].map((number) => `${changes}/${chunkName(number)}`);
    for (const block of ["n1", "n2", "n3"]) {
      board.addBlock({ id: block, kind: "note", x: 0, y: 0, w: 10, h: 10 });
      await store.save();
    }
    const record = new MemoryHeld();
    const registry = new HeldChunks(LAPTOP.replica, record);
    assertEquals(await registry.hold(held), 3);
    // A chunk of another device's folder is not this device's to hold, and holds nothing.
    let refused = false;
    try {
      await registry.hold([`${boardFolder(id)}/changes/${NEW_DEVICE}/${chunkName(1)}`]);
    } catch (error) {
      refused = error instanceof Error && error.name === "ArgumentError";
    }
    assert(refused);
    const laptop = await deviceOn(storage, remote, () => registry.paths());
    devices.push(laptop);
    await laptop.pass();
    const sent = async () => await walkFiles(remote);
    for (const path of held) assertEquals((await sent()).has(path), false, "full pass");
    assert((await sent()).has(`${changes}/${chunkName(1)}`), "chunk 1 is not held");
    // A later edit saved while held, then a push pass: still nothing held goes.
    board.addBlock({ id: "n4", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    const fifth = await store.save();
    assertEquals(fifth, `${changes}/${chunkName(5)}`);
    await registry.hold([`${changes}/${chunkName(5)}`]);
    await laptop.push();
    for (const path of [...held, `${changes}/${chunkName(5)}`]) {
      assertEquals((await sent()).has(path), false, "push pass");
    }
    // A restart: a new registry reads the record, a new device record and warden pass again.
    laptop.close();
    const restarted = new HeldChunks(LAPTOP.replica, record);
    assertEquals((await restarted.paths()).length, 4);
    const again = await deviceOn(storage, remote, () => restarted.paths());
    devices.push(again);
    await again.pass();
    await again.push();
    for (const path of [...held, `${changes}/${chunkName(5)}`]) {
      assertEquals((await sent()).has(path), false, "pass after a restart");
    }
    // A new device gets what was sent and nothing more: the board as the laptop sent it.
    const fresh = await deviceOn(new MemoryStorage(), remote);
    devices.push(fresh);
    await fresh.pass();
    const opened = await openBoard(fresh.local, id, NEW_DEVICE);
    assertEquals(opened.board.blockCount, 0);
    // Rebased and released, the chunks go.
    assertEquals(await restarted.release([...held, `${changes}/${chunkName(5)}`]), 4);
    await again.pass();
    for (const path of held) assertEquals((await sent()).has(path), true, "released");
  } finally {
    for (const device of devices) device.close();
    await Deno.remove(base, { recursive: true });
  }
}

Deno.test("sync trust: case D: a held chunk is never sent, on in-memory storage", async () => {
  const remote = new MemoryStorage();
  await caseD(() => Promise.resolve(remote));
});

Deno.test("sync trust: case D: a held chunk is never sent, through an S3 bucket", async () => {
  const server = FakeS3Server.start();
  try {
    const backend = read(SYNC_BACKEND, {
      kind: "s3",
      options: { ...FAKE_S3, endpoint: server.endpoint },
    });
    await caseD(() => openBackend(backend));
  } finally {
    await server.close();
  }
});

Deno.test("sync trust: case D: a held chunk is never sent, through a WebDAV server", async () => {
  const server = FakeWebDavServer.start();
  try {
    const backend = read(SYNC_BACKEND, {
      kind: "webdav",
      options: { url: server.url, username: FAKE_DAV.username, password: FAKE_DAV.password },
    });
    await caseD(() => openBackend(backend));
  } finally {
    await server.close();
  }
});

Deno.test("sync trust: case D: a held record that does not read stops the pass, and nothing is sent", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-sync-held-" });
  const devices: Device[] = [];
  try {
    const remote = new MemoryStorage();
    const { storage } = await createVault(join(base, "laptop"), new Date(), null, null, LAPTOP);
    await createBoard(storage, LAPTOP.replica);
    const record = new MemoryHeld();
    record.written = ["../../escape"];
    const registry = new HeldChunks(LAPTOP.replica, record);
    const laptop = await deviceOn(storage, remote, () => registry.paths());
    devices.push(laptop);
    await assertRejects(() => laptop.pass());
    assertEquals((await walkFiles(remote)).size, 0, "nothing reached the backend");
    // Mended, the next pass sends the vault.
    record.written = [];
    const registryMended = new HeldChunks(LAPTOP.replica, record);
    const mended = await deviceOn(storage, remote, () => registryMended.paths());
    devices.push(mended);
    await mended.pass();
    assert((await walkFiles(remote)).size > 0);
  } finally {
    for (const device of devices) device.close();
    await Deno.remove(base, { recursive: true });
  }
});

/**
 * A storage that fails the file creations after the first `allowed` ones, as a sync killed at that
 * step does, and passes everything else to `inner`.
 */
class KilledAfter implements OpenStorage {
  readonly inner: OpenStorage;
  allowed: number;
  constructor(inner: OpenStorage, allowed: number) {
    this.inner = inner;
    this.allowed = allowed;
  }
  list(folder: string) {
    return this.inner.list(folder);
  }
  read(path: string) {
    return this.inner.read(path);
  }
  async create(path: string, data: Uint8Array): Promise<void> {
    if (this.allowed-- <= 0) {
      throw new StorageFailedError("failed", "the sync was stopped at this step");
    }
    await this.inner.create(path, data);
  }
  remove(path: string) {
    return this.inner.remove(path);
  }
  assertInPlace() {
    return this.inner.assertInPlace();
  }
  reach() {
    return this.inner.reach();
  }
}

Deno.test("sync trust: a sync killed at each step never shows a pointed block without its content", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-sync-killed-" });
  const devices: Device[] = [];
  try {
    const remote = new MemoryStorage();
    const { storage } = await createVault(join(base, "laptop"), new Date(), null, null, LAPTOP);
    // The board is made first, so its folder sorts before its content's and a pass copies it
    // first: the worst order. Then the content half of a command, and the board half that names
    // its version in its group link.
    const main = await createBoard(storage, LAPTOP.replica);
    const content = await createBoard(storage, LAPTOP.replica);
    content.board.addBlock({ id: "c1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    await content.store.save();
    main.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
    main.store.document.commit(JSON.stringify({
      group: "ab".repeat(16),
      deps: [{ document: content.id, version: content.store.document.frontiers() }],
    }));
    await main.store.save();
    const laptop = await deviceOn(storage, remote);
    devices.push(laptop);
    await laptop.pass();
    let finished = false;
    let complete: OpenStorage = storage;
    for (let killed = 0; !finished && killed < 60; killed++) {
      const local = new MemoryStorage();
      const phone = await deviceOn(new KilledAfter(local, killed), remote);
      devices.push(phone);
      try {
        await phone.pass();
        finished = true;
        complete = local;
      } catch (error) {
        if (!(error instanceof StorageFailedError)) throw error;
      }
      await assertNeverPointedWithoutContent(local, main.id, content.id);
    }
    assert(finished, "a pass that is not killed finishes");
    assertEquals((await openBoard(complete, main.id, NEW_DEVICE)).board.block("n1")?.kind, "note");
  } finally {
    for (const device of devices) device.close();
    await Deno.remove(base, { recursive: true });
  }
});

/**
 * Opens the board on `local` as far as its files go: when its block is shown, the content it
 * names is here too.
 */
async function assertNeverPointedWithoutContent(
  local: OpenStorage,
  board: string,
  content: string,
): Promise<void> {
  let shown: boolean;
  try {
    shown = (await openBoard(local, board, NEW_DEVICE)).board.block("n1") !== undefined;
  } catch (error) {
    // A board whose files have not arrived, or whose changes have not, opens as nothing.
    const absent = error instanceof DocumentError || error instanceof StorageMissingError ||
      error instanceof SchemaError;
    if (!absent) throw error;
    return;
  }
  if (!shown) return;
  assertEquals((await openBoard(local, content, NEW_DEVICE)).board.block("c1")?.kind, "note");
}
