import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { ArgumentError, FormatError, LimitExceededError } from "@notorious/validation/errors";
import {
  chunkName,
  FileHeldStore,
  HELD_FILE,
  HELD_FOLDER,
  HeldChunks,
  heldPathProblem,
  type HeldStore,
  MAX_HELD_CHUNKS,
} from "../module.ts";

/**
 * This device's chunks held back from sync (ADR-0444, #1680 part d): the list is checked on every
 * way in, kept across restarts, and a record that does not read stops sync rather than letting a
 * held chunk go.
 */

const REPLICA = "01JB8Q00000000000000000AAA";
const OTHER = "01JB8Q00000000000000000BBB";
const DOCUMENT = "01JB8Q00000000000000000DDD";

const own = (number: number, document: string = DOCUMENT) =>
  `docs/${document}/changes/${REPLICA}/${chunkName(number)}`;

class MemoryHeld implements HeldStore {
  record: unknown = [];
  writes = 0;
  failing = false;
  read(): Promise<unknown> {
    return Promise.resolve(this.record);
  }
  write(paths: readonly string[]): Promise<void> {
    if (this.failing) return Promise.reject(new Error("the disk is full"));
    this.record = [...paths];
    this.writes++;
    return Promise.resolve();
  }
}

Deno.test("held chunks: holds and releases this device's own chunks, in name order", async () => {
  const held = new HeldChunks(REPLICA, new MemoryHeld());
  assertEquals(await held.paths(), []);
  assertEquals(await held.hold([own(3), own(2)]), 2);
  assertEquals(await held.hold([own(2), own(4)]), 1, "only the new one counts");
  assertEquals(await held.paths(), [own(2), own(3), own(4)]);
  assertEquals(await held.release([own(2), own(9)]), 1, "a path not held is passed over");
  assertEquals(await held.paths(), [own(3), own(4)]);
  assertEquals(await held.hold([`tree/changes/${REPLICA}/${chunkName(1)}`]), 1);
  assertEquals(await held.hold([`threads/changes/${REPLICA}/${chunkName(1)}`]), 1);
});

Deno.test("held chunks: the record survives a restart, and nothing is written when nothing changed", async () => {
  const store = new MemoryHeld();
  await new HeldChunks(REPLICA, store).hold([own(2)]);
  assertEquals(store.writes, 1);
  const restarted = new HeldChunks(REPLICA, store);
  assertEquals(await restarted.paths(), [own(2)]);
  await restarted.hold([own(2)]);
  await restarted.release([own(7)]);
  assertEquals(store.writes, 1);
});

Deno.test("held chunks: hostile: only a chunk of this device's own folder can be held, all or none", async () => {
  const held = new HeldChunks(REPLICA, new MemoryHeld());
  const hostile = [
    "",
    "/etc/passwd",
    `../x/changes/${REPLICA}/000001.chg`,
    `docs/${DOCUMENT}/changes/${OTHER}/000001.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/000001.chg/`,
    `docs/${DOCUMENT}/changes/${REPLICA}/../${REPLICA}/000001.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/1.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/0000001.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/000000.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/000001.CHG`,
    `docs/${DOCUMENT}/snapshots/${"a".repeat(64)}.snap`,
    `docs/${DOCUMENT.toLowerCase()}/changes/${REPLICA}/000001.chg`,
    `docs/${DOCUMENT.slice(1)}/changes/${REPLICA}/000001.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA.toLowerCase()}/000001.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}/000001.chg\0`,
    `docs/${DOCUMENT}/changes/${REPLICA}/٠٠٠٠٠١.chg`,
    `docs/${DOCUMENT}/changes/${REPLICA}∕000001.chg`,
    `blobs/${"a".repeat(64)}`,
    "notorious.json",
    `docs/${DOCUMENT}/changes/${REPLICA}/${chunkName(1)}/extra`,
    "x".repeat(10_000),
    ...PROTOTYPE_WORDS,
    ...PROTOTYPE_WORDS.map((word) => `docs/${word}/changes/${REPLICA}/${chunkName(1)}`),
  ];
  for (const path of hostile) {
    assert(heldPathProblem(path, REPLICA) !== null, path.slice(0, 60));
    await assertRejects(() => held.hold([own(2), path]), ArgumentError);
    await assertRejects(() => held.release([own(2), path]), ArgumentError);
  }
  assertEquals(await held.paths(), [], "a refused call held nothing");
  // A value that is not a string is refused by name, not thrown on.
  await assertRejects(() => Reflect.apply(held.hold, held, [[42]]), ArgumentError);
});

