/**
 * The vault worker's side of content documents (#1666, ADR-0436): a content document is read once
 * and handed over whole as a snapshot, with its crash journal, and never kept as a copy; batches on its port go
 * to the journal and are told kept in order; the chunks the content actor cut are appended as this
 * replica's next chunks and answered saved, and the journal is cleared once a save holds every
 * batch; a board's id, a missing folder and hostile save messages are refused by name or passed
 * over; and a full disk leaves the save unconfirmed with the batches in the journal.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
  joinContentType,
} from "@notorious/model";
import { BOARD_END } from "@notorious/protocol";
import { type VaultStorage } from "@notorious/storage";
import { text } from "@notorious/validation";
import { NotFoundError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { REPLICA_A } from "./historyKit.ts";
import {
  BoardJournal,
  chunkSetName,
  connectContent,
  ContentFiles,
  createVault,
  documentFolders,
  DocumentStore,
  JOURNAL_SUFFIX,
  MAX_SAVE_CHUNKS,
  newId,
  VaultService,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

const CELLS: ContentTypePart = {
  type: "vaultCells",
  roots: { cells: { kind: "map", value: text({ max: 200 }), maxKeys: 10_000 } },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
};

joinContentType("timers", CELLS);

/**
 * A vault with one content document saved at its first state, and a journal folder beside it.
 */
async function withContent(
  run: (kit: {
    storage: VaultStorage;
    document: string;
    journal: BoardJournal;
    root: string;
  }) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-files-" }));
  try {
    const { storage } = await createVault(join(root, "Vault"));
    const document = newId();
    const folder = `docs/${document}`;
    await DocumentStore.create(storage, folder, "content", CELLS.type);
    const store = await DocumentStore.open(storage, folder, REPLICA_A);
    store.document.import(createContentDocument(CELLS, 1).exportSince(null));
    await store.save();
    await run({ storage, document, journal: new BoardJournal(join(root, "journal")), root });
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * One edit of `copy` setting `key`, as the content actor commits it: answers its update.
 */
function cellEdit(copy: CrdtDocument, key: string, value: string): Uint8Array {
  const before = copy.version();
  applyContentEdits(copy, CELLS, [{ operation: "set", root: "cells", key, value }]);
  copy.commit("content.edit:vaultCells:person");
  return copy.exportSince(before);
}

/**
 * The live copy a content actor would hold, from what a load answered.
 */
function liveCopy(state: Uint8Array): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(state);
  return copy;
}

/**
 * The messages the vault worker answers on a port, collected.
 */
function listen(port: MessagePort): unknown[] {
  const heard: unknown[] = [];
  port.onmessage = (event) => heard.push(event.data);
  return heard;
}

/**
 * Waits until `ready` holds, or two seconds.
 */
async function until(ready: () => boolean): Promise<void> {
  for (let wait = 0; wait < 200 && !ready(); wait += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

Deno.test("content files: a document loads whole and its id of another kind is refused", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const loaded = await files.load(document);
    assertEquals(contentPlainValue(liveCopy(loaded.state), CELLS), { cells: {} });
    // Handed over as a snapshot, which the content worker imports lazily (#1677), never an update.
    assertEquals(CrdtDocument.meta(loaded.state).kind, "snapshot");
    assert(files.has(document));
    // A document whose folder has not synced here yet is Arriving, told apart by its code, and
    // loading it creates nothing (ADR-0404 §2).
    const arriving = newId();
    const error = await assertRejects(() => files.load(arriving), NotFoundError, "has not arrived");
    assertEquals(error.code, "vault.content-arriving");
    assertEquals(await storage.list(`docs/${arriving}`), [], "nothing is made for it");
    const board = newId();
    await DocumentStore.create(storage, `docs/${board}`, "board");
    await assertRejects(() => files.load(board), NotFoundError, "not a content document");
    await assertRejects(() => files.load("../escape"));
    await assertRejects(() => files.load("__proto__"));
  });
});

