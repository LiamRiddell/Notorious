/**
 * @module
 * The vault's style presets in its tree (#223, ADR-0233): saved, renamed and removed, listed by
 * name; the 51st refused; two devices saving at once both kept and listed alike, past the cap
 * too; names shown as written and never twice; prototype words as ordinary names and ids;
 * entries and style fields that cannot be read left out; and the tree's schema, migrated from 3.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { MAX_STYLE_PRESETS } from "@notorious/protocol";
import {
  CrdtDocument,
  readPresetStyle,
  readStylePresets,
  STYLE_PRESETS_ROOT,
  TreeError,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A sticky's style as Copy style keeps it.
 */
const STICKY = Object.freeze({ fill: "light_yellow", textAlign: "center", fontSize: "auto" });

/**
 * A shape's style as Copy style keeps it.
 */
const SHAPE = Object.freeze({ fill: "#2e8b57", border: "none", shape: "circle" });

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
  return assertThrows(edit, TreeError).problem;
}

/**
 * The names of a tree's style presets, in order.
 */
function names(tree: VaultTree): string[] {
  return tree.stylePresets().map((preset) => preset.name);
}

Deno.test("style presets: a vault with none reads as none, and reading makes no change", () => {
  const tree = new VaultTree();
  const before = tree.document.exportSince(null);
  assertEquals(tree.stylePresets(), []);
  assertEquals(tree.document.exportSince(null), before);
});

Deno.test("style presets: saved, listed by name, renamed and removed", () => {
  const tree = new VaultTree();
  tree.saveStylePreset("note", "Note", "sticky", STICKY);
  tree.saveStylePreset("go", "go button", "shape", SHAPE);
  tree.saveStylePreset("alert", "Alert", "shape", { fill: "red" });
  // By name in any case: Alert, go button, Note.
  assertEquals(names(tree), ["Alert", "go button", "Note"]);
  assertEquals(tree.stylePresets()[2], { id: "note", name: "Note", kind: "sticky", style: STICKY });
  tree.renameStylePreset("note", "Yellow note");
  // Renaming a preset to its own name in another case is no clash with itself.
  tree.renameStylePreset("alert", "ALERT");
  assertEquals(names(tree), ["ALERT", "go button", "Yellow note"]);
  tree.removeStylePreset("go");
  assertEquals(names(tree), ["ALERT", "Yellow note"]);
  // A replica reads the same presets.
  assertEquals(replicaOf(tree).stylePresets(), tree.stylePresets());
});

Deno.test("style presets: refusals name the problem and change nothing", () => {
  const tree = new VaultTree();
  tree.saveStylePreset("note", "Note", "sticky", STICKY);
  const before = tree.stylePresets();
  // An id or a name already used, then ids, names, kinds and styles that are no such thing.
  assertEquals(
    problemOf(() => tree.saveStylePreset("note", "Other", "sticky", STICKY)),
    "duplicate",
  );
  assertEquals(problemOf(() => tree.saveStylePreset("two", "NOTE", "sticky", STICKY)), "duplicate");
  assertEquals(problemOf(() => tree.saveStylePreset("bad id", "Two", "sticky", {})), "bad_id");
  assertEquals(problemOf(() => tree.saveStylePreset("two", "", "sticky", {})), "bad_name");
  assertEquals(problemOf(() => tree.saveStylePreset("two", "Two ", "sticky", {})), "bad_name");
  assertEquals(
    problemOf(() => tree.saveStylePreset("two", "x".repeat(65), "sticky", {})),
    "bad_name",
  );
  for (const kind of ["", "1sticky", "sticky shape", "constructor", "x".repeat(33)]) {
    assertEquals(problemOf(() => tree.saveStylePreset("two", "Two", kind, {})), "bad_kind", kind);
  }
  for (const style of [null, "fill", { fill: 3 }, { fontSize: -1 }, { shape: "blob" }]) {
    assertEquals(
      problemOf(() => tree.saveStylePreset("two", "Two", "shape", style)),
      "bad_style",
      JSON.stringify(style),
    );
  }
  // A preset that is not there can be neither renamed nor removed.
  assertEquals(problemOf(() => tree.renameStylePreset("gone", "Two")), "missing");
  assertEquals(problemOf(() => tree.renameStylePreset("note", "")), "bad_name");
  assertEquals(problemOf(() => tree.removeStylePreset("gone")), "missing");
  assertEquals(tree.stylePresets(), before);
});

Deno.test("style presets: the 51st is refused", () => {
  const tree = new VaultTree();
  for (let index = 0; index < MAX_STYLE_PRESETS; index++) {
    tree.saveStylePreset(`p${index}`, `Preset ${index}`, "sticky", STICKY);
  }
  assertEquals(tree.stylePresets().length, MAX_STYLE_PRESETS);
  assertEquals(
    problemOf(() => tree.saveStylePreset("extra", "Extra", "sticky", STICKY)),
    "too_many_presets",
  );
  // Taking one away makes room again.
  tree.removeStylePreset("p0");
  tree.saveStylePreset("extra", "Extra", "sticky", STICKY);
  assertEquals(tree.stylePresets().length, MAX_STYLE_PRESETS);
});

