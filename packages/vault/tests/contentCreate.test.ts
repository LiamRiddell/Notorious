/**
 * Making a content document (#1668, #1674): `createContent` writes the document's folder and
 * `doc.json` with its type, its first state made by the type's own `create` under this replica's
 * writer, and then its asset in the registry, the document's id being the asset's; the document
 * loads back with its envelope at the version asked. A type no plugin registers, a version of no
 * form, a prototype word and a script-shaped name are refused by name with nothing written, and a
 * disk that refuses the first chunk leaves no document and no asset behind.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  contentEnvelope,
  type ContentTypePart,
  contentVersion,
  CrdtDocument,
  joinContentType,
} from "@notorious/model";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type VaultStorage } from "@notorious/storage";
import { text } from "@notorious/validation";
import { ArgumentError } from "@notorious/validation/errors";
import { REPLICA_A } from "./historyKit.ts";
import { ContentFiles, createContent, createVault, VaultService } from "../module.ts";

const NOTES: ContentTypePart = {
  type: "vaultNotes",
  roots: { cells: { kind: "map", value: text({ max: 200 }), maxKeys: 1_000 } },
  limits: { maxEdits: 100, maxValueLength: 1_000 },
  create: () => [{ operation: "set", root: "cells", key: "first", value: "made" }],
  summary: () => "",
  searchText: () => "",
  writers: { markdown: () => "" },
  steps: [],
};

joinContentType("timers", NOTES);

/**
 * Runs `test` in a fresh vault folder, removed after.
 */
async function inFolder(test: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-content-create-" }));
  try {
    await test(join(root, "Vault"));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

const BY = { name: "Plan", addedBy: "Pat", project: null };

Deno.test("content create: a new document is written, loads back at its version, and is a registered asset", async () => {
  await inFolder(async (folder) => {
    // A new vault, one document made in it, then its files, its state and its asset read back.
    const vault = await VaultService.start(folder, REPLICA_A, true);
    try {
      const { document } = await createContent(
        vault.contents,
        await vault.assets(),
        NOTES.type,
        3,
        BY,
      );
      const manifest = JSON.parse(
        await Deno.readTextFile(join(folder, "docs", document, "doc.json")),
      );
      assertEquals(manifest, { kind: "content", format: 1, type: NOTES.type });
      const loaded = await vault.contents.load(document);
      const copy = CrdtDocument.create();
      copy.import(loaded.state);
      assertEquals(contentEnvelope(copy), 1);
      assertEquals(contentVersion(copy), 3);
      const asset = await (await vault.assets()).get(document);
      assert(asset !== null);
      assertEquals([asset.kind, asset.type], ["document", NOTES.type]);
    } finally {
      await vault.close();
    }
  });
});

Deno.test("content create: an unknown type, a version of no form and hostile names write nothing", async () => {
  await inFolder(async (folder) => {
    // Each request is refused alone; afterwards the registry holds no asset at all.
    const vault = await VaultService.start(folder, REPLICA_A, true);
    try {
      const hostile: readonly [string, number][] = [
        ["noSuchType", 1],
        [NOTES.type, 0],
        [NOTES.type, 1.5],
        [NOTES.type, Number.NaN],
        ["<script>", 1],
        ...PROTOTYPE_WORDS.map((word): [string, number] => [word, 1]),
      ];
      for (const [type, version] of hostile) {
        const assets = await vault.assets();
        await assertRejects(
          () => createContent(vault.contents, assets, type, version, BY),
          ArgumentError,
        );
      }
      const documents = [...Deno.readDirSync(join(folder, "docs"))].map((entry) => entry.name);
      const totals = await (await vault.assets()).totals();
      assertEquals(totals.live.count, 0, JSON.stringify(documents));
    } finally {
      await vault.close();
    }
  });
});

Deno.test("content create: a disk that refuses the first chunk leaves no document behind", async () => {
  await inFolder(async (folder) => {
    const { storage } = await createVault(folder);
    // The storage takes doc.json and refuses every write after it, as a full disk does.
    let writes = 0;
    const create = (path: string, bytes: Uint8Array) => {
      writes += 1;
      if (!path.endsWith("doc.json")) {
        return Promise.reject(new Deno.errors.PermissionDenied("the disk is full"));
      }
      return storage.create(path, bytes);
    };
    const full: VaultStorage = new Proxy(storage, {
      get: (target, key) => {
        if (key === "create") return create;
        const value: unknown = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const files = new ContentFiles(full, REPLICA_A, null);
    await assertRejects(() => files.create(NOTES.type, 1));
    assert(writes >= 2);
    const left = [...Deno.readDirSync(join(folder, "docs"))];
    for (const entry of left) {
      const inside = [...Deno.readDirSync(join(folder, "docs", entry.name))].map((file) =>
        file.name
      );
      assert(!inside.includes("doc.json"), `a half document: ${inside.join(", ")}`);
    }
  });
});