Deno.test("content files: batches are kept in order, and a save is appended and clears the journal", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = liveCopy((await files.load(document)).state);
    const saved = copy.version();
    const channel = new MessageChannel();
    connectContent(files, document, channel.port1);
    const heard = listen(channel.port2);
    channel.port2.postMessage(cellEdit(copy, "a", "one"));
    channel.port2.postMessage(cellEdit(copy, "b", "two"));
    await until(() => heard.length >= 2);
    assertEquals(heard, [{ kept: 1 }, { kept: 2 }]);
    assertEquals((await journal.read(document)).length, 2);
    // The actor cuts the chunk from its live copy and hands it over.
    const chunks = copy.exportSlices(saved, 1_000_000).map((slice) => slice.update);
    channel.port2.postMessage({ save: { chunks, through: 2, number: 1 } });
    await until(() => heard.length >= 3);
    assertEquals(heard[2], { saved: 2, chunked: 1 });
    assertEquals(await journal.read(document), []);
    // The files alone hold both edits.
    const reopened = await DocumentStore.open(storage, `docs/${document}`, REPLICA_A);
    assertEquals(contentPlainValue(reopened.document, CELLS), { cells: { a: "one", b: "two" } });
    channel.port2.postMessage(BOARD_END);
    await until(() => !files.has(document));
    assertEquals(files.has(document), false);
    channel.port2.close();
  });
});

Deno.test("content files: what only the journal held loads with the state, past the chunks' version", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const copy = liveCopy((await files.load(document)).state);
    const channel = new MessageChannel();
    connectContent(files, document, channel.port1);
    const heard = listen(channel.port2);
    channel.port2.postMessage(cellEdit(copy, "kept", "in the journal"));
    await until(() => heard.length >= 1);
    // The vault worker stops here, as a crash would, with no chunk written.
    channel.port2.close();
    const again = new ContentFiles(storage, REPLICA_A, journal);
    const loaded = await again.load(document);
    const restored = liveCopy(loaded.state);
    assertEquals(CrdtDocument.meta(loaded.state).kind, "snapshot");
    assertEquals(contentPlainValue(restored, CELLS), { cells: { kept: "in the journal" } });
    assert(restored.changedSince(loaded.saved), "the journal's edit is past what the chunks hold");
  });
});

Deno.test("content files: hostile saves are passed over and nothing is written", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    await files.load(document);
    const channel = new MessageChannel();
    connectContent(files, document, channel.port1);
    const heard = listen(channel.port2);
    // Saves with no chunk, text for bytes, counts out of range, too many chunks, an inherited
    // property and plain junk: none is a save, and none is answered.
    const hostile: readonly unknown[] = [
      { save: { chunks: [], through: 0, number: 1 } },
      { save: { chunks: ["text"], through: 0, number: 1 } },
      { save: { chunks: [new Uint8Array([1])], through: -1, number: 1 } },
      { save: { chunks: [new Uint8Array([1])], through: 0, number: 0 } },
      {
        save: {
          chunks: Array.from({ length: MAX_SAVE_CHUNKS + 1 }, () => new Uint8Array([1])),
          through: 0,
          number: 1,
        },
      },
      JSON.parse('{"__proto__": {"save": 1}}'),
      "a string",
      null,
    ];
    for (const message of hostile) channel.port2.postMessage(message);
    // Nothing is answered and no chunk is written.
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(heard, []);
    const reopened = await DocumentStore.open(storage, `docs/${document}`, REPLICA_A);
    assertEquals(reopened.skipped, []);
    channel.port2.close();
  });
});

