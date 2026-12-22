/**
 * The asset registry (assetRegistry.ts, #1664, ADR-0435): an entry is written whole and read by
 * named keys, every field is checked on the way in and read leniently on the way out, two devices
 * that rename and trash one asset at once keep both, a forged flood costs a read nothing, names
 * never enter the registry's history, and the sizes by group follow every change.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  assetGroupOf,
  AssetRegistry,
  AssetRegistryError,
  CrdtDocument,
  MAX_ASSETS,
  type NewAsset,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

const FILE = "01JB8Q00000000000000000F01";
const OTHER = "01JB8Q00000000000000000F02";
const DOCUMENT = "01JB8Q00000000000000000D01";
const LABEL = "01JB8Q00000000000000000A01";
const LABEL_TWO = "01JB8Q00000000000000000A02";
const BLOB = "a".repeat(64);

/**
 * A picture of 1,000 bytes, unless told otherwise.
 */
function picture(fields: Partial<NewAsset> = {}): NewAsset {
  return {
    id: FILE,
    kind: "file",
    type: "image/png",
    blob: BLOB,
    bytes: 1_000,
    label: LABEL,
    addedBy: "person:Ada on Laptop",
    added: 1_700_000_000_000,
    project: null,
    ...fields,
  };
}

/**
 * A fresh registry over a fresh document.
 */
function fresh(): { document: CrdtDocument; registry: AssetRegistry } {
  const document = CrdtDocument.create();
  return { document, registry: AssetRegistry.open(document) };
}

Deno.test("registry: an added file reads back field by field", () => {
  const { registry } = fresh();
  const entry = registry.add(picture());
  assertEquals(entry, {
    id: FILE,
    kind: "file",
    type: "image/png",
    blob: BLOB,
    bytes: 1_000,
    label: LABEL,
    addedBy: "person:Ada on Laptop",
    added: 1_700_000_000_000,
    project: null,
    trashed: false,
  });
  assertEquals(registry.get(FILE), entry);
  assertEquals(registry.size, 1);
  assert(registry.has(FILE));
});

Deno.test("registry: a document asset names no blob and a content type", () => {
  const { registry } = fresh();
  const entry = registry.add(
    picture({ id: DOCUMENT, kind: "document", type: "table", blob: null }),
  );
  assertEquals(entry.kind, "document");
  assertEquals(entry.blob, null);
});

Deno.test("registry: a field not in its form is refused and nothing is written", () => {
  const cases: Partial<NewAsset>[] = [
    { id: "not-an-id" },
    { id: "__proto__" },
    { type: "text/html; charset=utf-8" },
    { type: "x".repeat(5_000_000) },
    { kind: "document" },
    { blob: "../../escape" },
    { blob: null },
    { bytes: -1 },
    { bytes: Number.NaN },
    { label: "../labels/x" },
    { addedBy: "a".repeat(10_000) },
    { added: -5 },
    { project: "../../" },
  ];
  for (const fields of cases) {
    const { registry, document } = fresh();
    const before = document.version();
    const error = assertThrows(() => registry.add(picture(fields)), AssetRegistryError);
    assertEquals(error.problem, "bad_asset");
    assert(!document.changedSince(before), `wrote something for ${JSON.stringify(fields)}`);
  }
});

Deno.test("registry: an id named twice is refused", () => {
  const { registry } = fresh();
  registry.add(picture());
  assertEquals(assertThrows(() => registry.add(picture()), AssetRegistryError).problem, "exists");
});

Deno.test("registry: a registry already at its limit refuses the next add", () => {
  const { registry, document } = fresh();
  const ids = loroOf(document).getMap("assetIds");
  for (let index = 0; index < MAX_ASSETS; index++) ids.set(`k${index}`, true);
  document.commit();
  assertEquals(assertThrows(() => registry.add(picture()), AssetRegistryError).problem, "full");
});

