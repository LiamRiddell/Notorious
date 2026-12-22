/**
 * @module
 * The vault's templates in its tree (#228, ADR-0232): added, renamed, described again and
 * removed; the 201st refused; two devices adding at once both kept and listed alike; names shown
 * as written; hostile ids, names and blobs refused; prototype words as ordinary names and ids; and
 * entries that cannot be read left out.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { MAX_TEMPLATES } from "@notorious/protocol";
import {
  CrdtDocument,
  readTemplates,
  type StoredTemplate,
  TEMPLATES_ROOT,
  TreeError,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A blob name of the kind given, made from one hex digit.
 */
function blob(digit: string, kind: "json" | "png"): string {
  return `${digit.repeat(64)}.${kind}`;
}

/**
 * A template to add, with `changes` over a plain one named `name`.
 */
function template(id: string, name: string, changes: Partial<StoredTemplate> = {}): StoredTemplate {
  return { id, name, description: "", blocks: 1, fragment: blob("a", "json"), ...changes };
}

/**
 * The problem a tree edit was refused with.
 */
function problemOf(edit: () => void): string {
  return assertThrows(edit, TreeError).problem;
}

/**
 * The names of a tree's templates, in order.
 */
function names(tree: VaultTree): string[] {
  return tree.templates().map((each) => each.name);
}

Deno.test("templates: a vault with none reads as none, and reading makes no change", () => {
  const tree = new VaultTree();
  assertEquals(tree.templates(), []);
  assertEquals(readTemplates(null), []);
  assertEquals(Object.hasOwn(loroOf(tree.document).getShallowValue(), TEMPLATES_ROOT), false);
});

Deno.test("templates: added, listed by name, renamed, described again and removed", () => {
  const tree = new VaultTree();
  tree.addTemplate(template("w", "Weekly plan", { blocks: 4, preview: blob("b", "png") }));
  tree.addTemplate(template("b", "brainstorm", { description: "Stickies in a grid" }));
  tree.addTemplate(template("a", "Brainstorm"));
  // By name, whatever its case, then by id, so every replica lists them alike.
  assertEquals(names(tree), ["Brainstorm", "brainstorm", "Weekly plan"]);
  assertEquals(tree.templates()[2], {
    id: "w",
    name: "Weekly plan",
    description: "",
    blocks: 4,
    preview: blob("b", "png"),
    fragment: blob("a", "json"),
  });
  tree.renameTemplate("w", "Week");
  assertEquals(tree.templates().find((each) => each.id === "w")?.description, "");
  tree.renameTemplate("w", "Week", "Seven days");
  assertEquals(tree.templates().find((each) => each.id === "w")?.description, "Seven days");
  tree.removeTemplate("b");
  assertEquals(names(tree), ["Brainstorm", "Week"]);
});

Deno.test("templates: refusals name the problem and change nothing", () => {
  const tree = new VaultTree();
  tree.addTemplate(template("t", "Kept"));
  assertEquals(problemOf(() => tree.addTemplate(template("t", "Again"))), "duplicate");
  assertEquals(problemOf(() => tree.renameTemplate("gone", "X")), "missing");
  assertEquals(problemOf(() => tree.removeTemplate("gone")), "missing");
  // An id that could name a path, a blob of the wrong kind or out of its folder, a count that is no
  // count, and a description past its limit.
  for (const id of ["", "a.b", "../x", "a/b", "x".repeat(65), "a b"]) {
    assertEquals(problemOf(() => tree.addTemplate(template(id, "X"))), "bad_id", id);
  }
  for (const fragment of ["", blob("a", "png"), blob("A", "json"), `../${blob("a", "json")}`]) {
    assertEquals(
      problemOf(() => tree.addTemplate(template("n", "X", { fragment }))),
      "bad_template",
    );
  }
  for (const preview of [blob("a", "json"), "x.png", `${blob("a", "png")}/..`]) {
    assertEquals(
      problemOf(() => tree.addTemplate(template("n", "X", { preview }))),
      "bad_template",
    );
  }
  for (const blocks of [0, -1, 1.5, Number.NaN, 1e7]) {
    assertEquals(problemOf(() => tree.addTemplate(template("n", "X", { blocks }))), "bad_template");
  }
  assertEquals(
    problemOf(() => tree.addTemplate(template("n", "X", { description: "x".repeat(501) }))),
    "bad_template",
  );
  assertEquals(problemOf(() => tree.renameTemplate("t", "")), "bad_name");
  assertEquals(problemOf(() => tree.renameTemplate("t", "Ok", " padded")), "bad_name");
  assertEquals(names(tree), ["Kept"]);
});

