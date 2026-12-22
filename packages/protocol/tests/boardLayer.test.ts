/**
 * @module
 * Tests of a layer's shape as it travels (#135, ADR-0134): names of 1 to 100 plain characters, a
 * stacking key or none, two flags; the board's layers ordered by key then id; names compared as tag
 * names are, in any case, compatibility form and look-alike letter; a block naming a layer the
 * board lacks on Default; and the three layer edits read and refused as the protocol reads them.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  BOARD_LAYERS,
  byLayerOrder,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  LAYER,
  type Layer,
  LAYER_NAME,
  layerIdOf,
  layerNamed,
  MAX_LAYER_NAME,
  MAX_LAYERS,
} from "../module.ts";
import { BOARD_OPERATION } from "../src/collaborationMessages.ts";

/**
 * A shown, unlocked layer.
 */
function layer(id: string, name: string, z: string): Layer {
  return { id, name, z, hidden: false, locked: false };
}

Deno.test("layer: names of 1 to 100 plain characters", () => {
  for (const name of ["Notes", "x", "x".repeat(MAX_LAYER_NAME), "Ölçü", "\u{1f4a1} ideas", "a b"]) {
    assert(check(LAYER_NAME, name).ok, name);
  }
  const refused = [
    "",
    " Notes",
    "Notes ",
    "x".repeat(MAX_LAYER_NAME + 1),
    "No​tes",
    "‮ston",
    "a\nb",
    "\uD800",
    // Invisible characters (#831), which would make two names read as one.
    "No\u00ADtes",
    "Notes\u{E0001}",
    "No\u180Etes",
    "No\uFFFBtes",
  ];
  for (const name of refused) assert(!check(LAYER_NAME, name).ok, JSON.stringify(name));
});

Deno.test("layer: a key or none, two flags, and at most MAX_LAYERS on a board", () => {
  assert(check(LAYER, layer("l1", "Notes", "V1")).ok);
  assert(check(LAYER, DEFAULT_LAYER).ok, "an empty key is the bottom");
  assert(!check(LAYER, layer("l1", "Notes", "no key")).ok);
  assert(!check(LAYER, { ...layer("l1", "Notes", "V1"), hidden: "yes" }).ok);
  assert(!check(LAYER, layer("bad id!", "Notes", "V1")).ok);
  const many = Array.from({ length: MAX_LAYERS + 1 }, (_, at) => layer(`l${at}`, `L${at}`, "V1"));
  assert(check(BOARD_LAYERS, many.slice(0, MAX_LAYERS)).ok);
  assert(!check(BOARD_LAYERS, many).ok);
});

Deno.test("layer: ordered by key, then id, from the bottom", () => {
  const layers = [
    layer("b", "B", "V2"),
    layer("c", "C", "V1"),
    DEFAULT_LAYER,
    layer("a", "A", "V2"),
  ];
  assertEquals(layers.toSorted(byLayerOrder).map((one) => one.id), ["default", "c", "a", "b"]);
  assertEquals(byLayerOrder(layers[0] ?? DEFAULT_LAYER, layers[0] ?? DEFAULT_LAYER), 0);
});

Deno.test("layer: a name reads as another in any case, form and look-alike letter", () => {
  const layers = [DEFAULT_LAYER, layer("n", "Notes", "V1")];
  for (const name of ["notes", "NOTES", "Ｎｏｔｅｓ", "Nоtes"]) {
    assertEquals(layerNamed(layers, name)?.id, "n", name);
  }
  assertEquals(layerNamed(layers, "Nates"), undefined);
  assertEquals(layerNamed(layers, "notes", "n"), undefined, "the layer itself left out");
  assertEquals(layerNamed(layers, "default")?.id, DEFAULT_LAYER_ID);
});

Deno.test("layer: a block on a layer the board lacks, or none, is on Default", () => {
  const layers = [DEFAULT_LAYER, layer("n", "Notes", "V1")];
  assertEquals(layerIdOf(layers, "n"), "n");
  for (const id of [undefined, null, "gone", ...PROTOTYPE_WORDS]) {
    assertEquals(layerIdOf(layers, id), DEFAULT_LAYER_ID, String(id));
  }
});

Deno.test("layer edits: read whole, and refused when they are not one", () => {
  const read = (value: unknown) => check(BOARD_OPERATION, value).ok;
  assert(read({ action: "layer", layer: layer("n", "Notes", "V1") }));
  assert(read({ action: "layerRemove", id: "n" }));
  assert(read({ action: "blockLayer", id: "s1", layer: "n" }));
  assert(read({ action: "blockLayer", id: "s1", layer: null }));
  const sticky = { id: "s", kind: "sticky", x: 0, y: 0, w: 9, h: 9 };
  assert(read({ action: "add", block: { ...sticky, layer: "n" } }));
  assert(!read({ action: "add", block: { ...sticky, layer: "bad id!" } }));
  assert(!read({ action: "layer", layer: { id: "n", name: "Notes" } }), "the whole layer");
  assert(!read({ action: "blockLayer", id: "s1" }), "null names Default");
  assert(!read({ action: "layerRemove", id: "x".repeat(65) }));
  for (const word of PROTOTYPE_WORDS) {
    assert(read({ action: "blockLayer", id: "s1", layer: word }) === /^[\w-]+$/.test(word), word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "layer"), false);
});
