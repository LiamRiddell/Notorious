import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  boardFolder,
  createBoard,
  createVault,
  DocumentStore,
  openBoard,
  TEMPORARY_SUFFIX,
  type VaultStorage,
} from "../module.ts";

/**
 * A board's change from another device waits for the documents its group link names (ADR-0444
 * addendum, #1680 part c): a pointed block never opens without its content.
 */

const REPLICA_A = "01JB8Q00000000000000000AAA";
const REPLICA_B = "01JB8Q00000000000000000BBB";
const GROUP = "ab".repeat(16);

interface Pair {
  readonly one: VaultStorage;
  readonly two: VaultStorage;
  readonly rootOne: string;
  readonly rootTwo: string;
}

async function withPair(run: (pair: Pair) => Promise<void>): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-gate-" });
  try {
    const rootOne = join(base, "one");
    const rootTwo = join(base, "two");
    const one = present((await createVault(rootOne)).storage);
    const two = present((await createVault(rootTwo)).storage);
    await run({ one, two, rootOne, rootTwo });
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
 * Copies the files `to` lacks, the way a sync would, of the documents `only` accepts.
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
 * Adds a note to `board` as one change that names `message`, and saves it as a chunk.
 */
async function pointedEdit(
  opened: { store: DocumentStore; board: Board },
  id: string,
  message: string,
): Promise<void> {
  opened.board.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
  opened.store.document.commit(message);
  await opened.store.save();
}

/**
 * Device one writes a content stand-in (a board's document) and a board whose change names it.
 */
async function written(pair: Pair) {
  const content = await createBoard(pair.one, REPLICA_A);
  content.board.addBlock({ id: "c1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
  await content.store.save();
  const version = content.store.document.frontiers();
  const main = await createBoard(pair.one, REPLICA_A);
  await pointedEdit(main, "n1", linkMessage([{ document: content.id, version }]));
  return { content, main, version };
}

const onlyMain = (id: string) => (path: string) => path.startsWith(`${boardFolder(id)}/`);

Deno.test("dependency gate: a change naming a document not here waits, then comes in", async () => {
  await withPair(async (pair) => {
    const { content, main } = await written(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.map((chunk) => chunk.document), [content.id]);
    assertEquals(store.waiting[0]?.path, `${boardFolder(main.id)}/changes/${REPLICA_A}/000002.chg`);
    assertEquals(store.skipped, []);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).board.block("n1"), undefined);
    // The content arrives; the next open takes the change in, and a refresh does the same.
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals(await store.refresh(), 1);
    assertEquals(store.waiting, []);
    const reopened = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(reopened.board.block("n1")?.kind, "note");
    assertEquals(reopened.store.waiting, []);
  });
});

Deno.test("dependency gate: a version not yet written holds the change though the document is here", async () => {
  await withPair(async (pair) => {
    const content = await createBoard(pair.one, REPLICA_A);
    await syncFiles(pair.rootOne, pair.rootTwo);
    // The version the change names is a later edit that has not reached device two.
    content.board.addBlock({ id: "c1", kind: "note", x: 0, y: 0, w: 1, h: 1 });
    await content.store.save();
    const version = content.store.document.frontiers();
    const main = await createBoard(pair.one, REPLICA_A);
    await pointedEdit(main, "n1", linkMessage([{ document: content.id, version }]));
    await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.length, 1);
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals((await openBoard(pair.two, main.id, REPLICA_B)).board.block("n1")?.kind, "note");
  });
});

Deno.test("dependency gate: a later chunk of the same replica waits behind the held one", async () => {
  await withPair(async (pair) => {
    const { content, main } = await written(pair);
    main.board.moveBlock("n1", 5, 5);
    await main.store.save();
    await pointedEdit(main, "n2", linkMessage([]));
    await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.map((chunk) => chunk.path.slice(-10)), [
      "000002.chg",
      "000003.chg",
      "000004.chg",
    ]);
    assert(store.waiting.every((chunk) => chunk.document === content.id));
    assertEquals(store.coverage().get(REPLICA_A), 1);
    await syncFiles(pair.rootOne, pair.rootTwo);
    const reopened = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(reopened.board.block("n1")?.x, 5);
    assertEquals(reopened.board.block("n2")?.kind, "note");
    assertEquals(reopened.store.coverage().get(REPLICA_A), 4);
  });
});

