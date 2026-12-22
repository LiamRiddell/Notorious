import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, CrdtDocument } from "@notorious/model";
import {
  boardFolder,
  createBoard,
  createVault,
  DocumentStore,
  FileVerdictStore,
  holdSnapshotsForDependencies,
  MAX_NEEDED_VERSIONS,
  MAX_SNAPSHOT_DOCUMENTS,
  MAX_VERDICTS,
  neededBy,
  openBoard,
  readSnapshotDocument,
  readVerdictNames,
  SnapshotVerdicts,
  TEMPORARY_SUFFIX,
  type VaultStorage,
  VERDICT_FILE,
  VERDICT_FOLDER,
  verdictsOf,
} from "../module.ts";
import { gateSnapshots } from "../src/chunkGate.ts";

/**
 * A board's snapshot from another device waits for the documents its group links name (ADR-0444
 * addendum, #2254): a snapshot that arrives before the content it points at is not imported until
 * the content is here, and the verdict is kept so a later open pays nothing.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const GROUP = "ab".repeat(16);
const NEVER = "01JB8Q00000000000000000ZZZ";

interface Pair {
  readonly one: VaultStorage;
  readonly two: VaultStorage;
  readonly rootOne: string;
  readonly rootTwo: string;
  readonly base: string;
}

async function withPair(run: (pair: Pair) => Promise<void>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-snapgate-" });
  try {
    const rootOne = join(base, "one");
    const rootTwo = join(base, "two");
    const one = present((await createVault(rootOne)).storage);
    const two = present((await createVault(rootTwo)).storage);
    await run({ one, two, rootOne, rootTwo, base });
  } finally {
    await Deno.remove(base, { recursive: true });
  }
}

async function* walk(folder: string): AsyncGenerator<string> {
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) yield* walk(path);
    else if (entry.isFile) yield path;
  }
}

/**
 * Copies the files `to` lacks, the way a sync would, of the files `only` accepts.
 */
async function syncFiles(
  from: string,
  to: string,
  only: (path: string) => boolean = () => true,
): Promise<void> {
  for await (const entry of walk(from)) {
    const relative = entry.slice(from.length + 1).replaceAll("\\", "/");
    if (relative === "notorious.json" || relative.endsWith(TEMPORARY_SUFFIX)) continue;
    if (!only(relative)) continue;
    const target = join(to, relative);
    try {
      await Deno.lstat(target);
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) throw error;
      await Deno.mkdir(join(target, ".."), { recursive: true });
      await Deno.copyFile(entry, target);
    }
  }
}

/**
 * A commit message as a board actor writes one, with a group link.
 */
function linkMessage(deps: readonly { document: string; version: readonly string[] }[]): string {
  return JSON.stringify({
    author: { kind: "person", name: "A" },
    note: null,
    step: 1,
    group: GROUP,
    deps,
  });
}

/**
 * A board's `doc.json`, its first chunk and its snapshots: a sync that carried the snapshot but not
 * the later chunks it covers.
 */
const onlySnapshots = (id: string) => (path: string) =>
  path === `${boardFolder(id)}/doc.json` || path.startsWith(`${boardFolder(id)}/snapshots/`) ||
  path.endsWith("/000001.chg") && path.startsWith(`${boardFolder(id)}/`);

/**
 * Device one writes a content stand-in and a board whose change names it, then compacts the board
 * into one snapshot that covers both chunks.
 */
