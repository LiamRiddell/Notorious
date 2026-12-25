/**
 * App state answered from memory (#1469): a setting saved a moment ago is read back without
 * waiting for the store's disk commit, a write that fails is not remembered, and memory is
 * bounded. The slow commit is a gate the test holds shut, so a read that waited would never end.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  type AppState,
  AppStateError,
  CachedAppState,
  KvAppState,
  MemoryAppState,
  SETTING_TEXT_KEPT,
  type VaultRecord,
} from "../module.ts";

const RECORD: VaultRecord = {
  id: "01JB8Q6Z3V4K5M6N7P8Q9R0S1T",
  path: "/home/a/vault",
  name: "Work",
  lastOpened: "2026-10-04T12:00:00.000Z",
};

/**
 * A store that counts its reads, can hold its writes shut and read slowly, and can fail them.
 */
class GatedStore implements AppState {
  readonly inner = new MemoryAppState();
  reads = 0;
  writes = 0;
  failWrites = false;
  // While set, a write waits for it, as a commit waiting on the disk does.
  writeGate: Promise<void> | null = null;
  // While set, a read waits for it, as a read queued behind a commit does.
  readGate: Promise<void> | null = null;

  listVaults() {
    return this.inner.listVaults();
  }
  getVault(id: string) {
    return this.inner.getVault(id);
  }
  putVault(record: VaultRecord) {
    return this.inner.putVault(record);
  }
  forgetVault(id: string) {
    return this.inner.forgetVault(id);
  }
  async getSetting(key: string): Promise<unknown> {
    this.reads += 1;
    const value = await this.inner.getSetting(key);
    await this.readGate;
    return value;
  }
  async setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    this.writes += 1;
    // Whether it fails is settled when it is asked, as a full disk is.
    const fails = this.failWrites;
    await this.writeGate;
    if (fails) throw new AppStateError("the disk is full");
    await this.inner.setSetting(key, value);
  }
  async dropSettings(prefix: string): Promise<void> {
    const fails = this.failWrites;
    await this.writeGate;
    if (fails) throw new AppStateError("the disk is full");
    await this.inner.dropSettings(prefix);
  }
  close(): void {
    this.inner.close();
  }
}

/**
 * A gate and the function that opens it.
 */
function gate(): { readonly shut: Promise<void>; readonly open: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { shut: promise, open: resolve };
}

Deno.test("a setting is read back at once while its write waits for the disk", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  const commit = gate();
  store.writeGate = commit.shut;
  const writing = state.setSetting("boardCamera.bplan", "left");
  // The read does not wait for the commit: it would never end with the gate shut.
  assertEquals(await state.getSetting("boardCamera.bplan"), "left");
  assertEquals(store.reads, 0);
  commit.open();
  await writing;
  assertEquals(await store.inner.getSetting("boardCamera.bplan"), "left");
});

Deno.test("a setting read once is answered from memory, a missing one too", async () => {
  const store = new GatedStore();
  await store.inner.setSetting("appearance.theme", "dark");
  const state = new CachedAppState(store);
  assertEquals(await state.getSetting("appearance.theme"), "dark");
  assertEquals(await state.getSetting("appearance.theme"), "dark");
  assertEquals(await state.getSetting("appearance.density"), undefined);
  assertEquals(await state.getSetting("appearance.density"), undefined);
  assertEquals(store.reads, 2);
});

Deno.test("a write that fails rejects and is not remembered", async () => {
  const store = new GatedStore();
  await store.inner.setSetting("appearance.theme", "dark");
  const state = new CachedAppState(store);
  assertEquals(await state.getSetting("appearance.theme"), "dark");
  store.failWrites = true;
  await assertRejects(() => state.setSetting("appearance.theme", "light"), AppStateError);
  // Memory forgot the value the file never held, so the file's own answer is read.
  assertEquals(await state.getSetting("appearance.theme"), "dark");
});

Deno.test("a write that fails does not forget a later write of the same key", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  const commit = gate();
  store.writeGate = commit.shut;
  store.failWrites = true;
  const first = state.setSetting("appearance.theme", "light");
  const failed = assertRejects(() => first, AppStateError);
  store.failWrites = false;
  const second = state.setSetting("appearance.theme", "dark");
  commit.open();
  await failed;
  await second;
  assertEquals(await state.getSetting("appearance.theme"), "dark");
  assertEquals(store.reads, 0);
});

Deno.test("a read that was slow does not overwrite a newer write", async () => {
  const store = new GatedStore();
  await store.inner.setSetting("appearance.theme", "old");
  const state = new CachedAppState(store);
  const slow = gate();
  store.readGate = slow.shut;
  const reading = state.getSetting("appearance.theme");
  await state.setSetting("appearance.theme", "new");
  slow.open();
  // The read began before the write, so it may answer either; memory keeps the write.
  assert(["old", "new"].includes(String(await reading)));
  assertEquals(await state.getSetting("appearance.theme"), "new");
});