Deno.test("templates: hidden, look-alike-making and bidi-override names are refused", () => {
  const tree = new VaultTree();
  const hostile = [
    "",
    " Plan",
    "Plan ",
    "\u202ENalp",
    "Pl\u200Ban",
    "Plan\u0000",
    "Plan\n",
    "x".repeat(121),
    "\uD800",
  ];
  for (const name of hostile) {
    assertEquals(problemOf(() => tree.addTemplate(template("n", name))), "bad_name", name);
  }
  // A name in another script is shown as written: only hidden characters are refused.
  tree.addTemplate(template("cyr", "Іdeas"));
  tree.addTemplate(template("lat", "Ideas"));
  assertEquals(names(tree).length, 2);
});

Deno.test("templates: prototype words are ordinary names and ids", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of ids) tree.addTemplate(template(word, word));
    assertEquals(tree.templates().map((each) => each.id).sort(), [...ids].sort());
    tree.renameTemplate("__proto__", "Renamed");
    tree.removeTemplate("constructor");
    assertEquals(tree.templates().some((each) => each.name === "Renamed"), true);
    assertEquals(tree.templates().some((each) => each.id === "constructor"), false);
  });
});

Deno.test("templates: the 201st is refused", () => {
  const tree = new VaultTree();
  for (let index = 0; index < MAX_TEMPLATES; index++) {
    tree.addTemplate(template(`t${index}`, `Template ${index}`));
  }
  assertEquals(problemOf(() => tree.addTemplate(template("extra", "Extra"))), "too_many_templates");
  assertEquals(tree.templates().length, MAX_TEMPLATES);
});

Deno.test("templates: two devices adding at once both keep theirs, listed alike", () => {
  const first = new VaultTree();
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  const second = new VaultTree(document);
  first.addTemplate(template("one", "Board kit"));
  second.addTemplate(template("two", "Board kit"));
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.templates(), second.templates());
  assertEquals(first.templates().map((each) => each.id), ["one", "two"]);
  // A rename on one device and a removal on the other settle the same on both.
  first.renameTemplate("one", "Kit");
  second.removeTemplate("one");
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.templates(), second.templates());
});

Deno.test("templates: an entry that cannot be read is left out, a bad preview dropped", () => {
  const tree = new VaultTree();
  tree.addTemplate(template("ok", "Ok"));
  const root = loroOf(tree.document).getMap(TEMPLATES_ROOT);
  root.set("plain", { name: "Plain", description: "", blocks: 1, fragment: blob("a", "json") });
  const noFragment = root.setContainer("nofragment", new LoroMap());
  noFragment.set("name", "No fragment");
  noFragment.set("blocks", 1);
  const badPreview = root.setContainer("badpreview", new LoroMap());
  badPreview.set("name", "Bad preview");
  badPreview.set("blocks", 2);
  badPreview.set("fragment", blob("c", "json"));
  badPreview.set("preview", "../escape.png");
  const badName = root.setContainer("badname", new LoroMap());
  badName.set("name", "\u202Eevil");
  badName.set("blocks", 1);
  badName.set("fragment", blob("c", "json"));
  assertEquals(names(tree), ["Bad preview", "Ok"]);
  assertEquals(tree.templates()[0]?.preview, undefined);
  // One that cannot be read can still not be renamed or removed by its id.
  assertEquals(problemOf(() => tree.removeTemplate("plain")), "missing");
});

Deno.test("templates: a vault template never takes a built-in's id", () => {
  const tree = new VaultTree();
  for (const id of ["builtin-kanban", "builtin-mine", "builtin-"]) {
    assertEquals(problemOf(() => tree.addTemplate(template(id, "X"))), "bad_id", id);
  }
  assertEquals(tree.templates(), []);
});