async function snapshotted(
  pair: Pair,
  existing?: { id: string; version: readonly string[] },
) {
  const content = existing ?? await (async () => {
    const made = await createBoard(pair.one, REPLICA_A);
    made.board.addBlock({ id: "c1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await made.store.save();
    return { id: made.id, version: made.store.document.frontiers() };
  })();
  const main = await createBoard(pair.one, REPLICA_A);
  main.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  main.store.document.commit(
    linkMessage([{ document: content.id, version: [...content.version] }]),
  );
  await main.store.save();
  const path = await main.store.compact();
  assert(path !== null);
  return { content, main, name: path.slice(path.lastIndexOf("/") + 1) };
}

Deno.test("snapshot gate: a snapshot naming a document not here waits, and the board opens from the older state", async () => {
  await withPair(async (pair) => {
    const { content, main, name } = await snapshotted(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting, [
      { path: `${boardFolder(main.id)}/snapshots/${name}`, document: content.id },
    ]);
    assertEquals(store.skipped, []);
    assertEquals(store.coverage().get(REPLICA_A), 1);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).board.block("n1"), undefined);
    assertEquals(await verdictsOf(pair.two).isClear(name), false);
    // The content arrives: the next open and a refresh both take the snapshot in.
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals(await store.refresh(), 1);
    assertEquals(store.waiting, []);
    const reopened = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(reopened.board.block("n1")?.kind, "note");
    assertEquals(reopened.store.waiting, []);
    assertEquals(await verdictsOf(pair.two).isClear(name), true);
  });
});

Deno.test("snapshot gate: a version not yet written holds the snapshot though the document is here", async () => {
  await withPair(async (pair) => {
    const content = await createBoard(pair.one, REPLICA_A);
    await syncFiles(pair.rootOne, pair.rootTwo);
    // The version the snapshot's change names is a later edit that has not reached device two.
    content.board.addBlock({ id: "c1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await content.store.save();
    const { main } = await snapshotted(pair, {
      id: content.id,
      version: content.store.document.frontiers(),
    });
    await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.length, 1);
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).board.block("n1")?.kind, "note");
  });
});

Deno.test("snapshot gate: a clear snapshot is remembered and taken in without a look, even if the document later goes", async () => {
  await withPair(async (pair) => {
    const { content, main, name } = await snapshotted(pair);
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).store.waiting, []);
    assertEquals(await verdictsOf(pair.two).isClear(name), true);
    // A verdict stands for the snapshot, which never changes: with the content folder gone it is
    // not read again.
    await Deno.remove(join(pair.rootTwo, boardFolder(content.id)), { recursive: true });
    const again = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(again.store.waiting, []);
    assertEquals(again.board.block("n1")?.kind, "note");
  });
});

Deno.test("snapshot gate: a waiting snapshot's needs are kept in memory, so a refresh does not read it again", async () => {
  await withPair(async (pair) => {
    const { content, main, name } = await snapshotted(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    const needs = verdictsOf(pair.two).waitingNeeds(name);
    assertEquals([...(needs?.keys() ?? [])], [content.id]);
    assertEquals(await store.refresh(), 0);
    assertEquals(verdictsOf(pair.two).waitingNeeds(name), needs);
    await syncFiles(pair.rootOne, pair.rootTwo);
    await store.refresh();
    assertEquals(verdictsOf(pair.two).waitingNeeds(name), undefined);
  });
});

Deno.test("snapshot gate: this device's own snapshot is clear when it is written", async () => {
  await withPair(async (pair) => {
    const { name } = await snapshotted(pair);
    assertEquals(await verdictsOf(pair.one).isClear(name), true);
  });
});

Deno.test("snapshot gate: a forged version no device will write holds the snapshot, named, never crashing", async () => {
  await withPair(async (pair) => {
    const { main } = await snapshotted(pair, {
      id: NEVER,
      version: ["99999@123456789"],
    });
    await syncFiles(pair.rootOne, pair.rootTwo);
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    // The snapshot and the chunk that made it both wait, for the same document.
    assertEquals(store.waiting.length, 2);
    assertEquals(await store.refresh(), 0);
    assertEquals(store.document.changeCount() > 0, true);
    assertEquals(Board.open(store.document).block("n1"), undefined);
  });
});

Deno.test("snapshot gate: a snapshot that names a document no one has, with the older one beside it, opens from the older", async () => {
  await withPair(async (pair) => {
    const main = await createBoard(pair.one, REPLICA_A);
    main.board.addBlock({ id: "old", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await main.store.save();
    await main.store.compact();
    main.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    main.store.document.commit(linkMessage([{ document: NEVER, version: [] }]));
    await main.store.save();
    await main.store.compact();
    // The chunks the snapshots cover are gone from the other device's copy: a sync carried only
    // the snapshots.
    await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.length, 1);
    const board = Board.open(store.document);
    assertEquals(board.block("old")?.kind, "note");
    assertEquals(board.block("n1"), undefined);
  });
});

Deno.test("snapshot gate: a snapshot killed mid-sync is refused by name, never judged, and judged once whole", async () => {
  await withPair(async (pair) => {
    const { content, main, name } = await snapshotted(pair);
    await syncFiles(
      pair.rootOne,
      pair.rootTwo,
      (path) => path.startsWith(`${boardFolder(main.id)}/`) && !path.includes("/snapshots/"),
    );
    const file = join(pair.rootTwo, boardFolder(main.id), "snapshots", name);
    const whole = await Deno.readFile(join(pair.rootOne, boardFolder(main.id), "snapshots", name));
    await Deno.mkdir(join(file, ".."), { recursive: true });
    // Half the file, and a leftover of a write that never finished.
    await Deno.writeFile(file, whole.slice(0, Math.floor(whole.length / 2)));
    await Deno.writeFile(`${file}${TEMPORARY_SUFFIX}`, whole);
    const half = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(half.skipped.map((skipped) => skipped.path), [
      `${boardFolder(main.id)}/snapshots/${name}`,
    ]);
    assertEquals(await verdictsOf(pair.two).isClear(name), false);
    assertEquals(verdictsOf(pair.two).waitingNeeds(name), undefined);
    // The rest of the sync lands: the file is whole, and now it waits for the content.
    await Deno.writeFile(file, whole);
    const waiting = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(waiting.skipped, []);
    assertEquals(waiting.waiting.some((held) => held.document === content.id), true);
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).board.block("n1")?.kind, "note");
  });
});