Deno.test("memory holds at most the limit and lets the oldest setting go", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store, 2);
  await state.setSetting("a.one", 1);
  await state.setSetting("a.two", 2);
  await state.setSetting("a.three", 3);
  store.reads = 0;
  assertEquals(await state.getSetting("a.three"), 3);
  assertEquals(await state.getSetting("a.two"), 2);
  assertEquals(store.reads, 0);
  // The oldest was let go but is still kept by the store, so it still reads right.
  assertEquals(await state.getSetting("a.one"), 1);
  assertEquals(store.reads, 1);
});

Deno.test("a text too long for memory is always read from the store", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  const long = "x".repeat(SETTING_TEXT_KEPT + 1);
  await state.setSetting("note.long", long);
  store.reads = 0;
  assertEquals(await state.getSetting("note.long"), long);
  assertEquals(await state.getSetting("note.long"), long);
  assertEquals(store.reads, 2);
  // A short text replaced by a long one leaves no stale short text behind.
  await state.setSetting("note.long", "short");
  await state.setSetting("note.long", long);
  assertEquals(await state.getSetting("note.long"), long);
});

Deno.test("keys are checked as the store checks them, and prototype names are plain keys", async () => {
  const state = new CachedAppState(new GatedStore());
  await assertRejects(() => state.getSetting("__proto__"), AppStateError);
  await assertRejects(() => state.setSetting("Bad key", 1), AppStateError);
  await assertRejects(() => state.getSetting("a".repeat(101)), AppStateError);
  await assertRejects(() => state.getSetting(""), AppStateError);
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      if (word.startsWith("_")) {
        await assertRejects(() => state.setSetting(word, 1), AppStateError);
        continue;
      }
      assertEquals(await state.getSetting(word), undefined, word);
      await state.setSetting(word, word);
      assertEquals(await state.getSetting(word), word);
    }
  });
});

Deno.test("vault records pass straight to the store", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  await state.putVault(RECORD);
  assertEquals(await state.getVault(RECORD.id), RECORD);
  assertEquals(await state.listVaults(), [RECORD]);
  await state.forgetVault(RECORD.id);
  assertEquals(await state.listVaults(), []);
});

Deno.test("over the state file, a setting survives the app closing", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-cached-state-" });
  try {
    const first = new CachedAppState(await KvAppState.open(folder));
    await first.setSetting("boardCamera.bplan", '{"x":1,"y":2,"zoom":1}');
    assertEquals(await first.getSetting("boardCamera.bplan"), '{"x":1,"y":2,"zoom":1}');
    first.close();
    first.close();
    const second = new CachedAppState(await KvAppState.open(folder));
    assertEquals(await second.getSetting("boardCamera.bplan"), '{"x":1,"y":2,"zoom":1}');
    second.close();
    assert((await Deno.stat(join(folder, "state.kv"))).isFile);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("CachedAppState: dropped settings are gone from memory and store, and others stay", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  await state.setSetting("lastLooked.va.b1", "one");
  await state.setSetting("lastLooked.vab.b1", "other vault");
  await state.dropSettings("lastLooked.va");
  assertEquals(await state.getSetting("lastLooked.va.b1"), undefined);
  assertEquals(await store.inner.getSetting("lastLooked.va.b1"), undefined);
  assertEquals(await state.getSetting("lastLooked.vab.b1"), "other vault");
});

Deno.test("CachedAppState: a read on its way when settings are dropped is not remembered", async () => {
  const store = new GatedStore();
  await store.inner.setSetting("lastLooked.va.b1", "one");
  const state = new CachedAppState(store);
  const read = gate();
  store.readGate = read.shut;
  const early = state.getSetting("lastLooked.va.b1");
  await state.dropSettings("lastLooked.va");
  read.open();
  assertEquals(await early, "one");
  assertEquals(await state.getSetting("lastLooked.va.b1"), undefined);
});

Deno.test("CachedAppState: a read made while the store still drops is not remembered", async () => {
  const store = new GatedStore();
  await store.inner.setSetting("lastLooked.va.b1", "one");
  const state = new CachedAppState(store);
  const commit = gate();
  store.writeGate = commit.shut;
  const dropping = state.dropSettings("lastLooked.va");
  assertEquals(await state.getSetting("lastLooked.va.b1"), "one");
  commit.open();
  await dropping;
  assertEquals(await state.getSetting("lastLooked.va.b1"), undefined);
});

Deno.test("CachedAppState: a drop the store fails rejects, and the store's value is still read", async () => {
  const store = new GatedStore();
  const state = new CachedAppState(store);
  await state.setSetting("lastLooked.va.b1", "one");
  store.failWrites = true;
  await assertRejects(() => state.dropSettings("lastLooked.va"), AppStateError);
  assertEquals(await state.getSetting("lastLooked.va.b1"), "one");
});
