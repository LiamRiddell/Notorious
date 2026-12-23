/**
 * @module
 * A content document the asset registry has in the trash is refused as Trashed (ADR-0404 §2,
 * #1663): `vault.content.load` answers by name that it is in the trash, reads nothing and creates
 * nothing, and loads again once the document is restored. A document the registry does not name
 * loads as before, and a hostile id is refused as any other, never as trashed.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { type ContentTypePart, joinContentType } from "@notorious/model";
import { text } from "@notorious/validation";
import { NotFoundError } from "@notorious/validation/errors";
import { REPLICA_A } from "./historyKit.ts";
import { createContent, VaultService } from "../module.ts";
import { contentRequest } from "../src/contentPort.ts";

const NOTES: ContentTypePart = {
  type: "trashedNotes",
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
 * Runs `test` over a new vault with one content document, in a folder removed after.
 */
async function withDocument(
  test: (vault: VaultService, document: string, folder: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-trashed-" }));
  const folder = join(root, "Vault");
  const vault = await VaultService.start(folder, REPLICA_A, true);
  try {
    const { document } = await createContent(vault.contents, await vault.assets(), NOTES.type, 1, {
      name: "Plan",
      addedBy: "Pat",
      project: null,
    });
    await test(vault, document, folder);
  } finally {
    await vault.close();
    await removeWithRetry(root);
  }
}

/**
 * Asks the vault to load `document`, with the one port loading needs.
 */
function load(vault: VaultService, document: string): Promise<unknown> {
  const channel = new MessageChannel();
  return contentRequest(vault, { type: "vault.content.load", document }, [channel.port2])
    .finally(() => {
      channel.port1.close();
      channel.port2.close();
    });
}

Deno.test("content trashed: a document in the trash is refused by name, and loads again once restored", async () => {
  await withDocument(async (vault, document, folder) => {
    const assets = await vault.assets();
    assert(await load(vault, document) !== undefined, "loads before it is trashed");
    await assets.setTrashed([document], true);
    const error = await assertRejects(() => load(vault, document), NotFoundError);
    assertEquals(error.code, "vault.content-trashed");
    // The refusal reads nothing and writes nothing: its files are as they were.
    assert((await Deno.stat(join(folder, "docs", document, "doc.json"))).isFile);
    await assets.setTrashed([document], false);
    assert(await load(vault, document) !== undefined, "loads after it is restored");
  });
});

Deno.test("content trashed: hostile and unknown ids are refused as any other, never as trashed", async () => {
  await withDocument(async (vault) => {
    for (const hostile of [...PROTOTYPE_WORDS, "../x", "", "01JB8Q00000000000000000NON"]) {
      const error = await assertRejects(() => load(vault, hostile));
      assert(
        !(error instanceof NotFoundError) || error.code !== "vault.content-trashed",
        `${hostile}: never reported as trashed`,
      );
    }
  });
});