Deno.test("snapshot gate: a snapshot is held back from this device's own compaction until it is admitted", async () => {
  await withPair(async (pair) => {
    const { main, name } = await snapshotted(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.length, 1);
    const written = await store.compact();
    assert(written !== null && !written.endsWith(name));
    // What device two wrote holds nothing the waiting snapshot holds.
    const mine = await readSnapshotDocument(
      pair.two,
      boardFolder(main.id),
      written.slice(written.lastIndexOf("/") + 1),
    );
    assert(mine !== null);
    assertEquals(Board.open(mine).block("n1"), undefined);
    mine.free();
  });
});

Deno.test("snapshot gate: a link that does not read names nothing, so the snapshot comes in", async () => {
  const unreadable = [
    [{ document: "__proto__", version: [] }],
    [{ document: "0".repeat(25), version: [] }],
    [{ document: NEVER, version: ["x@1"] }],
    [{ document: NEVER, version: Array(5).fill("1@1") }],
    ...PROTOTYPE_WORDS.map((word) => [{ document: word, version: [] }]),
  ];
  await withPair(async (pair) => {
    for (const deps of unreadable) {
      const main = await createBoard(pair.one, REPLICA_A);
      main.board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
      main.store.document.commit(linkMessage(deps));
      await main.store.save();
      await main.store.compact();
      await syncFiles(pair.rootOne, pair.rootTwo, onlySnapshots(main.id));
      const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
      assertEquals(store.waiting, [], JSON.stringify(deps).slice(0, 80));
      assertEquals(Board.open(store.document).block("n1")?.kind, "note");
    }
  });
});

Deno.test("snapshot gate: only a board's snapshots are looked at", async () => {
  await withPair(async (pair) => {
    const { name } = await snapshotted(pair);
    const state = CrdtDocument.create();
    const snapshot = {
      name,
      coverage: new Map<string, number>(),
      thinned: false,
      state: state.exportSnapshot(),
    };
    const skipped: { path: string; problem: string }[] = [];
    assertEquals(
      (await gateSnapshots("content", pair.two, "docs/x", [snapshot], skipped)).admitted,
      [
        snapshot,
      ],
    );
    state.free();
  });
});