Deno.test("registry: prototype words are never ids and leave the prototype alone", async () => {
  const { registry } = fresh();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(registry.get(word), null);
      assert(!registry.has(word));
      assertThrows(() => registry.setTrashed(word, true), AssetRegistryError);
    }
  });
});

Deno.test("registry: two devices that rename and trash one asset at once keep both", () => {
  const { document: first, registry } = fresh();
  registry.add(picture());
  const second = CrdtDocument.create();
  second.import(first.exportSince(null));
  const other = AssetRegistry.open(second);
  registry.relabel(FILE, LABEL_TWO);
  other.setTrashed(FILE, true);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  for (const each of [registry, other]) {
    assertEquals(each.get(FILE)?.label, LABEL_TWO);
    assertEquals(each.get(FILE)?.trashed, true);
  }
});

Deno.test("registry: a rename leaves no name in the registry's history", () => {
  const { document, registry } = fresh();
  registry.add(picture());
  registry.relabel(FILE, LABEL_TWO);
  const history = new TextDecoder("latin1").decode(document.exportSince(null));
  assert(!history.includes("holiday.png"));
  // Only label ids are written; the name lives in a sealed label file outside the history.
  assert(history.includes(LABEL_TWO));
});

Deno.test("registry: a forged entry of 200,000 keys and a 5 MB value read fast and lenient", () => {
  const { document, registry } = fresh();
  registry.add(picture());
  const map = loroOf(document).getMap(`asset:${FILE}`);
  for (let index = 0; index < 200_000; index++) map.set(`junk${index}`, index);
  map.set("type", "x".repeat(5 * 1024 * 1024));
  document.commit();
  // A forged type reads as an entry not in its form, never as text/html or a 5 MB string, and
  // the costly value is copied out once: the reads after the first take nothing.
  assertEquals(registry.get(FILE), null);
  const started = performance.now();
  for (let index = 0; index < 100; index++) registry.get(FILE);
  const took = performance.now() - started;
  assertFasterThan(took, 10, `100 reads took ${took} ms`);
});

Deno.test("registry: 100 entries of 50,000 read within registry.read.100-of-50k", () => {
  const { registry, document } = fresh();
  const ids: string[] = [];
  for (let index = 0; index < 50_000; index++) {
    const id = `01JB8Q${String(index).padStart(20, "0")}`;
    ids.push(id);
    registry.add(picture({ id }));
  }
  const fresh100 = AssetRegistry.open(document);
  const started = performance.now();
  for (let index = 0; index < 100; index++) fresh100.get(ids[index * 499] ?? "");
  const took = performance.now() - started;
  assertFasterThan(took, 10, `100 reads of 50,000 took ${took} ms`);
});

Deno.test("registry: a value forged to the wrong type reads as absent", () => {
  const { document, registry } = fresh();
  registry.add(picture());
  const map = loroOf(document).getMap(`asset:${FILE}`);
  map.set("bytes", "a lot");
  map.set("trashed", "yes");
  map.set("label", "../../x");
  map.set("project", { nested: true });
  document.commit();
  const entry = registry.get(FILE);
  assertEquals(entry?.bytes, 0);
  assertEquals(entry?.trashed, false);
  assertEquals(entry?.label, null);
  assertEquals(entry?.project, null);
});

Deno.test("registry: a newer schema is refused by name, and an unreadable one too", () => {
  for (const schema of [2, "one", -1]) {
    const document = CrdtDocument.create();
    loroOf(document).getMap("meta").set("schema", schema);
    document.commit();
    const error = assertThrows(() => AssetRegistry.open(document), AssetRegistryError);
    assertEquals(error.problem, "newer_schema");
  }
});