Deno.test("content files: a disk that refuses the chunk leaves the save unconfirmed and the journal whole", async () => {
  await withContent(async ({ storage, document, journal }) => {
    let refuse = true;
    // The vault's storage, with every chunk write refused while `refuse` holds, as a full disk.
    const create = (path: string, bytes: Uint8Array) => {
      if (refuse && path.includes("/changes/")) {
        return Promise.reject(new Deno.errors.PermissionDenied("the disk is full"));
      }
      return storage.create(path, bytes);
    };
    const failing: VaultStorage = new Proxy(storage, {
      get: (target, key) => {
        if (key === "create") return create;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const files = new ContentFiles(failing, REPLICA_A, journal);
    const copy = liveCopy((await files.load(document)).state);
    const saved = copy.version();
    const channel = new MessageChannel();
    connectContent(files, document, channel.port1);
    const heard = listen(channel.port2);
    channel.port2.postMessage(cellEdit(copy, "a", "one"));
    await until(() => heard.length >= 1);
    const chunks = copy.exportSlices(saved, 1_000_000).map((slice) => slice.update);
    channel.port2.postMessage({ save: { chunks, through: 1, number: 1 } });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(heard, [{ kept: 1 }]);
    assertEquals((await journal.read(document)).length, 1);
    // Once the disk has room, the save cut again goes through.
    refuse = false;
    channel.port2.postMessage({ save: { chunks, through: 1, number: 2 } });
    await until(() => heard.length >= 2);
    assertEquals(heard[1], { saved: 1, chunked: 2 });
    channel.port2.close();
  });
});

Deno.test("content files: a read gives the whole state, journal too, and keeps nothing loaded", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    // An edit only the journal holds, as after a crash before its chunk was written.
    const copy = liveCopy((await files.load(document)).state);
    await journal.append(document, cellEdit(copy, "late", "kept"));
    const reader = new ContentFiles(storage, REPLICA_A, journal);
    const state = await reader.read(document);
    assertEquals(contentPlainValue(liveCopy(state), CELLS), { cells: { late: "kept" } });
    assertEquals(reader.has(document), false, "a read loads nothing for an actor");
    await assertRejects(() => reader.read(newId()), NotFoundError, "has not arrived");
    const board = newId();
    await DocumentStore.create(storage, `docs/${board}`, "board");
    await assertRejects(() => reader.read(board), NotFoundError, "not a content document");
    for (const hostile of ["../escape", "__proto__", "C:\Windows"]) {
      await assertRejects(() => reader.read(hostile));
    }
  });
});

Deno.test("content files: a version name changes with every chunk written, and only then", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const other = newId();
    const before = await files.versionNames([document, other]);
    const first = before.get(document) ?? "";
    assert(/^c\.[0-9a-f]{64}$/.test(first), first);
    // A document with no chunk is named by no names, the same for every such document.
    assertEquals(before.get(other), await chunkSetName([]));
    assertEquals((await files.versionNames([document])).get(document), first, "unchanged");
    // A chunk written by another device's folder changes the name; a journal entry does not.
    const copy = liveCopy((await files.load(document)).state);
    await journal.append(document, cellEdit(copy, "a", "one"));
    assertEquals(
      (await files.versionNames([document])).get(document),
      first,
      "the journal is not a chunk",
    );
    const store = await DocumentStore.open(
      storage,
      `docs/${document}`,
      "01JB8Q00000000000000000BBB",
    );
    applyContentEdits(store.document, CELLS, [{
      operation: "set",
      root: "cells",
      key: "b",
      value: "two",
    }]);
    store.document.commit("content.edit:vaultCells:person");
    await store.save();
    const after = (await files.versionNames([document])).get(document);
    assert(after !== undefined && after !== first, "a new chunk renames it");
  });
});

Deno.test("content files: a chunk set's name is the same for the same names in any order", async () => {
  const one = await chunkSetName(["A/000001.chunk", "B/000001.chunk"].sort());
  const two = await chunkSetName(["B/000001.chunk", "A/000001.chunk"].sort());
  assertEquals(one, two);
  assert(one !== await chunkSetName(["A/000001.chunk"]));
});

/**
 * Runs `body` with `move` run once, just before the next read of a crash journal and after every
 * read of a chunk before it, or just after that read when no chunk was read yet: the two reads of a
 * document always have the move between them, whichever comes first.
 */
async function movedBetweenReads<Value>(
  move: () => Promise<void>,
  body: () => Promise<Value>,
): Promise<Value> {
  const { readFile, open } = Deno;
  let chunkRead = false;
  Deno.open = (path, options) => {
    if (String(path).endsWith(".chg")) chunkRead = true;
    return open(path, options);
  };
  Deno.readFile = async (path, options) => {
    if (!String(path).endsWith(JOURNAL_SUFFIX)) return await readFile(path, options);
    Deno.readFile = readFile;
    if (chunkRead) await move();
    const bytes = await readFile(path, options);
    if (!chunkRead) await move();
    return bytes;
  };
  try {
    return await body();
  } finally {
    Deno.readFile = readFile;
    Deno.open = open;
  }
}

/**
 * What a document's state holds, as its type reads it.
 */
