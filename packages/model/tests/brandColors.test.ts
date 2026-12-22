/**
 * @module
 * The vault's brand colors in its tree (#221, ADR-0182): added, renamed, removed and moved; the
 * 51st refused; two devices adding at once both kept and listed alike, past the cap too; names
 * shown as written and never twice; prototype words as ordinary names and ids; and the tree's
 * schema, migrated from none and refused when newer.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { MAX_BRAND_COLORS } from "@notorious/protocol";
import {
  BRAND_COLORS_ROOT,
  CrdtDocument,
  migrateTree,
  placeBrandColor,
  readBrandColors,
  readTreeSchema,
  type StoredBrandColor,
  TREE_SCHEMA,
  TreeError,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A second device's copy of `tree`.
 */
function replicaOf(tree: VaultTree): VaultTree {
  tree.commit();
  const document = CrdtDocument.create();
  document.import(tree.document.exportSince(null));
  return new VaultTree(document);
}

/**
 * Two devices sending each other everything they hold.
 */
function exchange(first: VaultTree, second: VaultTree): void {
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

/**
 * The problem a tree edit was refused with.
 */
function problemOf(edit: () => void): string {
  const error = assertThrows(edit, TreeError);
  return error.problem;
}

/**
 * The names of a tree's brand colors, in order.
 */
function names(tree: VaultTree): string[] {
  return tree.brandColors().map((color) => color.name);
}

Deno.test("brand colors: a vault with none reads as none, and reading makes no change", () => {
  const tree = new VaultTree();
  const before = tree.document.exportSince(null);
  assertEquals(tree.brandColors(), []);
  assertEquals(tree.document.exportSince(null), before);
});

Deno.test("brand colors: added last or before another, renamed, moved and removed", () => {
  const tree = new VaultTree();
  tree.addBrandColor("ink", "Ink", "#111111");
  tree.addBrandColor("sea", "Sea", "#2e8b57");
  tree.addBrandColor("sun", "Sun", "#ffcc00", "ink");
  assertEquals(names(tree), ["Sun", "Ink", "Sea"]);
  tree.renameBrandColor("sea", "Sea green");
  assertEquals(tree.brandColors()[2], { id: "sea", name: "Sea green", hex: "#2e8b57" });
  // Renaming a color to its own name, in another case, is no clash with itself.
  tree.renameBrandColor("ink", "INK");
  tree.reorderBrandColor("sun", null);
  assertEquals(names(tree), ["INK", "Sea green", "Sun"]);
  tree.reorderBrandColor("sun", "ink");
  assertEquals(names(tree), ["Sun", "INK", "Sea green"]);
  tree.reorderBrandColor("sun", "sun");
  assertEquals(names(tree), ["Sun", "INK", "Sea green"]);
  tree.removeBrandColor("ink");
  assertEquals(names(tree), ["Sun", "Sea green"]);
  // What a device opening the vault reads is the same.
  assertEquals(replicaOf(tree).brandColors(), tree.brandColors());
});

Deno.test("brand colors: refusals name the problem and change nothing", () => {
  const tree = new VaultTree();
  tree.addBrandColor("ink", "Ink", "#111111");
  const before = tree.brandColors();
  assertEquals(problemOf(() => tree.addBrandColor("ink", "Other", "#222222")), "duplicate");
  assertEquals(problemOf(() => tree.addBrandColor("two", "ink", "#222222")), "duplicate");
  assertEquals(problemOf(() => tree.addBrandColor("bad id", "Two", "#222222")), "bad_id");
  assertEquals(problemOf(() => tree.addBrandColor("two", "", "#222222")), "bad_name");
  assertEquals(problemOf(() => tree.addBrandColor("two", " Two", "#222222")), "bad_name");
  assertEquals(problemOf(() => tree.addBrandColor("two", "x".repeat(65), "#222222")), "bad_name");
  for (const hex of ["#ABCDEF", "#abc", "red", "", "#1234567", "url(x)"]) {
    assertEquals(problemOf(() => tree.addBrandColor("two", "Two", hex)), "bad_color", hex);
  }
  assertEquals(problemOf(() => tree.addBrandColor("two", "Two", "#222222", "gone")), "missing");
  assertEquals(problemOf(() => tree.renameBrandColor("gone", "Two")), "missing");
  assertEquals(problemOf(() => tree.renameBrandColor("ink", "")), "bad_name");
  assertEquals(problemOf(() => tree.removeBrandColor("gone")), "missing");
  assertEquals(problemOf(() => tree.reorderBrandColor("gone", null)), "missing");
  assertEquals(problemOf(() => tree.reorderBrandColor("ink", "gone")), "missing");
  assertEquals(tree.brandColors(), before);
});

Deno.test("brand colors: the 51st is refused", () => {
  const tree = new VaultTree();
  for (let index = 0; index < MAX_BRAND_COLORS; index++) {
    tree.addBrandColor(`c${index}`, `Color ${index}`, "#000000");
  }
  assertEquals(tree.brandColors().length, MAX_BRAND_COLORS);
  assertEquals(problemOf(() => tree.addBrandColor("extra", "Extra", "#000000")), "too_many_colors");
  // Taking one away makes room again.
  tree.removeBrandColor("c0");
  tree.addBrandColor("extra", "Extra", "#000000", "c1");
  assertEquals(names(tree).slice(0, 2), ["Extra", "Color 1"]);
});

Deno.test("brand colors: look-alike, hidden and bidi-override names are refused", () => {
  const tree = new VaultTree();
  tree.addBrandColor("ink", "Ink", "#111111");
  // A Cyrillic І and full-width letters read as the Latin name.
  for (const name of ["Іnk", "Ｉｎｋ", "iNK"]) {
    assertEquals(problemOf(() => tree.addBrandColor("two", name, "#222222")), "duplicate", name);
  }
  for (const name of ["‮knI", "In​k2", "Ink⁦", "In\nk", "\u0000", "\ud800"]) {
    assertEquals(problemOf(() => tree.addBrandColor("two", name, "#222222")), "bad_name", name);
  }
  // Script-shaped text is an ordinary name, stored as written.
  tree.addBrandColor("tag", "<script>alert(1)</script>", "#222222");
  assertEquals(tree.brandColors()[1]?.name, "<script>alert(1)</script>");
});

Deno.test("brand colors: prototype words are ordinary names and ids", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of words) tree.addBrandColor(word, word, "#123456");
    assertEquals(tree.brandColors().map((color) => color.id), words);
    tree.renameBrandColor("__proto__", "__proto__ renamed");
    tree.reorderBrandColor("__proto__", null);
    assertEquals(tree.brandColors().at(-1), {
      id: "__proto__",
      name: "__proto__ renamed",
      hex: "#123456",
    });
    tree.removeBrandColor("__proto__");
    assert(!tree.brandColors().some((color) => color.id === "__proto__"));
    assertEquals(replicaOf(tree).brandColors(), tree.brandColors());
  });
});

