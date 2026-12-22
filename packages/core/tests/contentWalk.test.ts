/**
 * @module
 * Search's cold walk of a vault's content documents (#2079): every document the registry holds is
 * named by its saved version, a page and a batch at a time; only those search calls stale are read
 * and sent; a document that fails to read is logged and the rest still are; a vault closed
 * mid-walk stops it; a failure to list ends it, logged, never thrown; and the feed names its
 * entries by the vault worker's version so the next walk reads nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { applyContentEdits, createContentDocument, joinContentType } from "@notorious/model";
import { FIXTURE_CARDS } from "#content-fixtures";
import { ownField } from "@notorious/validation";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { type WalkSearch, type WalkVault, walkVaultContent } from "../src/contentWalk.ts";
import { contentSearchFeed } from "../src/contentSearchWiring.ts";

joinContentType("timers", FIXTURE_CARDS);

const VAULT = "01JB8Q00000000000000000VAT";
const BROKEN = "01JB8Q0000000000000000BRKN";

/**
 * The `count`th document's id: a vault id.
 */
function documentId(count: number): string {
  return `01JB8Q00000000000000${String(count).padStart(6, "0")}`;
}

/**
 * A card document with one cell, as the vault holds its state.
 */
function cardState(word: string): Uint8Array {
  const document = createContentDocument(FIXTURE_CARDS, 1);
  applyContentEdits(document, FIXTURE_CARDS, [
    { operation: "set", root: "cells", key: "r1", value: word },
  ]);
  document.commit("seed");
  return document.exportSince(null);
}

/**
 * A document as the registry answers it.
 */
function entry(id: string) {
  return {
    id,
    kind: "document",
    type: FIXTURE_CARDS.type,
    group: "document",
    bytes: 1,
    name: id,
    addedBy: "person",
    added: 0,
    project: null,
    trashed: false,
  };
}

/**
 * A vault of `ids`, answered two to a page, each document's version `v.<id>`, counting reads.
 */
function vaultOf(ids: readonly string[]) {
  const reads: string[] = [];
  const vault: WalkVault = {
    assetRequest: (message) => {
      // The finder pages by the last id, two to a page.
      const after = ownField(ownField(message, "query"), "after");
      const start = typeof after === "string" ? ids.indexOf(after) + 1 : 0;
      const page = ids.slice(start, start + 2);
      const next = start + 2 < ids.length ? page.at(-1) ?? null : null;
      return Promise.resolve({ assets: page.map(entry), next });
    },
    contentVersions: (documents) => {
      reads.push(`versions ${documents.length}`);
      return Promise.resolve(new Map(documents.map((id) => [id, `v.${id}`])));
    },
    readContent: (document) => {
      reads.push(`read ${document}`);
      if (document === BROKEN) return Promise.reject(new Error("the chunks did not read"));
      return Promise.resolve(cardState(`word${document.slice(-2)}`));
    },
  };
  return { vault, reads };
}

/**
 * A search that calls stale every document not in `current`, keeping what it is sent.
 */
function searchOf(current: ReadonlySet<string> = new Set()) {
  const sent: { asset: string; version: string; text: string }[] = [];
  const search: WalkSearch = {
    stale: (_vault, assets) =>
      Promise.resolve(assets.filter((each) => !current.has(each.asset)).map((each) => each.asset)),
    content: (_vault, asset, version, entries) => {
      sent.push({ asset, version, text: entries.map((each) => each.text).join(" ") });
      return Promise.resolve();
    },
  };
  return { search, sent };
}

Deno.test("content walk: the stale documents alone are read and sent, at their versions", async () => {
  const ids = [1, 2, 3, 4, 5].map(documentId);
  const { vault, reads } = vaultOf(ids);
  const { search, sent } = searchOf(new Set([ids[1] ?? "", ids[3] ?? ""]));
  const read = await walkVaultContent(VAULT, vault, search, () => true);
  assertEquals(read, 3);
  assertEquals(sent.map((each) => each.asset), [ids[0], ids[2], ids[4]]);
  assertEquals(sent[0]?.version, `v.${ids[0]}`);
  assert(sent[0]?.text.includes("word01"), JSON.stringify(sent[0]));
  // Every page was listed, the versions named in one batch, and nothing current read.
  assertEquals(reads.filter((each) => each.startsWith("versions")), ["versions 5"]);
  assertEquals(reads.filter((each) => each.startsWith("read")).length, 3);
});

Deno.test("content walk: a document that fails to read is logged and the rest are still read", async () => {
  const ids = [documentId(1), BROKEN, documentId(3)];
  const { vault } = vaultOf(ids);
  const { search, sent } = searchOf();
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    assertEquals(await walkVaultContent(VAULT, vault, search, () => true), 2);
  } finally {
    unroute();
  }
  assertEquals(sent.map((each) => each.asset), [ids[0], ids[2]]);
  assertEquals(lines.length, 1);
});

Deno.test("content walk: a vault closed mid-walk stops it, and one that cannot list ends it logged", async () => {
  const ids = [1, 2, 3, 4].map(documentId);
  const { vault } = vaultOf(ids);
  const { search, sent } = searchOf();
  let open = true;
  const closing: WalkSearch = {
    ...search,
    content: async (...call) => {
      await search.content(...call);
      open = false;
    },
  };
  assertEquals(await walkVaultContent(VAULT, vault, closing, () => open), 1);
  assertEquals(sent.length, 1, "nothing after the vault closed");
  // A registry that cannot answer ends the walk with nothing read, never a throw.
  const failing: WalkVault = { ...vault, assetRequest: () => Promise.reject(new Error("closed")) };
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    assertEquals(await walkVaultContent(VAULT, failing, search, () => true), 0);
  } finally {
    unroute();
  }
  assertEquals(lines.length, 1);
});

Deno.test("content walk: a registry answer of no form ends the walk and reads nothing", async () => {
  const { vault, reads } = vaultOf([documentId(1)]);
  const hostile: WalkVault = {
    ...vault,
    assetRequest: () => Promise.resolve({ assets: [{ id: "__proto__" }], next: null }),
  };
  const { search, sent } = searchOf();
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    assertEquals(await walkVaultContent(VAULT, hostile, search, () => true), 0);
  } finally {
    unroute();
  }
  assertEquals([sent, reads.filter((each) => each.startsWith("read"))], [[], []]);
  assertEquals(lines.length, 1);
});

Deno.test("content walk: the feed names its entries by the vault worker's version", async () => {
  const document = documentId(7);
  const { vault } = vaultOf([document]);
  const { search, sent } = searchOf();
  const pool = { get: () => Promise.resolve({ holdersOf: () => ["01JB8Q00000000000000000BRD"] }) };
  const feed = contentSearchFeed(pool, search, () => ({ id: VAULT, thread: vault }));
  feed({
    type: "content.searchEntries",
    document,
    version: "v.feeds-own",
    entries: [{ key: "r1", text: "harbor" }],
  });
  for (let wait = 0; wait < 100 && sent.length === 0; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assertEquals(sent, [{ asset: document, version: `v.${document}`, text: "harbor" }]);
});