const cellsIn = (state: Uint8Array): unknown => contentPlainValue(liveCopy(state), CELLS);

/**
 * Every way the vault worker reads a content document whole, and what each found: a search or an
 * export, the worker that takes this one's place, a copy in the vault and one into another vault.
 */
const WHOLE_READS: Readonly<Record<string, (kit: WholeRead) => Promise<unknown>>> = {
  read: async ({ files, document }) => cellsIn(await files.read(document)),
  load: async ({ storage, journal, document }) =>
    cellsIn((await new ContentFiles(storage, REPLICA_A, journal).load(document)).state),
  copy: async ({ files, document }) =>
    cellsIn(await files.read((await files.copy(document)).document)),
  carry: async ({ files, document }) => JSON.parse((await files.carry(document)).json),
};

/**
 * What a whole read is given.
 */
interface WholeRead {
  readonly files: ContentFiles;
  readonly storage: VaultStorage;
  readonly journal: BoardJournal;
  readonly document: string;
}

for (const [name, read] of Object.entries(WHOLE_READS)) {
  Deno.test(`content files: a ${name} made while the document is being saved has its last edit (#4342)`, async () => {
    await withContent(async ({ storage, document, journal }) => {
      const files = new ContentFiles(storage, REPLICA_A, journal);
      const copy = liveCopy((await files.load(document)).state);
      const update = cellEdit(copy, "last", "typed");
      assert(files.append(document, update));
      assertEquals(await files.whenKept(document), true, "the writer is told done");
      // The actor's save writes the chunk and empties the journal between the read's two steps.
      const found = await movedBetweenReads(
        () => files.write(document, [update], 1),
        () => read({ files, storage, journal, document }),
      );
      assertEquals(found, { cells: { last: "typed" } });
      assertEquals(await journal.read(document), [], "the save did empty the journal");
    });
  });
}

Deno.test("content files: adversarial: a failed content worker's last save and end marker leave the next load alone (#4342)", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const [failed, next] = [new MessageChannel(), new MessageChannel()];
    const first = liveCopy((await files.load(document)).state);
    connectContent(files, document, failed.port1);
    const failedHeard = listen(failed.port2);
    const one = cellEdit(first, "one", "kept");
    failed.port2.postMessage(one);
    await until(() => failedHeard.length > 0);
    // The content worker fails with its save on its way; the document is loaded again and edited.
    const again = liveCopy((await files.load(document)).state);
    connectContent(files, document, next.port1);
    const heard = listen(next.port2);
    next.port2.postMessage(cellEdit(again, "two", "told done"));
    await until(() => heard.length > 0);
    assertEquals(heard, [{ kept: 1 }], "the second edit is told done");
    // Now the late save lands, holding one batch as the new load's port does, then the end marker.
    failed.port2.postMessage({ save: { chunks: [one], through: 1, number: 1 } });
    await until(() => failedHeard.length > 1);
    failed.port2.postMessage(BOARD_END);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const read = await new ContentFiles(storage, REPLICA_A, journal).read(document);
    assertEquals(contentPlainValue(liveCopy(read), CELLS), {
      cells: { one: "kept", two: "told done" },
    });
    assertEquals(files.has(document), true, "the new load is not let go");
    for (const port of [failed.port1, failed.port2, next.port1, next.port2]) port.close();
  });
});