Deno.test("dependency gate: another replica's independent chunk is not held", async () => {
  await withPair(async (pair) => {
    const { main } = await written(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
    // Device two writes its own change to the board, with no link, and a third replica's chunk
    // copied in is read beside the held one.
    const own = await openBoard(pair.two, main.id, REPLICA_B);
    own.board.addBlock({ id: "mine", kind: "note", x: 1, y: 1, w: 1, h: 1 });
    await own.store.save();
    const reopened = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(reopened.board.block("mine")?.kind, "note");
    assertEquals(reopened.board.block("n1"), undefined);
    assertEquals(reopened.store.waiting.length, 1);
  });
});

Deno.test("dependency gate: this device's own chunks are never held", async () => {
  await withPair(async (pair) => {
    const { content, main } = await written(pair);
    // The content is gone from the folder (a vault half-restored), yet the author's own change
    // is the author's: it opens whole.
    await Deno.remove(join(pair.rootOne, boardFolder(content.id)), { recursive: true });
    const reopened = await openBoard(pair.one, main.id, REPLICA_A);
    assertEquals(reopened.board.block("n1")?.kind, "note");
    assertEquals(reopened.store.waiting, []);
  });
});

Deno.test("dependency gate: a folder with changes but no doc.json is not a document that is here", async () => {
  await withPair(async (pair) => {
    const { content, main } = await written(pair);
    await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
    await syncFiles(
      pair.rootOne,
      pair.rootTwo,
      (path) => path.startsWith(boardFolder(content.id)) && !path.endsWith("doc.json"),
    );
    assertEquals(
      (await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B)).waiting.length,
      1,
    );
    await syncFiles(pair.rootOne, pair.rootTwo);
    assertEquals((await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B)).waiting, []);
  });
});

Deno.test("dependency gate: a forged version that no device will ever write holds the change, named, never crashing", async () => {
  await withPair(async (pair) => {
    const content = await createBoard(pair.one, REPLICA_A);
    const main = await createBoard(pair.one, REPLICA_A);
    await pointedEdit(
      main,
      "n1",
      linkMessage([{ document: content.id, version: ["99999@123456789"] }]),
    );
    await syncFiles(pair.rootOne, pair.rootTwo);
    const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
    assertEquals(store.waiting.length, 1);
    assertEquals(await store.refresh(), 0);
    assertEquals(store.document.changeCount() > 0, true);
  });
});

Deno.test("dependency gate: a link that does not read names nothing, so the change comes in", async () => {
  const unreadable = [
    // Too many documents (the limit is 4).
    Array.from({ length: 5 }, (_, count) => ({
      document: "0".repeat(25) + count,
      version: ["1@1"],
    })),
    [{ document: "__proto__", version: [] }],
    [{ document: "0".repeat(25), version: [] }],
    [{ document: "01JB8Q00000000000000000ZZZ", version: ["1@99999999999999999999999"] }],
    [{ document: "01JB8Q00000000000000000ZZZ", version: ["x@1"] }],
    [{ document: "01JB8Q00000000000000000ZZZ", version: Array(5).fill("1@1") }],
    ...PROTOTYPE_WORDS.map((word) => [{ document: word, version: [] }]),
  ];
  await withPair(async (pair) => {
    for (const deps of unreadable) {
      const main = await createBoard(pair.one, REPLICA_A);
      await pointedEdit(main, "n1", linkMessage(deps));
      await syncFiles(pair.rootOne, pair.rootTwo, onlyMain(main.id));
      const store = await DocumentStore.open(pair.two, boardFolder(main.id), REPLICA_B);
      assertEquals(store.waiting, [], JSON.stringify(deps).slice(0, 80));
      assertEquals(Board.open(store.document).block("n1")?.kind, "note");
    }
  });
});

Deno.test("dependency gate: replayed and reordered chunks end the same", async () => {
  await withPair(async (pair) => {
    const { main } = await written(pair);
    main.board.moveBlock("n1", 9, 9);
    await main.store.save();
    // Chunk 1 and 3 arrive, chunk 2 (the linked one) does not: nothing wrong, nothing applied.
    const folder = join(pair.rootOne, boardFolder(main.id));
    const target = join(pair.rootTwo, boardFolder(main.id));
    await Deno.mkdir(join(target, "changes", REPLICA_A), { recursive: true });
    for (const name of ["doc.json"]) await Deno.copyFile(join(folder, name), join(target, name));
    for (const name of ["000001.chg", "000003.chg"]) {
      await Deno.copyFile(
        join(folder, "changes", REPLICA_A, name),
        join(target, "changes", REPLICA_A, name),
      );
    }
    const first = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(first.board.block("n1"), undefined);
    // Everything arrives, twice over; the board is the author's.
    await syncFiles(pair.rootOne, pair.rootTwo);
    await syncFiles(pair.rootOne, pair.rootTwo);
    const second = await openBoard(pair.two, main.id, REPLICA_B);
    const third = await openBoard(pair.two, main.id, REPLICA_B);
    assertEquals(second.board.block("n1")?.x, 9);
    assertEquals(third.board.blocks(), second.board.blocks());
  });
});
