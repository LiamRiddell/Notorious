/**
 * @module
 * A board's migration in a vault, between devices that may run different builds (#1149,
 * ADR-0303): the migration is saved like any edit, survives a save that fails or a quit in the
 * middle of one, and a vault moved while it runs; a device that finds a board newer than it reads
 * stops writing and says why, keeping the edits it had made; a board that comes back below the
 * current schema is migrated again; and a schema nobody can read is refused, never overwritten.
 */
import "#sticky-kind";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  BOARD_MIGRATIONS,
  BOARD_SCHEMA,
  documentFromRoots,
  type GoldenJson,
  type GoldenRoots,
  migrateBoard,
  readGoldenFixture,
  readSchema,
  SchemaError,
} from "@notorious/model";
import {
  boardFolder,
  createVault,
  DocumentError,
  DocumentStore,
  openBoard,
  type VaultStorage,
} from "../module.ts";

const BOARD = "01JB8Q0000000000000000000A";
const DEVICE_A = "01JB8Q00000000000000000AAA";
const DEVICE_B = "01JB8Q00000000000000000BBB";

/**
 * Runs `run` with a vault made in a temporary folder, removed afterwards.
 */
async function withVault(
  run: (storage: VaultStorage, root: string) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-migrate-" });
  try {
    const root = join(base, "vault");
    await run((await createVault(root)).storage, root);
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

/**
 * The board frozen at `schema`, by the golden suite.
 */
async function frozen(schema: number): Promise<GoldenRoots> {
  const name = `v${String(schema).padStart(3, "0")}.json`;
  const url = new URL(`../../model/tests/fixtures/boards/${name}`, import.meta.url);
  return readGoldenFixture(await Deno.readTextFile(url)).roots;
}

/**
 * Saves the board frozen at `schema` into the vault as `replica`'s first chunk.
 */
async function writeOldBoard(
  storage: VaultStorage,
  replica: string,
  roots: GoldenRoots,
): Promise<void> {
  await DocumentStore.create(storage, boardFolder(BOARD), "board");
  const store = await DocumentStore.open(storage, boardFolder(BOARD), replica);
  store.document.import(documentFromRoots(roots).exportSnapshot());
  await store.save();
}

/**
 * Copies every file of `from` that `to` lacks, as a sync provider would.
 */
async function copyMissing(from: string, to: string): Promise<void> {
  for await (const entry of Deno.readDir(from)) {
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory) {
      await Deno.mkdir(target, { recursive: true });
      await copyMissing(source, target);
    } else if (!(await Deno.stat(target).then(() => true, () => false))) {
      await Deno.copyFile(source, target);
    }
  }
}

/**
 * Makes `store`'s board the next schema, as a newer build would, and saves it.
 */
async function makeNewer(store: DocumentStore): Promise<void> {
  const next = {
    from: BOARD_SCHEMA,
    describe: "a step of a newer build",
    apply: (root: { map(name: string): { set(key: string, value: string): void } }) =>
      root.map("meta").set("future", "yes"),
  };
  migrateBoard(store.document, [...BOARD_MIGRATIONS, next], BOARD_SCHEMA + 1);
  await store.save();
}

Deno.test("board migration: an older device that meets a newer board stops writing, and keeps its own edits", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-migrate-" });
  try {
    const older = await createVault(join(base, "older"));
    const newer = await createVault(join(base, "newer"));
    await writeOldBoard(older.storage, DEVICE_A, await frozen(BOARD_SCHEMA));
    await copyMissing(join(base, "older"), join(base, "newer"));
    const onOlder = await openBoard(older.storage, BOARD, DEVICE_A);
    const onNewer = await openBoard(newer.storage, BOARD, DEVICE_B);
    // The older device makes an edit that it has not saved when the news arrives.
    onOlder.board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    onOlder.board.commit();
    assert(onOlder.store.dirty);
    await makeNewer(onNewer.store);
    await copyMissing(join(base, "newer"), join(base, "older"));
    assertEquals(await onOlder.store.refresh(), 0, "nothing of the newer board is taken in");
    const refusal = onOlder.store.refusal;
    assert(refusal instanceof DocumentError);
    assertEquals(refusal.problem, "newer_format");
    assert(refusal.message.includes(`schema ${BOARD_SCHEMA + 1}`), refusal.message);
    assertEquals(readSchema(onOlder.store.document), BOARD_SCHEMA, "its board is as it was");
    assertEquals(onOlder.board.block("mine")?.kind, "note", "its own edit is still there");
    // The edit it had made was saved before the board was shut to it.
    assertEquals(onOlder.store.dirty, false);
    const saved = await Deno.readDir(
      join(base, "older", boardFolder(BOARD), "changes", DEVICE_A),
    );
    const names: string[] = [];
    for await (const entry of saved) names.push(entry.name);
    assertEquals(names.length, 2, "the board and the edit, two chunks");
    // From here it writes nothing and says why.
    onOlder.board.addBlock({ id: "late", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    onOlder.board.commit();
    await assertRejects(() => onOlder.store.save(), DocumentError, "newer Notorious");
    assertEquals(await onOlder.store.markSeen(), false);
    assertEquals(await onOlder.store.refresh(), 0, "and it stays shut");
    // Opening afresh is refused by name too.
    await assertRejects(() => openBoard(older.storage, BOARD, DEVICE_A), SchemaError, "newer");
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

/**
 * Roots that win a merge for the `meta` they hold: enough filler comes first that the number is
 * written after more operations than the board it joins has seen (the last write wins).
 */
function winning(roots: { blocks: GoldenRoots; meta: GoldenJson }): GoldenRoots {
  const blocks: Record<string, GoldenJson> = {};
  for (let at = 0; at < 3_000; at++) blocks[`filler${at}`] = { kind: "note" };
  return { blocks: { ...blocks, ...roots.blocks }, meta: roots.meta };
}

Deno.test("board migration: a schema nobody can read is set aside, and the board carries on as it was", async () => {
  await withVault(async (storage) => {
    await writeOldBoard(storage, DEVICE_A, await frozen(BOARD_SCHEMA));
    const opened = await openBoard(storage, BOARD, DEVICE_A);
    const hostile = await DocumentStore.open(storage, boardFolder(BOARD), DEVICE_B);
    const bad = documentFromRoots(
      winning({ blocks: {}, meta: { kind: "board", schema: "forty" } }),
    );
    hostile.document.import(bad.exportSnapshot());
    await hostile.save();
    assertEquals(await opened.store.refresh(), 0, "nothing of it is taken in");
    // Nothing is wrong with what this device holds, so it is not shut: the other device's file
    // is the one that is unreadable, and the vault lists it.
    assertEquals(opened.store.refusal, null);
    assertEquals(opened.store.unreadable?.problem, "bad_manifest");
    assertEquals(readSchema(opened.store.document), BOARD_SCHEMA);
    opened.board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    opened.board.commit();
    assertEquals(typeof await opened.store.save(), "string", "it still saves");
  });
});

Deno.test("board migration: checkSchema looks without taking anything in, and says shut, returned or fine", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-migrate-" });
  try {
    const older = await createVault(join(base, "older"));
    const newer = await createVault(join(base, "newer"));
    await writeOldBoard(older.storage, DEVICE_A, await frozen(BOARD_SCHEMA));
    await copyMissing(join(base, "older"), join(base, "newer"));
    const onOlder = await openBoard(older.storage, BOARD, DEVICE_A);
    const onNewer = await openBoard(newer.storage, BOARD, DEVICE_B);
    assertEquals(await onOlder.store.checkSchema(), "ok");
    await makeNewer(onNewer.store);
    // Another device's ordinary edit does not shut it, and is not taken in by looking.
    onOlder.board.addBlock({ id: "mine", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    onOlder.board.commit();
    await copyMissing(join(base, "newer"), join(base, "older"));
    assertEquals(await onOlder.store.checkSchema(), "refused");
    assertEquals(onOlder.store.refusal?.problem, "newer_format");
    assertEquals(onOlder.store.dirty, false, "its own edit was saved before it was shut");
    assertEquals(readSchema(onOlder.store.document), BOARD_SCHEMA, "and nothing was taken in");
    // Looking again changes nothing, and writes nothing more.
    onOlder.board.addBlock({ id: "late", kind: "note", x: 0, y: 0, w: 100, h: 100 });
    onOlder.board.commit();
    assertEquals(await onOlder.store.checkSchema(), "refused");
    assert(onOlder.store.dirty, "the late edit waits in memory");
    // The newer device's chunks go away: it is readable again.
    await Deno.remove(join(base, "older", boardFolder(BOARD), "changes", DEVICE_B), {
      recursive: true,
    });
    assertEquals(await onOlder.store.checkSchema(), "returned");
    assertEquals(onOlder.store.refusal, null);
    assertEquals(typeof await onOlder.store.save(), "string", "the late edit saves now");
    assertEquals(await onOlder.store.checkSchema(), "ok");
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

Deno.test("board migration: a newer doc.json shuts a board, and looking at a tree or a thread changes nothing", async () => {
  await withVault(async (storage, root) => {
    await writeOldBoard(storage, DEVICE_A, await frozen(BOARD_SCHEMA));
    const opened = await openBoard(storage, BOARD, DEVICE_A);
    // A newer build raises the format of doc.json itself.
    const path = `${boardFolder(BOARD)}/doc.json`;
    await Deno.writeTextFile(join(root, path), '{"kind":"board","format":99}\n');
    assertEquals(await opened.store.checkSchema(), "refused");
    assertEquals(opened.store.refusal?.problem, "newer_format");
    await assertRejects(() => opened.store.save(), DocumentError);
    // Only boards are looked at: a tree is left alone.
    await DocumentStore.create(storage, "scratch", "tree");
    const tree = await DocumentStore.open(storage, "scratch", DEVICE_A);
    assertEquals(await tree.checkSchema(), "ok");
  });
});
