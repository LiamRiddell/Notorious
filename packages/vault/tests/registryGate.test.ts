import { assert, assertEquals } from "@std/assert";
import { MemoryStorage } from "@notorious/storage/memory";
import {
  AssetRegistry,
  CrdtDocument,
  forgeRegistryFlood,
  MAX_REGISTRY_CHUNK_OPERATIONS,
} from "@notorious/model";
import { ASSETS_FOLDER, encodeChunk, newId, VaultAssets } from "../module.ts";

/**
 * A chunk from another device that floods one registry entry is refused before the registry
 * reads it (#1664, registryGate.ts), and so is the rest of that device's chain; honest chunks of
 * other devices come in.
 */

const ASSET = "01JB8Q00000000000000000ZZZ";

/**
 * A replica's registry as it writes it, with one asset: the document, to cut chunks from.
 */
function hostileRegistry(writer: string): CrdtDocument {
  const document = CrdtDocument.create(writer);
  AssetRegistry.open(document).add({
    id: ASSET,
    kind: "file",
    type: "image/png",
    blob: "a".repeat(64),
    bytes: 10,
    label: null,
    addedBy: "person:Mallory on Laptop",
    added: 1,
    project: null,
  });
  return document;
}

async function put(
  storage: MemoryStorage,
  writer: string,
  number: number,
  bytes: Uint8Array,
): Promise<string> {
  const path = `${ASSETS_FOLDER}/changes/${writer}/${String(number).padStart(6, "0")}.chg`;
  await storage.create(path, await encodeChunk(writer, number, bytes));
  return path;
}

Deno.test("registry gate: a flooded entry is refused by name, with the writer's later chunks", async () => {
  const storage = new MemoryStorage();
  const mine = newId();
  await VaultAssets.open(storage, mine);
  const writer = newId();
  const document = hostileRegistry(writer);
  const honest = await put(storage, writer, 1, document.exportSince(null));
  const flood = forgeRegistryFlood(document, {
    writer,
    asset: ASSET,
    keys: 5_000,
    valueLength: 100,
  });
  const flooded = await put(storage, writer, 2, flood);
  const after = await put(storage, writer, 3, document.exportSince(null));
  const reopened = await VaultAssets.open(storage, mine);
  const skipped = new Map(reopened.skipped.map((file) => [file.path, file.problem]));
  assertEquals(skipped.get(flooded), "flooded");
  assertEquals(skipped.get(after), "follows_flooded");
  assertEquals(skipped.has(honest), false);
  // The honest first chunk is in, and the entry holds only its named fields.
  assertEquals((await reopened.get(ASSET))?.type, "image/png");
  assertEquals(reopened.registry.size, 1);
  // Reopened again (a replay of the same files) the answer is the same.
  const again = await VaultAssets.open(storage, mine);
  assertEquals(again.skipped.map((file) => file.problem).sort(), ["flooded", "follows_flooded"]);
});

Deno.test("registry gate: a chunk of too many operations is refused from its header alone", async () => {
  const storage = new MemoryStorage();
  const mine = newId();
  await VaultAssets.open(storage, mine);
  const writer = newId();
  const document = hostileRegistry(writer);
  await put(storage, writer, 1, document.exportSince(null));
  const flood = forgeRegistryFlood(document, {
    writer,
    asset: ASSET,
    keys: MAX_REGISTRY_CHUNK_OPERATIONS + 1,
    valueLength: 0,
  });
  const path = await put(storage, writer, 2, flood);
  const reopened = await VaultAssets.open(storage, mine);
  assertEquals(reopened.skipped.filter((file) => file.path === path).map((file) => file.problem), [
    "flooded",
  ]);
});

Deno.test("registry gate: another device's honest chunks come in, and its own chain is not looked at", async () => {
  const storage = new MemoryStorage();
  const first = await VaultAssets.open(storage, newId());
  const second = await VaultAssets.open(storage, newId());
  const added = await second.add({
    kind: "file",
    type: "image/png",
    blob: "b".repeat(64),
    bytes: 1_000,
    addedBy: "person:Ada on Laptop",
    added: 1,
    project: null,
    name: "holiday.png",
  });
  await first.refresh();
  assertEquals((await first.get(added.id))?.type, "image/png");
  assertEquals((await VaultAssets.open(storage, newId())).skipped, []);
});

Deno.test("registry gate: a refused chunk the writer replaces is no reason to refuse a different device", async () => {
  const storage = new MemoryStorage();
  const mine = newId();
  await VaultAssets.open(storage, mine);
  // Mallory writes an honest first chunk, then a flood of three unknown keys.
  const mallory = newId();
  const bad = hostileRegistry(mallory);
  await put(storage, mallory, 1, bad.exportSince(null));
  await put(
    storage,
    mallory,
    2,
    forgeRegistryFlood(bad, { writer: mallory, asset: ASSET, keys: 3, valueLength: 0 }),
  );
  // Ada, another device, writes honestly beside her.
  const other = await VaultAssets.open(storage, newId());
  await other.add({
    kind: "file",
    type: "text/plain",
    blob: "c".repeat(64),
    bytes: 5,
    addedBy: "person:Ada on Laptop",
    added: 1,
    project: null,
    name: "notes.txt",
  });
  // Opening reads both: only Mallory is refused.
  const reopened = await VaultAssets.open(storage, mine);
  assertEquals(reopened.skipped.filter((file) => file.problem === "flooded").length, 1);
  assert(reopened.registry.size >= 2, "Ada's asset and Mallory's honest first one are here");
});