Deno.test("registry: a document's cached type and size are repaired from the document", () => {
  const { registry } = fresh();
  registry.add(picture({ id: DOCUMENT, kind: "document", type: "table", blob: null, bytes: 10 }));
  assert(registry.repairDocument(DOCUMENT, "doc", 99));
  assertEquals(registry.get(DOCUMENT)?.type, "doc");
  assertEquals(registry.get(DOCUMENT)?.bytes, 99);
  assert(!registry.repairDocument(DOCUMENT, "doc", 99));
  // A file is never repaired as a document, and a type that is not a content type is ignored.
  registry.add(picture());
  assert(!registry.repairDocument(FILE, "doc", 1));
  assert(!registry.repairDocument(DOCUMENT, "text/html", 1));
});

Deno.test("registry: sizes by group follow adds, trash and changes from another device", () => {
  const { document, registry } = fresh();
  registry.add(picture());
  registry.add(picture({ id: OTHER, type: "application/pdf", blob: "b".repeat(64), bytes: 500 }));
  let totals = registry.totals();
  assertEquals(totals.groups.image, { count: 1, bytes: 1_000 });
  assertEquals(totals.groups.pdf, { count: 1, bytes: 500 });
  assertEquals(totals.live, { count: 2, bytes: 1_500 });
  registry.setTrashed(OTHER, true);
  totals = registry.totals();
  assertEquals(totals.groups.pdf, { count: 0, bytes: 0 });
  assertEquals(totals.trashed, { count: 1, bytes: 500 });
  // A change another device made arrives by import and is counted too.
  const second = CrdtDocument.create();
  second.import(document.exportSince(null));
  AssetRegistry.open(second).add(
    picture({ id: DOCUMENT, kind: "document", type: "table", blob: null }),
  );
  document.import(second.exportSince(null));
  assertEquals(registry.totals().groups.document.count, 1);
});

Deno.test("registry: two assets sharing one blob count its bytes on disk once", () => {
  const { registry } = fresh();
  registry.add(picture());
  registry.add(picture({ id: OTHER }));
  const totals = registry.totals();
  assertEquals(totals.live.bytes, 2_000);
  assertEquals(totals.stored, 1_000);
});

Deno.test("registry: each type falls in its group, and an unknown one in other", () => {
  const cases: [string, string][] = [
    ["image/png", "image"],
    ["video/mp4", "video"],
    ["audio/wav", "audio"],
    ["application/pdf", "pdf"],
    ["application/json", "data"],
    ["text/csv", "data"],
    ["application/zip", "archive"],
    ["text/plain", "text"],
    ["application/octet-stream", "other"],
    ["constructor/__proto__", "other"],
  ];
  for (const [type, group] of cases) assertEquals(assetGroupOf({ kind: "file", type }), group);
  assertEquals(assetGroupOf({ kind: "document", type: "table" }), "document");
});

Deno.test("registry: an asset is pointed at the same bytes under another blob name, and only a blob's name will do (#2395)", () => {
  const { registry } = fresh();
  const keyed = "b".repeat(64);
  registry.add(picture());
  registry.add(picture({ id: OTHER }));
  registry.add({
    id: DOCUMENT,
    kind: "document",
    type: "dataset",
    blob: null,
    bytes: 10,
    label: null,
    addedBy: "x",
    added: 1,
    project: null,
  });
  assertEquals(registry.reblob(FILE, keyed), true);
  assertEquals(registry.get(FILE)?.blob, keyed);
  // Again, the same name: nothing to write. Another asset and its blob are untouched.
  assertEquals(registry.reblob(FILE, keyed), false);
  assertEquals(registry.get(OTHER)?.blob, BLOB);
  for (
    const bad of ["", "B".repeat(64), "b".repeat(63), `${keyed}.png`, "../x", ...PROTOTYPE_WORDS]
  ) {
    assertThrows(() => registry.reblob(FILE, bad), AssetRegistryError);
  }
  assertThrows(() => registry.reblob(DOCUMENT, keyed), AssetRegistryError);
  assertThrows(() => registry.reblob("01JB8Q00000000000000000NOP", keyed), AssetRegistryError);
  assertEquals(registry.get(FILE)?.blob, keyed);
});