/**
 * A document of `count` changes, each naming one more document or one more version, as a snapshot.
 */
function snapshotOf(
  count: number,
  deps: (index: number) => { document: string; version: string[] },
): Uint8Array {
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  for (let index = 0; index < count; index++) {
    board.moveBlock("n1", index % 1000, index % 777);
    // Each message differs, or the CRDT merges neighboring changes into one.
    board.document.commit(JSON.stringify({ group: GROUP, n: index, deps: [deps(index)] }));
  }
  const state = board.document.exportSnapshot();
  board.document.free();
  return state;
}

const documentNumber = (index: number) => `${NEVER.slice(0, -6)}${String(index).padStart(6, "0")}`;

Deno.test("snapshot gate: a snapshot of 200,001 linked changes is refused as too large, never read to the end", async () => {
  const state = snapshotOf(200_001, () => ({ document: NEVER, version: [] }));
  assertThrowsTooLarge(() => neededBy(state));
  await withPair(async (pair) => {
    const name = `${"a".repeat(64)}.snap`;
    const skipped: { path: string; problem: string }[] = [];
    const gated = await holdSnapshotsForDependencies(
      pair.two,
      "docs/x",
      [{ name, coverage: new Map(), thinned: false, state }],
      skipped,
    );
    assertEquals(gated, { admitted: [], waiting: [] });
    assertEquals(skipped, [{ path: `docs/x/snapshots/${name}`, problem: "too_large" }]);
    assertEquals(await verdictsOf(pair.two).isClear(name), false);
  });
});

Deno.test("snapshot gate: a snapshot naming too many documents or too many concurrent versions is refused as too large", () => {
  assertThrowsTooLarge(() =>
    neededBy(
      snapshotOf(
        MAX_SNAPSHOT_DOCUMENTS + 1,
        (index) => ({ document: documentNumber(index), version: [] }),
      ),
    )
  );
  // Versions no other includes: each by a writer of its own.
  assertThrowsTooLarge(() =>
    neededBy(
      snapshotOf(
        MAX_NEEDED_VERSIONS + 1,
        (index) => ({ document: NEVER, version: [`1@${index + 1}`] }),
      ),
    )
  );
});

Deno.test("snapshot gate: needs keep the newest version of a document and drop those it includes", () => {
  const monotone = neededBy(
    snapshotOf(50, (index) => ({ document: NEVER, version: [`${index}@7`] })),
  );
  assertEquals(monotone.get(NEVER), [["49@7"]]);
  const concurrent = neededBy(
    snapshotOf(3, (index) => ({ document: NEVER, version: [`5@${index + 1}`] })),
  );
  assertEquals(concurrent.get(NEVER)?.length, 3);
  // A version that names several writers includes the ones its writers' counters reach.
  const merged = neededBy(
    snapshotOf(3, (index) => ({
      document: NEVER,
      version: index === 2 ? ["9@1", "9@2"] : [`${index + 1}@${index + 1}`],
    })),
  );
  assertEquals(merged.get(NEVER), [["9@1", "9@2"]]);
});

function assertThrowsTooLarge(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    assertEquals(error instanceof Error ? Reflect.get(error, "problem") : undefined, "too_large");
    return;
  }
  throw new Error("expected a too_large refusal");
}

Deno.test("verdicts: a record is read through the snapshot name's form and the bound", () => {
  const good = `${"0".repeat(64)}.snap`;
  assertEquals(readVerdictNames([good]), [good]);
  const hostile: unknown[] = [
    "not a list",
    null,
    { 0: good },
    [1],
    [`${"0".repeat(64)}.snap/../x`],
    [`../${"0".repeat(64)}.snap`],
    [`${"G".repeat(64)}.snap`],
    [`${"0".repeat(63)}.snap`],
    [good.toUpperCase()],
    ...PROTOTYPE_WORDS.map((word) => [word]),
    Array(MAX_VERDICTS + 1).fill(good),
  ];
  // Each hostile record is refused by name, never read as a list of names.
  for (const record of hostile) {
    try {
      readVerdictNames(record);
    } catch (error) {
      assertEquals(
        error instanceof Error ? Reflect.get(error, "code") : undefined,
        "vault.record-refused",
      );
      continue;
    }
    throw new Error(`a hostile record read: ${JSON.stringify(record)?.slice(0, 40)}`);
  }
});

