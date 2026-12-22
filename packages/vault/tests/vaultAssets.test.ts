/**
 * The asset registry on disk (vaultAssets.ts, assetMessages.ts, #1664, ADR-0435): the folder is
 * made on first open, every write is on disk before it is answered, names live only in label
 * files, a registry chunk past 4 MB is refused before Loro reads it, two devices that rename and
 * trash one asset keep both, a full disk loses nothing, a crash between a document and the
 * registry is repaired, and the storage view's finder and sizes answer from the registry.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import { LABELS_FOLDER } from "@notorious/model";
import type { AssetQuery } from "@notorious/protocol/assets";
import {
  type AssetRequest,
  ASSETS_FOLDER,
  encodeChunk,
  handleAssetMessage,
  MAX_REGISTRY_CHUNK,
  newId,
  VaultAssets,
  type VaultService,
} from "../module.ts";

/**
 * A picture request of `bytes` bytes, named `name`.
 */
function picture(fields: Partial<AssetRequest> = {}): AssetRequest {
  return {
    kind: "file",
    type: "image/png",
    blob: "a".repeat(64),
    bytes: 1_000,
    addedBy: "person:Ada on Laptop",
    added: 1_700_000_000_000,
    project: null,
    name: "holiday.png",
    ...fields,
  };
}

/**
 * Every file the storage holds under `folder`, by path.
 */
async function filesUnder(storage: MemoryStorage, folder: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await storage.list(folder)) {
    const path = `${folder}/${entry.name}`;
    if (entry.isFolder) out.push(...await filesUnder(storage, path));
    else out.push(path);
  }
  return out;
}

/**
 * Every byte the registry's change files hold, as Latin-1 text to search in.
 */
async function registryBytes(storage: MemoryStorage): Promise<string> {
  let text = "";
  for (const path of await filesUnder(storage, ASSETS_FOLDER)) {
    if (path.startsWith(`${LABELS_FOLDER}/`)) continue;
    text += new TextDecoder("latin1").decode(await storage.read(path));
  }
  return text;
}

const QUERY: AssetQuery = {
  sort: "oldest",
  group: null,
  trashed: false,
  addedBefore: null,
  after: null,
  limit: 200,
};

Deno.test("vault assets: the registry's folder is made on first open and survives a reopen", async () => {
  const storage = new MemoryStorage();
  const replica = newId();
  const assets = await VaultAssets.open(storage, replica);
  const added = await assets.add(picture());
  assertEquals(added.name, "holiday.png");
  assertEquals(added.group, "image");
  const again = await VaultAssets.open(storage, replica);
  assertEquals(await again.get(added.id), added);
  assert((await filesUnder(storage, ASSETS_FOLDER)).includes(`${ASSETS_FOLDER}/doc.json`));
});

Deno.test("vault assets: a name lives only in its label file, and a rename writes a new one", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const added = await assets.add(picture({ name: "secret-plan.png" }));
  const renamed = await assets.rename(added.id, "beach.png");
  assertEquals(renamed.name, "beach.png");
  const history = await registryBytes(storage);
  assert(!history.includes("secret-plan"), "the registry's files hold the old name");
  assert(!history.includes("beach.png"), "the registry's files hold the new name");
  const labels = await filesUnder(storage, LABELS_FOLDER);
  assertEquals(labels.length, 2);
});

Deno.test("vault assets: two devices that rename and trash one asset at once keep both", async () => {
  const storage = new MemoryStorage();
  const first = await VaultAssets.open(storage, newId());
  const added = await first.add(picture());
  const second = await VaultAssets.open(storage, newId());
  await first.rename(added.id, "renamed.png");
  await second.setTrashed([added.id], true);
  await first.refresh();
  await second.refresh();
  for (const each of [first, second]) {
    const read = await each.get(added.id);
    assertEquals(read?.name, "renamed.png");
    assertEquals(read?.trashed, true);
  }
});

Deno.test("vault assets: a registry chunk past 4 MB is refused before Loro reads it", async () => {
  const storage = new MemoryStorage();
  const replica = newId();
  await VaultAssets.open(storage, replica);
  const flooder = newId();
  const payload = new Uint8Array(MAX_REGISTRY_CHUNK + 1);
  await storage.create(
    `${ASSETS_FOLDER}/changes/${flooder}/000001.chg`,
    await encodeChunk(flooder, 1, payload),
  );
  const reopened = await VaultAssets.open(storage, replica);
  assert(
    reopened.skipped.some((file) => file.path.includes(flooder) && file.problem === "too_large"),
    JSON.stringify(reopened.skipped),
  );
});

Deno.test("vault assets: a full disk loses nothing and writes no half asset", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  storage.fillUp();
  await assertRejects(() => assets.add(picture()));
  storage.makeRoom();
  // Nothing was named, since the label failed first; the next store goes through whole.
  assertEquals((await assets.find(QUERY)).assets.length, 0);
  const added = await assets.add(picture());
  assertEquals((await assets.find(QUERY)).assets.map((asset) => asset.id), [added.id]);
});