Deno.test("brand colors: two devices adding at once both keep theirs, listed alike", () => {
  const first = new VaultTree();
  first.addBrandColor("ink", "Ink", "#111111");
  const second = replicaOf(first);
  first.addBrandColor("sea", "Sea", "#2e8b57");
  second.addBrandColor("sun", "Sun", "#ffcc00");
  // A rename on one device and a move on the other both stay.
  first.renameBrandColor("ink", "Ink black");
  second.reorderBrandColor("ink", null);
  exchange(first, second);
  assertEquals(first.brandColors(), second.brandColors());
  assertEquals(new Set(names(first)), new Set(["Ink black", "Sea", "Sun"]));
  assertEquals(names(first).at(-1), "Ink black");
  // A color placed between the two that share a key still finds room.
  first.addBrandColor("mid", "Mid", "#777777", second.brandColors()[1]?.id ?? null);
  exchange(first, second);
  assertEquals(first.brandColors(), second.brandColors());
  assertEquals(names(first)[1], "Mid");
});

Deno.test("brand colors: two devices adding past the cap keep the same lowest 50", () => {
  const first = new VaultTree();
  for (let index = 0; index < MAX_BRAND_COLORS - 2; index++) {
    first.addBrandColor(`c${index}`, `Color ${index}`, "#000000");
  }
  const second = replicaOf(first);
  for (const index of [0, 1]) first.addBrandColor(`a${index}`, `First ${index}`, "#111111");
  assertEquals(problemOf(() => first.addBrandColor("a2", "First 2", "#111111")), "too_many_colors");
  for (const index of [0, 1]) second.addBrandColor(`b${index}`, `Second ${index}`, "#222222");
  exchange(first, second);
  // Four were added past 48, so two of the stored 52 are left out, the same two everywhere.
  assertEquals(readBrandColors(loroOf(first.document).getMap(BRAND_COLORS_ROOT)).length, 50);
  assertEquals(loroOf(first.document).getMap(BRAND_COLORS_ROOT).keys().length, 52);
  assertEquals(first.brandColors().length, MAX_BRAND_COLORS);
  assertEquals(first.brandColors(), second.brandColors());
  // The vault is full on both devices until one is taken away.
  assertEquals(
    problemOf(() => second.addBrandColor("b9", "Second 9", "#222222")),
    "too_many_colors",
  );
});

