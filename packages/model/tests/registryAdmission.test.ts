import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  AssetRegistry,
  CrdtDocument,
  forgeRegistryFlood,
  MAX_REGISTRY_CHANGE_OPERATIONS,
  MAX_REGISTRY_TEXT,
  registryViolations,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A change to the asset registry is read in a detached copy before it goes in, and one that does
 * not look like the registry's own is a violation (#1664): the registry's reads stay at
 * `registry.read.100-of-50k` however a hostile replica floods an entry.
 */

const HOSTILE = "01JB8Q00000000000000000BBB";
const OWNER = "01JB8Q00000000000000000AAA";
const ASSET = "01JB8Q00000000000000000ZZZ";

/**
 * A registry of `count` honest assets, its document and the version it has reached.
 */
function registryOf(count: number): CrdtDocument {
  const document = CrdtDocument.create(OWNER);
  const registry = AssetRegistry.open(document);
  for (let index = 0; index < count; index++) {
    registry.add({
      id: `01JB8Q0000000000000000${String(index).padStart(4, "0")}`,
      kind: "file",
      type: "image/png",
      blob: "a".repeat(64),
      bytes: 10,
      label: null,
      addedBy: "person:Ada on Laptop",
      added: 1_700_000_000_000,
      project: null,
    });
  }
  return document;
}

/**
 * The update a replica writes over `base` by running `edit` on its own copy.
 */
function written(
  base: CrdtDocument,
  edit: (document: CrdtDocument) => void,
  writer: string = HOSTILE,
): Uint8Array {
  const copy = CrdtDocument.create(writer);
  copy.import(base.exportSince(null));
  edit(copy);
  copy.commit("edit");
  return copy.exportSince(base.version());
}

Deno.test("registry admission: the registry's own changes are no violation", () => {
  const base = registryOf(3);
  const other = CrdtDocument.create(HOSTILE);
  other.import(base.exportSince(null));
  const registry = AssetRegistry.open(other);
  const update = (() => {
    const before = other.version();
    registry.add({
      id: ASSET,
      kind: "document",
      type: "table",
      blob: null,
      bytes: 5,
      label: ASSET,
      addedBy: "agent:Claude",
      added: 1,
      project: null,
    });
    registry.setTrashed(ASSET, true);
    registry.relabel(ASSET, "01JB8Q00000000000000000YYY");
    return other.exportSince(before);
  })();
  assertEquals(registryViolations(base, [update]), []);
  assertEquals(registryViolations(base, []), []);
});

Deno.test("registry admission: a flooded entry is a violation, and nothing is applied", () => {
  const base = registryOf(5);
  const before = base.version();
  const flood = forgeRegistryFlood(base, {
    writer: HOSTILE,
    asset: `01JB8Q0000000000000000${"0000"}`,
    keys: 200_000,
    valueLength: 5_000_000,
  });
  const violations = registryViolations(base, [flood]);
  assert(violations.length >= 1, "Loro cuts the flood into changes, each past the bound");
  assertEquals(base.version(), before, "the document was never touched");
  // A flood with one key and one short value is a violation too: the key is not the registry's.
  const small = forgeRegistryFlood(base, {
    writer: HOSTILE,
    asset: ASSET,
    keys: 1,
    valueLength: 0,
  });
  assertEquals(registryViolations(base, [small]).length, 1);
});

Deno.test("registry admission: hostile: keys, containers and values the registry never writes", () => {
  const base = registryOf(1);
  // Each case is one edit a hostile replica makes, and the change it makes must be a violation.
  const cases: Array<[string, (document: CrdtDocument) => void]> = [
    [
      "an unknown entry key",
      (document) => loroOf(document).getMap(`asset:${ASSET}`).set("ref.1", 1),
    ],
    [
      "a prototype name",
      (document) => loroOf(document).getMap(`asset:${ASSET}`).set("__proto__", 1),
    ],
    [
      "a look-alike key",
      (document) => loroOf(document).getMap(`asset:${ASSET}`).set("kіnd", "file"),
    ],
    [
      "a long text",
      (document) =>
        loroOf(document).getMap(`asset:${ASSET}`).set("type", "x".repeat(MAX_REGISTRY_TEXT + 1)),
    ],
    [
      "a nested container",
      (document) =>
        loroOf(document).getMap(`asset:${ASSET}`).setContainer(
          "link",
          loroOf(document).getMap("x"),
        ),
    ],
    ["an unknown meta key", (document) => loroOf(document).getMap("meta").set("flood", 1)],
    ["a bad asset id", (document) => loroOf(document).getMap("assetIds").set("not-an-id", true)],
    ["a list", (document) => loroOf(document).getList("assetList").insert(0, 1)],
    ["a text", (document) => loroOf(document).getText("notes").insert(0, "x")],
    ["another root map", (document) => loroOf(document).getMap("elsewhere").set("a", 1)],
    [
      "an entry of a bad id",
      (document) => loroOf(document).getMap("asset:NOTANID").set("kind", "file"),
    ],
    [
      "a bytes value that is an object",
      (document) => loroOf(document).getMap(`asset:${ASSET}`).set("bytes", { a: 1 }),
    ],
    ...PROTOTYPE_WORDS.map((word): [string, (document: CrdtDocument) => void] => [
      `a map named ${word}`,
      (document) => loroOf(document).getMap(word).set("a", 1),
    ]),
  ];
  for (const [name, edit] of cases) {
    assertEquals(registryViolations(base, [written(base, edit)]).length, 1, name);
  }
});

Deno.test("registry admission: boundary: a change of the most operations, and one past it", () => {
  const base = registryOf(1);
  const at = written(base, (document) => {
    for (let index = 0; index < MAX_REGISTRY_CHANGE_OPERATIONS; index++) {
      loroOf(document).getMap("assetIds").set(
        `01JB8Q0000000000000000${String(1000 + index)}`,
        true,
      );
    }
  });
  assertEquals(registryViolations(base, [at]), []);
  const over = written(base, (document) => {
    for (let index = 0; index <= MAX_REGISTRY_CHANGE_OPERATIONS; index++) {
      loroOf(document).getMap("assetIds").set(
        `01JB8Q0000000000000000${String(1000 + index)}`,
        true,
      );
    }
  });
  assertEquals(registryViolations(base, [over]).length, 1);
});

Deno.test("registry admission: a bad change among good ones is the only violation, and damage is no violation", () => {
  const base = registryOf(1);
  const good = written(
    base,
    (document) => loroOf(document).getMap(`asset:${ASSET}`).set("trashed", true),
    "01JB8Q00000000000000000CCC",
  );
  const bad = written(
    base,
    (document) => loroOf(document).getMap(`asset:${ASSET}`).set("ref.1", 1),
  );
  const violations = registryViolations(base, [good, bad, new Uint8Array([1, 2, 3])]);
  assertEquals(violations.length, 1);
  assert(violations[0] !== undefined);
  // A replayed change the document already holds is not read again.
  base.import(good);
  assertEquals(registryViolations(base, [good]), []);
});
