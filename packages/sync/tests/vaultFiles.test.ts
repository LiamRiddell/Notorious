/**
 * The files a sync pass compares (#1423): a walk of every file, which files the vault's rules
 * remove and when a removal was the rules' rather than a loss, and the order files are copied in.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import { LimitExceededError } from "@notorious/validation/errors";
import {
  FolderIndex,
  inCopyOrder,
  isRemovable,
  isRemovalPlace,
  MANIFEST_PATH,
  walkFiles,
} from "../module.ts";
import { BOARD, chunk, makeVault, REPLICA_A, REPLICA_B, utf8 } from "./syncKit.ts";

Deno.test("vault files: a walk finds every file of a vault, folders and all", async () => {
  const storage = new MemoryStorage();
  await makeVault(storage);
  const files = await walkFiles(storage);
  assertEquals([...files].sort(), [
    "blobs/abcd.png",
    `${BOARD}/changes/${REPLICA_A}/000001.chg`,
    `${BOARD}/doc.json`,
    `${BOARD}/snapshots/aaaa.snap`,
    MANIFEST_PATH,
    `tree/changes/${REPLICA_A}/000001.chg`,
    "tree/doc.json",
  ]);
  assertEquals((await walkFiles(new MemoryStorage())).size, 0, "an empty storage holds nothing");
});

Deno.test("vault files: boundary: a walk stops past its limit, refused by name", async () => {
  const storage = new MemoryStorage();
  for (let i = 1; i <= 5; i++) await storage.create(chunk(REPLICA_A, i), utf8(`${i}`));
  assertEquals((await walkFiles(storage, 5)).size, 5);
  await assertRejects(() => walkFiles(storage, 4), LimitExceededError);
});

Deno.test("vault files: the rules remove chunks, marks, snapshots and archive pieces, nothing else", () => {
  // The kinds compaction, folding and the seen marks remove, at any depth of document.
  for (
    const path of [
      chunk(REPLICA_A, 1),
      `tree/changes/${REPLICA_A}/000003.chg`,
      `${BOARD}/seen/${REPLICA_A}/000002.seen`,
      `${BOARD}/snapshots/0123abcd.snap`,
      `${BOARD}/history/0123abcd.hist`,
    ]
  ) {
    assert(isRemovable(path), path);
  }
  // Never the manifest, a label, a named blob, a climbing path or a folder outside the schema.
  for (
    const path of [
      MANIFEST_PATH,
      `${BOARD}/doc.json`,
      "tree/doc.json",
      "blobs/abcd.png",
      `${BOARD}/changes/${REPLICA_A}`,
      `${BOARD}/changes/${REPLICA_A}/000001.chg.part`,
      "changes/../notorious.json",
      "__proto__",
    ]
  ) {
    assertFalse(isRemovable(path), path);
  }
});

Deno.test("vault files: a removal is the rules' only beside the newer file the rules keep", () => {
  const index = new FolderIndex([
    chunk(REPLICA_A, 3),
    `${BOARD}/snapshots/bbbb.snap`,
    `${BOARD}/history/cccc.hist`,
    `${BOARD}/seen/${REPLICA_B}/000001.seen`,
  ]);
  // A lower chunk of the same replica, and another snapshot or piece in the folder.
  assert(index.supersedes(chunk(REPLICA_A, 2)));
  assert(index.supersedes(`${BOARD}/snapshots/aaaa.snap`));
  assert(index.supersedes(`${BOARD}/history/aaaa.hist`));
  // A higher chunk, a chunk of another replica, the last snapshot itself, a manifest: a loss.
  assertFalse(index.supersedes(chunk(REPLICA_A, 4)));
  assertFalse(index.supersedes(chunk(REPLICA_B, 1)));
  assertFalse(index.supersedes(`${BOARD}/snapshots/bbbb.snap`));
  assertFalse(index.supersedes(`${BOARD}/seen/${REPLICA_B}/000002.seen`));
  assertFalse(index.supersedes(`${BOARD}/doc.json`));
  assertFalse(new FolderIndex([]).supersedes(chunk(REPLICA_A, 1)));
});

Deno.test("vault files: copies go manifest first, then documents' manifests, blobs, snapshots, the rest, the tree last", () => {
  const order = inCopyOrder([
    "tree/doc.json",
    `${BOARD}/changes/${REPLICA_A}/000001.chg`,
    "threads/doc.json",
    `${BOARD}/snapshots/aaaa.snap`,
    "blobs/abcd.png",
    `${BOARD}/doc.json`,
    MANIFEST_PATH,
    "threads/changes/x/000001.chg",
    "assets/changes/x/000001.chg",
  ]);
  assertEquals(order, [
    MANIFEST_PATH,
    `${BOARD}/doc.json`,
    "threads/doc.json",
    "tree/doc.json",
    "blobs/abcd.png",
    "assets/changes/x/000001.chg",
    `${BOARD}/snapshots/aaaa.snap`,
    `${BOARD}/changes/${REPLICA_A}/000001.chg`,
    "threads/changes/x/000001.chg",
  ]);
});

Deno.test("vault files: a removal may name a blob or a document's file, never the manifest or a label", () => {
  const hex = "a".repeat(64);
  // What the vault's own rules tidy: a blob, and a document folder's chunks and snapshots.
  for (
    const path of [
      `blobs/${hex}`,
      `${BOARD}/changes/${REPLICA_A}/000002.chg`,
      `${BOARD}/snapshots/${hex}.snap`,
      `tree/changes/${REPLICA_A}/000001.chg`,
      `assets/snapshots/${hex}.snap`,
    ]
  ) {
    assert(isRemovalPlace(path), path);
  }
  for (
    const path of [
      MANIFEST_PATH,
      "assets/labels/01JB8Q00000000000000000A01",
      `blobs/${hex}.png`,
      "blobs/../notorious.json",
      `${BOARD}/doc.json`,
      "docs/__proto__/changes/x/000001.chg",
      "elsewhere/file",
      "x".repeat(600),
    ]
  ) {
    assertFalse(isRemovalPlace(path), path);
  }
});