Deno.test("held chunks: the bound is real and a refused call changes nothing", async () => {
  const store = new MemoryHeld();
  const held = new HeldChunks(REPLICA, store);
  const many = Array.from({ length: MAX_HELD_CHUNKS }, (_, index) => own(index + 1));
  assertEquals(await held.hold(many), MAX_HELD_CHUNKS);
  await assertRejects(() => held.hold([own(MAX_HELD_CHUNKS + 1)]), LimitExceededError);
  assertEquals((await held.paths()).length, MAX_HELD_CHUNKS);
  assertEquals(store.writes, 1);
});

Deno.test("held chunks: a failed write leaves the list as it was, and the next change goes through", async () => {
  const store = new MemoryHeld();
  const held = new HeldChunks(REPLICA, store);
  await held.hold([own(1)]);
  store.failing = true;
  await assertRejects(() => held.hold([own(2)]), Error, "the disk is full");
  assertEquals(await held.paths(), [own(1)]);
  store.failing = false;
  await held.hold([own(3)]);
  assertEquals(await held.paths(), [own(1), own(3)]);
});

Deno.test("held chunks: changes asked for at once are kept in order, none lost", async () => {
  const store = new MemoryHeld();
  const held = new HeldChunks(REPLICA, store);
  await Promise.all(Array.from({ length: 20 }, (_, index) => held.hold([own(index + 1)])));
  assertEquals((await held.paths()).length, 20);
  assertEquals(Array.isArray(store.record) ? store.record.length : -1, 20);
});

Deno.test("held chunks: a record that does not read stops the answer, never reads as empty", async () => {
  const damaged: unknown[] = [
    "text",
    { paths: [] },
    [42],
    [`docs/${DOCUMENT}/changes/${OTHER}/000001.chg`],
    ["../../x"],
    Array.from({ length: MAX_HELD_CHUNKS + 1 }, (_, index) => own(index + 1)),
  ];
  for (const record of damaged) {
    const store = new MemoryHeld();
    store.record = record;
    const held = new HeldChunks(REPLICA, store);
    const error = await assertRejects(() => held.paths(), FormatError);
    assertEquals(error.code, "vault.record-refused");
    await assertRejects(() => held.hold([own(1)]), FormatError);
  }
});

Deno.test("held chunks: the file in the app data folder: written whole, read back, damage refused", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-held-" });
  try {
    const folder = join(base, "journal");
    const first = new HeldChunks(REPLICA, new FileHeldStore(folder));
    assertEquals(await first.paths(), [], "no record yet means nothing is held");
    await first.hold([own(2), own(1)]);
    const again = new HeldChunks(REPLICA, new FileHeldStore(folder));
    assertEquals(await again.paths(), [own(1), own(2)]);
    const file = join(folder, HELD_FOLDER, HELD_FILE);
    assertEquals(JSON.parse(await Deno.readTextFile(file)).format, 1);
    // No half-written record is left behind.
    const names = [];
    for await (const entry of Deno.readDir(join(folder, HELD_FOLDER))) names.push(entry.name);
    assertEquals(names, [HELD_FILE]);
    // Damage of each kind is refused by name, and nothing is sent in its place.
    for (const text of ["", "{", "[]", '{"format":2,"paths":[]}', '{"format":1,"paths":"x"}']) {
      await Deno.writeTextFile(file, text);
      await assertRejects(
        () => new HeldChunks(REPLICA, new FileHeldStore(folder)).paths(),
        FormatError,
      );
    }
    await Deno.writeTextFile(file, "x".repeat(5 * 1024 * 1024));
    await assertRejects(
      () => new HeldChunks(REPLICA, new FileHeldStore(folder)).paths(),
      FormatError,
    );
  } finally {
    await removeWithRetry(base);
  }
});