Deno.test("vault assets: a save the disk refuses after the label is kept for the next save", async () => {
  const storage = new MemoryStorage();
  const replica = newId();
  const assets = await VaultAssets.open(storage, replica);
  const added = await assets.add(picture());
  // The label goes through and the chunk does not: the change waits in memory, then is saved.
  const room = await storage.list(LABELS_FOLDER);
  assertEquals(room.length, 1);
  storage.fillUp();
  await assertRejects(() => assets.setTrashed([added.id], true));
  storage.makeRoom();
  await assets.flush();
  const reopened = await VaultAssets.open(storage, replica);
  assertEquals((await reopened.get(added.id))?.trashed, true);
});

Deno.test("vault assets: a crash between a document and the registry is repaired on open", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const document = await assets.add(
    picture({ kind: "document", type: "table", blob: null, bytes: 10, name: "Budget" }),
  );
  // The document moved on to a new type and size, and the registry's step never ran.
  assert(await assets.repairDocument(document.id, "doc", 4_096));
  const read = await assets.get(document.id);
  assertEquals([read?.type, read?.bytes], ["doc", 4_096]);
  assert(!(await assets.repairDocument(document.id, "doc", 4_096)));
});

Deno.test("vault assets: the finder answers old, large, grouped and trashed files a page at a time", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  // An old small picture, a large video and a newer PDF.
  const old = await assets.add(picture({ added: 1_000, bytes: 10, name: "old.png" }));
  const big = await assets.add(
    picture({ added: 5_000, bytes: 9_000, type: "video/mp4", blob: "b".repeat(64), name: "big" }),
  );
  const pdf = await assets.add(
    picture({ added: 9_000, bytes: 500, type: "application/pdf", blob: "c".repeat(64) }),
  );
  assertEquals(
    (await assets.find({ ...QUERY, addedBefore: 5_000 })).assets.map((asset) => asset.id),
    [
      old.id,
    ],
  );
  // Largest first, a page of two and then the rest.
  const largest = await assets.find({ ...QUERY, sort: "largest", limit: 2 });
  assertEquals(largest.assets.map((asset) => asset.id), [big.id, pdf.id]);
  assertEquals(largest.next, pdf.id);
  const rest = await assets.find({ ...QUERY, sort: "largest", limit: 2, after: largest.next });
  assertEquals(rest.assets.map((asset) => asset.id), [old.id]);
  assertEquals(rest.next, null);
  assertEquals((await assets.find({ ...QUERY, group: "pdf" })).assets.map((asset) => asset.id), [
    pdf.id,
  ]);
  // The trash is found apart, and the sizes count it apart.
  await assets.setTrashed([old.id], true);
  assertEquals((await assets.find({ ...QUERY, trashed: true })).assets.map((asset) => asset.id), [
    old.id,
  ]);
  const totals = await assets.totals();
  assertEquals(totals.groups.video, { count: 1, bytes: 9_000 });
  assertEquals(totals.trashed, { count: 1, bytes: 10 });
});

Deno.test("vault assets: a trash naming one unknown asset changes none", async () => {
  const storage = new MemoryStorage();
  const assets = await VaultAssets.open(storage, newId());
  const added = await assets.add(picture());
  await assertRejects(() => assets.setTrashed([added.id, newId()], true));
  assertEquals((await assets.get(added.id))?.trashed, false);
});

Deno.test("vault assets: a label file that is missing or broken reads as an untitled file", async () => {
  const storage = new MemoryStorage();
  const replica = newId();
  const assets = await VaultAssets.open(storage, replica);
  const added = await assets.add(picture());
  const [label] = await filesUnder(storage, LABELS_FOLDER);
  assert(label !== undefined, "no label written");
  await storage.remove(label);
  await storage.create(label, new TextEncoder().encode("<script>alert(1)</script>"));
  const reopened = await VaultAssets.open(storage, replica);
  assertEquals((await reopened.get(added.id))?.name, "Untitled file");
});

Deno.test("asset messages: a hostile message is refused by name and the vault is untouched", () => {
  const replies: unknown[] = [];
  let asked = false;
  const vault = (): VaultService => {
    asked = true;
    throw new RangeError("no vault should be reached");
  };
  const hostile = [
    { type: "vault.assets.get", id: 1, asset: "../../etc" },
    { type: "vault.assets.rename", id: 2, asset: newId(), name: "" },
    { type: "vault.assets.trash", id: 3, assets: [], trashed: true },
    { type: "vault.assets.find", id: 4, query: { ...QUERY, limit: 100_000 } },
    { type: "vault.assets.trash", id: 5, assets: Array(101).fill(newId()), trashed: true },
  ];
  for (const message of hostile) {
    assert(handleAssetMessage(vault, message, (reply) => replies.push(reply)));
  }
  assertEquals(replies.length, hostile.length);
  assert(!asked);
  assert(!handleAssetMessage(vault, { type: "vault.health", id: 9 }, () => {}));
});