Deno.test("content files: a journal that cannot be read as the document loads is never emptied (#4342)", async () => {
  await withContent(async ({ storage, document, journal }) => {
    const before = new ContentFiles(storage, REPLICA_A, journal);
    const copy = liveCopy((await before.load(document)).state);
    before.append(document, cellEdit(copy, "last", "typed"));
    await before.whenKept(document);
    // After a crash another program holds the journal while the document loads.
    const files = new ContentFiles(storage, REPLICA_A, journal);
    const { readFile } = Deno;
    const restoreLog = routeErrorLog(() => {});
    Deno.readFile = () => Promise.reject(new Deno.errors.PermissionDenied("in use"));
    let loaded: CrdtDocument;
    try {
      loaded = liveCopy((await files.load(document)).state);
    } finally {
      Deno.readFile = readFile;
      restoreLog();
    }
    assertEquals([journal.gaps.unreadNames, journal.problem], [[document], null]);
    const update = cellEdit(loaded, "next", "saved");
    files.append(document, update);
    await files.whenKept(document);
    // The other program lets go while the save's chunk is on its way: the edit stays in the journal
    // whichever of the two ends first, and the document is named to be opened again.
    await Promise.all([files.write(document, [update], 1), journal.readAgain(document)]);
    assertEquals([journal.gaps.unreadNames, journal.gaps.lateNames], [[], [document]]);
    const between = await new ContentFiles(storage, REPLICA_A, journal).read(document);
    assertEquals(cellsIn(between), { cells: { last: "typed", next: "saved" } });
    await files.write(document, [cellEdit(loaded, "more", "saved")], 1);
    // Opened again it has all of it, and the next save empties the journal.
    await files.unload(document);
    // Reading the journal waits for its turn, behind the unload's.
    assert((await journal.read(document)).length > 0);
    assertEquals(journal.gaps.lateNames, [], "nothing is open that lacks anything");
    const again = await files.load(document);
    assertEquals(cellsIn(again.state), { cells: { last: "typed", next: "saved", more: "saved" } });
    assertEquals([journal.gaps.unreadNames, journal.gaps.lateNames], [[], []]);
    await files.write(document, [liveCopy(again.state).exportSince(again.saved)], 0);
    assertEquals(await journal.read(document), []);
    assertEquals(cellsIn(await files.read(document)), {
      cells: { last: "typed", next: "saved", more: "saved" },
    });
  });
});

Deno.test("content files: an edit whose chunk is not here yet waits in the journal through every save", async () => {
  await withContent(async ({ storage, document, journal, root }) => {
    const first = new ContentFiles(storage, REPLICA_A, journal);
    const copy = liveCopy((await first.load(document)).state);
    await first.write(document, [cellEdit(copy, "saved", "in a chunk")], 0);
    const update = cellEdit(copy, "waiting", "builds on it");
    first.append(document, update);
    assert(await first.whenKept(document));
    // A sync cut the chunk away for now, and this device writes under a name of its own.
    const changes = join(root, "Vault", "docs", document, "changes", REPLICA_A);
    const last = [...Deno.readDirSync(changes)].map((entry) => entry.name).sort().at(-1) ?? "";
    const chunk = await Deno.readFile(join(changes, last));
    await Deno.remove(join(changes, last));
    const files = new ContentFiles(storage, "01JB8Q00000000000000000BBB", journal);
    const restoreLog = routeErrorLog(() => {});
    try {
      const loaded = liveCopy((await files.load(document)).state);
      assertEquals(contentPlainValue(loaded, CELLS), { cells: {} });
      for (const [at, key] of ["one", "two"].entries()) {
        const more = cellEdit(loaded, key, "saved");
        files.append(document, more);
        await files.write(document, [more], at + 1);
        assertEquals(await journal.read(document), [update], key);
      }
    } finally {
      restoreLog();
    }
    await Deno.writeFile(join(changes, last), chunk);
    assertEquals(cellsIn(await files.read(document)), {
      cells: { saved: "in a chunk", waiting: "builds on it", one: "saved", two: "saved" },
    });
  });
});

Deno.test("content files: a docs folder that cannot be listed is not one with no documents (#4342)", async () => {
  await withContent(async ({ storage, document, journal, root }) => {
    assertEquals(await documentFolders(storage), [document]);
    const copy = liveCopy(
      (await new ContentFiles(storage, REPLICA_A, journal).load(document)).state,
    );
    await journal.append(document, cellEdit(copy, "last", "typed"));
    // The disk refuses to list docs/ for a moment, just as the vault starts.
    const listFolder = Deno.readDir;
    const documents = join(root, "Vault", "docs");
    Deno.readDir = (path) => {
      if (String(path) === documents) throw new Deno.errors.PermissionDenied("in use");
      return listFolder(path);
    };
    const { folder } = journal;
    let vault: VaultService;
    try {
      assertEquals(await documentFolders(storage), null);
      vault = await VaultService.start(join(root, "Vault"), REPLICA_A, false, folder);
    } finally {
      Deno.readDir = listFolder;
    }
    await vault.close();
    assertEquals((await journal.read(document)).length, 1, "the start removed no journal");
  });
});