Deno.test("verdicts: kept in a file, read by the next run, and the oldest go first past the bound", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-verdicts-" });
  try {
    const first = new SnapshotVerdicts(new FileVerdictStore(folder));
    const name = `${"1".repeat(64)}.snap`;
    assertEquals(await first.isClear(name), false);
    await first.clear(name);
    await first.clear("../../etc/passwd");
    await first.clear(`${"2".repeat(64)}.snap.writing`);
    const second = new SnapshotVerdicts(new FileVerdictStore(folder));
    assertEquals(await second.isClear(name), true);
    assertEquals(await second.isClear(`${"2".repeat(64)}.snap.writing`), false);
    const record = JSON.parse(await Deno.readTextFile(join(folder, VERDICT_FOLDER, VERDICT_FILE)));
    assertEquals(record, { format: 1, clear: [name] });
    // No temporary file is left beside the record.
    const names: string[] = [];
    for await (const entry of Deno.readDir(join(folder, VERDICT_FOLDER))) names.push(entry.name);
    assertEquals(names, [VERDICT_FILE]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("verdicts: a record that is damaged, huge or hostile is no verdicts, never a crash or a clear", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-verdicts-" });
  try {
    const path = join(folder, VERDICT_FOLDER, VERDICT_FILE);
    await Deno.mkdir(join(folder, VERDICT_FOLDER));
    const name = `${"3".repeat(64)}.snap`;
    const records = [
      "{not json",
      "",
      JSON.stringify({ format: 2, clear: [name] }),
      JSON.stringify({ format: 1, clear: "all" }),
      JSON.stringify({ format: 1, clear: [name, "../x"] }),
      JSON.stringify({ format: 1, clear: Array(MAX_VERDICTS + 1).fill(name) }),
      JSON.stringify({ format: 1, clear: [name.replace("3", "x")] }),
      "x".repeat(5 * 1024 * 1024),
    ];
    for (const record of records) {
      await Deno.writeTextFile(path, record);
      assertEquals(await new SnapshotVerdicts(new FileVerdictStore(folder)).isClear(name), false);
    }
    // After a bad record the next verdict is written whole, replacing it.
    await Deno.writeTextFile(path, "{not json");
    const mended = new SnapshotVerdicts(new FileVerdictStore(folder));
    await mended.clear(name);
    assertEquals(await new SnapshotVerdicts(new FileVerdictStore(folder)).isClear(name), true);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("verdicts: a record that cannot be written leaves the verdict in memory and never fails the open", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-verdicts-" });
  try {
    // A file where the record's folder should be: every write fails.
    await Deno.writeTextFile(join(folder, VERDICT_FOLDER), "in the way");
    const verdicts = new SnapshotVerdicts(new FileVerdictStore(folder));
    const name = `${"4".repeat(64)}.snap`;
    await verdicts.clear(name);
    assertEquals(await verdicts.isClear(name), true);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("verdicts: the verdicts past the bound drop the oldest, and the waiting list is bounded too", async () => {
  const verdicts = new SnapshotVerdicts();
  const names = Array.from(
    { length: MAX_VERDICTS + 2 },
    (_, index) => `${index.toString(16).padStart(64, "0")}.snap`,
  );
  for (const name of names) await verdicts.clear(name);
  assertEquals(await verdicts.isClear(names[0] ?? ""), false);
  assertEquals(await verdicts.isClear(names[1] ?? ""), false);
  assertEquals(await verdicts.isClear(names.at(-1) ?? ""), true);
  for (const name of names.slice(0, 40)) verdicts.keepWaiting(name, new Map());
  assertEquals(verdicts.waitingNeeds(names[0] ?? ""), undefined);
  assertEquals(verdicts.waitingNeeds(names[39] ?? "") !== undefined, true);
});