Deno.test("style presets: look-alike, hidden and bidi-override names are refused", () => {
  const tree = new VaultTree();
  tree.saveStylePreset("note", "Note", "sticky", STICKY);
  // A Cyrillic о and full-width letters read as the Latin name.
  for (const name of ["Nоte", "Ｎｏｔｅ", "nOTE"]) {
    assertEquals(problemOf(() => tree.saveStylePreset("two", name, "sticky", {})), "duplicate");
  }
  for (const name of ["‮etoN", "No​te2", "Note⁦", "No\nte", "\u0000", "\ud800"]) {
    assertEquals(problemOf(() => tree.saveStylePreset("two", name, "sticky", {})), "bad_name");
  }
  // Script-shaped text is an ordinary name, stored as written.
  tree.saveStylePreset("tag", "<script>alert(1)</script>", "shape", SHAPE);
  assertEquals(tree.stylePresets()[0]?.name, "<script>alert(1)</script>");
});

Deno.test("style presets: prototype words are ordinary names and ids", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of words) tree.saveStylePreset(word, word, "sticky", STICKY);
    assertEquals(new Set(tree.stylePresets().map((preset) => preset.id)), new Set(words));
    tree.renameStylePreset("__proto__", "__proto__ renamed");
    assert(tree.stylePresets().some((preset) => preset.name === "__proto__ renamed"));
    tree.removeStylePreset("__proto__");
    assert(!tree.stylePresets().some((preset) => preset.id === "__proto__"));
    assertEquals(replicaOf(tree).stylePresets(), tree.stylePresets());
  });
});

Deno.test("style presets: two devices saving at once both keep theirs, listed alike", () => {
  const first = new VaultTree();
  first.saveStylePreset("note", "Note", "sticky", STICKY);
  const second = replicaOf(first);
  first.saveStylePreset("go", "Go", "shape", SHAPE);
  second.saveStylePreset("alert", "Alert", "shape", { fill: "red" });
  // A rename on one device and a removal of another preset on the other both stay.
  first.renameStylePreset("note", "Yellow note");
  second.removeStylePreset("alert");
  second.saveStylePreset("calm", "Calm", "text", { textColor: "#2e8b57" });
  exchange(first, second);
  assertEquals(first.stylePresets(), second.stylePresets());
  assertEquals(names(first), ["Calm", "Go", "Yellow note"]);
});

Deno.test("style presets: two devices saving past the cap keep the same first 50", () => {
  const first = new VaultTree();
  for (let index = 0; index < MAX_STYLE_PRESETS - 2; index++) {
    first.saveStylePreset(`p${index}`, `Preset ${index}`, "sticky", STICKY);
  }
  const second = replicaOf(first);
  for (const index of [0, 1]) first.saveStylePreset(`a${index}`, `A ${index}`, "sticky", STICKY);
  for (const index of [0, 1]) second.saveStylePreset(`z${index}`, `Z ${index}`, "sticky", STICKY);
  exchange(first, second);
  // Four were saved past 48, so two of the stored 52 are left out, the same two everywhere.
  assertEquals(loroOf(first.document).getMap(STYLE_PRESETS_ROOT).keys().length, 52);
  assertEquals(first.stylePresets().length, MAX_STYLE_PRESETS);
  assertEquals(first.stylePresets(), second.stylePresets());
  assert(!names(first).includes("Z 1"));
  assertEquals(
    problemOf(() => second.saveStylePreset("z9", "Z 9", "sticky", STICKY)),
    "too_many_presets",
  );
});

Deno.test("style presets: an entry or a style field that cannot be read is left out", () => {
  const tree = new VaultTree();
  tree.saveStylePreset("note", "Note", "sticky", STICKY);
  const root = loroOf(tree.document).getMap(STYLE_PRESETS_ROOT);
  root.set("plain", { name: "Plain", kind: "sticky", style: {} });
  const noKind = root.setContainer("nokind", new LoroMap());
  noKind.set("name", "No kind");
  // A newer build's typeface and field, and a value out of range, are left out of the style.
  const newer = root.setContainer("newer", new LoroMap());
  newer.set("name", "Newer");
  newer.set("kind", "text");
  newer.set("style", { fill: "#ffffff", fontFamily: "Some new face", glow: 3, borderWidth: 99 });
  const noStyle = root.setContainer("nostyle", new LoroMap());
  noStyle.set("name", "No style");
  noStyle.set("kind", "shape");
  noStyle.set("style", "fill: red");
  assertEquals(names(tree), ["Newer", "No style", "Note"]);
  assertEquals(tree.stylePresets()[0]?.style, { fill: "#ffffff" });
  assertEquals(tree.stylePresets()[1]?.style, {});
  assertEquals(readStylePresets(null), []);
  assertEquals(readPresetStyle(null), {});
  assertEquals(readPresetStyle(Object.create(null)), {});
  // One that cannot be read can still not be renamed or removed by its id.
  assertEquals(problemOf(() => tree.removeStylePreset("nokind")), "missing");
});