Deno.test("brand colors: an entry that cannot be read is left out", () => {
  const tree = new VaultTree();
  tree.addBrandColor("ink", "Ink", "#111111");
  const root = loroOf(tree.document).getMap(BRAND_COLORS_ROOT);
  root.set("plain", { name: "Plain", hex: "#222222", z: "V1" });
  const badHex = root.setContainer("bad", new LoroMap());
  badHex.set("name", "Bad");
  badHex.set("hex", "#GGGGGG");
  const noKey = root.setContainer("nokey", new LoroMap());
  noKey.set("name", "No key");
  noKey.set("hex", "#333333");
  noKey.set("z", 7);
  assertEquals(names(tree), ["No key", "Ink"]);
  assertEquals(readBrandColors(null), []);
  // One that cannot be read can still not be renamed or removed by its id.
  assertEquals(problemOf(() => tree.removeBrandColor("bad")), "missing");
});

Deno.test("brand colors: a color with no room in its gap renumbers the others in order", () => {
  const colors: StoredBrandColor[] = [
    { id: "a", name: "A", hex: "#000000", z: "V1" },
    { id: "b", name: "B", hex: "#000000", z: "V1" },
  ];
  const placement = placeBrandColor(colors, 1);
  const keys = [placement.renumbered[0]?.z, placement.z, placement.renumbered[1]?.z];
  assertEquals([...keys].sort(), keys);
  assertEquals(new Set(keys).size, 3);
  assertEquals(placeBrandColor([], 0), { z: "V1", renumbered: [] });
  assertEquals(placeBrandColor(colors, 99).renumbered, []);
});

Deno.test("tree schema: a tree with none is migrated to the current one, once", () => {
  const tree = new VaultTree();
  tree.createProject("Old");
  tree.commit();
  assertEquals(readTreeSchema(tree.document), 1);
  assertEquals(migrateTree(tree.document), 1);
  assertEquals(readTreeSchema(tree.document), TREE_SCHEMA);
  assertEquals(migrateTree(tree.document), TREE_SCHEMA);
  // Its entries are as they were, and a device migrating at once merges to the same tree.
  const other = replicaOf(new VaultTree(tree.document));
  assertEquals(other.entries().map((entry) => entry.name), ["Old"]);
  assertEquals(readTreeSchema(other.document), TREE_SCHEMA);
});

Deno.test("tree schema: a newer or malformed schema is refused by name", () => {
  for (const [schema, problem] of [[TREE_SCHEMA + 1, "newer_schema"], [0, "bad_schema"]] as const) {
    const tree = new VaultTree();
    loroOf(tree.document).getMap("meta").set("schema", schema);
    tree.commit();
    assertEquals(problemOf(() => migrateTree(tree.document)), problem);
  }
  for (const schema of ["2", 1.5, null, true]) {
    const tree = new VaultTree();
    loroOf(tree.document).getMap("meta").set("schema", schema);
    assertEquals(problemOf(() => readTreeSchema(tree.document)), "bad_schema", String(schema));
  }
});
