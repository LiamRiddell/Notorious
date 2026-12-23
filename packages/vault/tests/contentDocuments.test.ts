/**
 * Content documents in the vault (#1662, ADR-0404 §2): a document of kind `content` whose
 * `doc.json` names its type round-trips through save, compaction, thinning and an encrypted
 * vault with its plain value whole, and a `doc.json` that names a type for another kind, or no
 * type for a content document, is refused by name.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  applyContentEdits,
  contentPlainValue,
  type ContentTypePart,
  contentVersion,
  createContentDocument,
} from "@notorious/model";
import { createText, newKeyBytes, readText, type VaultStorage } from "@notorious/storage";
import { fieldsOf, text } from "@notorious/validation";
import { at, DAY, filesIn, HOUR, REPLICA_A, START } from "./historyKit.ts";
import {
  compactDocument,
  createVault,
  DocumentError,
  DocumentStore,
  listSnapshots,
  newId,
  openVault,
} from "../module.ts";
import { removeWithRetry } from "#test-kit";

const NOTES: ContentTypePart = {
  type: "vaultNotes",
  roots: {
    title: { kind: "text", maxLength: 200 },
    cells: { kind: "map", value: text({ max: 200 }), maxKeys: 10_000 },
    items: { kind: "list", item: fieldsOf({ label: text({ max: 50 }) }), maxItems: 100 },
  },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [{ operation: "text", root: "title", changes: [{ insert: "Notes" }] }],
  summary: (document) => document.text("title"),
  searchText: (document) => document.text("title"),
  writers: { markdown: (document) => document.text("title") },
  steps: [],
};

/**
 * A fresh folder, removed after `run`.
 */
async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-" }));
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A new content document of `NOTES` in `storage`, opened as replica A, made at `START`.
 */
async function newNotes(storage: VaultStorage): Promise<DocumentStore> {
  const folder = `docs/${newId(START)}`;
  await DocumentStore.create(storage, folder, "content", NOTES.type);
  const store = await DocumentStore.open(storage, folder, REPLICA_A);
  await at(START, () => store.document.import(createContentDocument(NOTES, 1).exportSince(null)));
  await store.save();
  return store;
}

/**
 * Sets cell `key` to `value` at `time` and saves it as a chunk of its own.
 */
async function cellAt(store: DocumentStore, key: string, value: string, time: number) {
  await at(time, () => {
    applyContentEdits(store.document, NOTES, [{ operation: "set", root: "cells", key, value }]);
    store.document.commit(`content.edit:${NOTES.type}:person`);
  });
  await store.save();
}

Deno.test("content documents: doc.json names the kind content and its type", async () => {
  await withFolder(async (root) => {
    const { storage } = await createVault(join(root, "Vault"));
    const store = await newNotes(storage);
    const manifest = JSON.parse(await readText(storage, `${store.folder}/doc.json`));
    assertEquals(manifest, { kind: "content", format: 1, type: "vaultNotes" });
    assertEquals(store.manifest.type, "vaultNotes");
  });
});

Deno.test("content documents: a type only on a content document, and always on one", async () => {
  await withFolder(async (root) => {
    const { storage } = await createVault(join(root, "Vault"));
    await assertRejects(() => DocumentStore.create(storage, "docs/a", "content"), DocumentError);
    await assertRejects(() => DocumentStore.create(storage, "docs/b", "board", "x"), DocumentError);
    await assertRejects(
      () => DocumentStore.create(storage, "docs/c", "content", "../escape"),
      DocumentError,
    );
    await assertRejects(
      () => DocumentStore.create(storage, "docs/d", "content", "__proto__"),
      DocumentError,
    );
    const broken: readonly (readonly [string, string])[] = [
      ["docs/e", '{"kind":"content","format":1}'],
      ["docs/f", '{"kind":"board","format":1,"type":"vaultNotes"}'],
      ["docs/g", '{"kind":"content","format":1,"type":"two words"}'],
    ];
    for (const [folder, text] of broken) {
      await createText(storage, `${folder}/doc.json`, text);
      await assertRejects(() => DocumentStore.open(storage, folder, REPLICA_A), DocumentError);
    }
  });
});

Deno.test("content documents: a document round-trips through save and compaction", async () => {
  await withFolder(async (root) => {
    const { storage } = await createVault(join(root, "Vault"));
    const store = await newNotes(storage);
    for (let index = 0; index < 5; index += 1) {
      await cellAt(store, `r${index}.c1`, `value ${index}`, START + index * HOUR);
    }
    const value = contentPlainValue(store.document, NOTES);
    const result = await compactDocument(store, 1);
    assert(result.written !== null, "a snapshot is written");
    const again = await DocumentStore.open(storage, store.folder, REPLICA_A);
    assertEquals(contentPlainValue(again.document, NOTES), value);
    assertEquals(contentVersion(again.document), 1);
  });
});

Deno.test("content documents: thinning drops history past the setting and keeps the plain value whole", async () => {
  await withFolder(async (root) => {
    const { storage } = await createVault(join(root, "Vault"));
    const store = await newNotes(storage);
    for (let hour = 1; hour <= 6; hour += 1) {
      await cellAt(store, `h${hour}`, `hour ${hour}`, START + hour * HOUR);
    }
    await cellAt(store, "recent", "forty days on", START + 40 * DAY);
    const value = contentPlainValue(store.document, NOTES);
    const opened = await DocumentStore.open(storage, store.folder, REPLICA_A);
    const result = await at(START + 40 * DAY, () => compactDocument(opened, 1, "7d"));
    assert(result.written !== null, "a thinned snapshot is written");
    const snapshots = await listSnapshots(storage, store.folder);
    assert(snapshots.length >= 1);
    const again = await DocumentStore.open(storage, store.folder, REPLICA_A);
    assertEquals(contentPlainValue(again.document, NOTES), value);
    // The thinned snapshot starts its history after the cut, and a board-shaped archive is never
    // written for content.
    assertEquals(Object.keys(opened.document.historyStart()), []);
    assert(Object.keys(again.document.historyStart()).length > 0, "its history starts at the cut");
    assertEquals(filesIn(join(root, "Vault"), `${store.folder}/history`), []);
  });
});

Deno.test("content documents: an encrypted vault seals the document and opens it with its key", async () => {
  await withFolder(async (root) => {
    const key = newKeyBytes();
    const folder = join(root, "Secret");
    const { storage } = await createVault(folder, new Date(START), key);
    const store = await newNotes(storage);
    await cellAt(store, "r1.c1", "a secret word", START + HOUR);
    await compactDocument(store, 1);
    const value = contentPlainValue(store.document, NOTES);
    const decoder = new TextDecoder("latin1");
    for await (const entry of Deno.readDir(join(folder, store.folder))) {
      if (!entry.isFile) continue;
      const bytes = await Deno.readFile(join(folder, store.folder, entry.name));
      assert(!decoder.decode(bytes).includes("vaultNotes"), `${entry.name} shows the type`);
    }
    const reopened = await openVault(folder, key);
    const again = await DocumentStore.open(reopened.storage, store.folder, REPLICA_A);
    assertEquals(contentPlainValue(again.document, NOTES), value);
    assertEquals(again.manifest.type, "vaultNotes");
  });
});
