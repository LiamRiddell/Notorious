/**
 * @module
 * The vault's recipes in its tree (ADR-0511, #1777): added, edited as a new pointer, renamed and
 * removed; the 201st refused; two devices saving at once both kept and listed alike, two edits at
 * once settling on one pointer; names shown as written; hostile ids, names, blobs and headers
 * refused; prototype words as ordinary ids; a header edited by hand that claims more than the
 * schema allows left out and never rewritten; and a vault with none reading as none, byte for byte.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { LoroMap } from "loro-crdt";
import { MAX_RECIPE_SCOPE_BOARDS, MAX_RECIPES, type Recipe } from "@notorious/protocol/recipe";
import {
  CrdtDocument,
  readRecipes,
  RECIPES_ROOT,
  REMOVED_RECIPES_ROOT,
  TreeError,
  VaultTree,
} from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A script blob name made from one hex digit.
 */
function blob(digit: string): string {
  return `${digit.repeat(64)}.json`;
}

/**
 * A recipe to add, with `changes` over a plain one named `name`.
 */
function recipe(id: string, name: string, changes: Partial<Recipe> = {}): Recipe {
  return {
    id,
    name,
    description: "",
    author: { kind: "agent", name: "Planner" },
    scope: { readOnly: false, boards: "all" },
    script: blob("a"),
    ...changes,
  };
}

/**
 * The problem a tree edit was refused with.
 */
function problemOf(edit: () => void): string {
  return assertThrows(edit, TreeError).problem;
}

/**
 * The names of a tree's recipes, in order.
 */
function names(tree: VaultTree): string[] {
  return tree.recipes().map((each) => each.name);
}

Deno.test("recipes: a vault with none reads as none, and reading makes no change", () => {
  const tree = new VaultTree();
  assertEquals(tree.recipes(), []);
  assertEquals(readRecipes(null), []);
  assertEquals(Object.hasOwn(loroOf(tree.document).getShallowValue(), RECIPES_ROOT), false);
});

Deno.test("recipes: added, listed by name, renamed, described again and removed", () => {
  const tree = new VaultTree();
  tree.addRecipe(recipe("w", "Weekly tidy", { description: "Grids the stickies" }));
  tree.addRecipe(recipe("b", "brainstorm"));
  tree.addRecipe(recipe("a", "Brainstorm"));
  // By name, whatever its case, then by id, so every replica lists them alike.
  assertEquals(names(tree), ["Brainstorm", "brainstorm", "Weekly tidy"]);
  assertEquals(
    tree.recipes()[2],
    recipe("w", "Weekly tidy", { description: "Grids the stickies" }),
  );
  tree.renameRecipe("w", "Week");
  assertEquals(tree.recipes().find((each) => each.id === "w")?.description, "Grids the stickies");
  tree.renameRecipe("w", "Week", "Seven days");
  assertEquals(tree.recipes().find((each) => each.id === "w")?.description, "Seven days");
  tree.removeRecipe("b");
  assertEquals(names(tree), ["Brainstorm", "Week"]);
});

Deno.test("recipes: an edit points the entry at a new blob with its header, and nothing else moves", () => {
  const tree = new VaultTree();
  tree.addRecipe(recipe("r", "Tidy", { description: "Keeps this" }));
  tree.updateRecipe("r", {
    script: blob("b"),
    author: { kind: "person", name: "Sam" },
    scope: { readOnly: true, boards: ["board-1"], groups: ["core"] },
  });
  assertEquals(tree.recipes(), [
    recipe("r", "Tidy", {
      description: "Keeps this",
      script: blob("b"),
      author: { kind: "person", name: "Sam" },
      scope: { readOnly: true, boards: ["board-1"], groups: ["core"] },
    }),
  ]);
  assertEquals(problemOf(() => tree.updateRecipe("gone", { ...recipe("x", "X") })), "missing");
  assertEquals(
    problemOf(() => tree.updateRecipe("r", { ...recipe("x", "X"), script: "../x.json" })),
    "bad_recipe",
  );
  assertEquals(tree.recipes()[0]?.script, blob("b"));
});

Deno.test("recipes: refusals name the problem and change nothing", () => {
  const tree = new VaultTree();
  tree.addRecipe(recipe("t", "Kept"));
  assertEquals(problemOf(() => tree.addRecipe(recipe("t", "Again"))), "duplicate");
  assertEquals(problemOf(() => tree.renameRecipe("gone", "X")), "missing");
  assertEquals(problemOf(() => tree.removeRecipe("gone")), "missing");
  for (const id of ["", "a.b", "../x", "a/b", "x".repeat(65), "a b"]) {
    assertEquals(problemOf(() => tree.addRecipe(recipe(id, "X"))), "bad_recipe", id);
  }
  // A script blob of the wrong kind, out of its folder or of no hash.
  for (const script of ["", `${"a".repeat(64)}.png`, blob("A"), `../${blob("a")}`, "x.json"]) {
    assertEquals(problemOf(() => tree.addRecipe(recipe("n", "X", { script }))), "bad_recipe");
  }
  assertEquals(
    problemOf(() => tree.addRecipe(recipe("n", "X", { description: "x".repeat(501) }))),
    "bad_recipe",
  );
  assertEquals(problemOf(() => tree.renameRecipe("t", "")), "bad_name");
  assertEquals(problemOf(() => tree.renameRecipe("t", "Ok", " padded")), "bad_name");
  assertEquals(names(tree), ["Kept"]);
});

Deno.test("recipes: hidden, bidi-override and oversized names and authors are refused, scripts are not names", () => {
  const tree = new VaultTree();
  const hostile = [
    "",
    " Plan",
    "Plan ",
    "‮Nalp",
    "Pl​an",
    "Plan\u0000",
    "Plan\n",
    "x".repeat(121),
    "\uD800",
  ];
  for (const name of hostile) {
    assertEquals(problemOf(() => tree.addRecipe(recipe("n", name))), "bad_recipe", name);
    assertEquals(
      problemOf(() => tree.addRecipe(recipe("n", "Ok", { author: { kind: "agent", name } }))),
      "bad_recipe",
      name,
    );
  }
  // A name in another script is shown as written: only hidden characters are refused.
  tree.addRecipe(recipe("cyr", "Іdeas"));
  tree.addRecipe(recipe("lat", "Ideas"));
  assertEquals(names(tree).length, 2);
});

Deno.test("recipes: a scope that names too many boards or groups, or the wrong things, is refused", () => {
  const tree = new VaultTree();
  const boards = Array.from({ length: MAX_RECIPE_SCOPE_BOARDS + 1 }, (_, index) => `b${index}`);
  const scopes: unknown[] = [
    { readOnly: false, boards },
    { readOnly: "no", boards: "all" },
    { readOnly: false, boards: "some" },
    { readOnly: false, boards: ["../x"] },
    { readOnly: false, boards: "all", groups: Array.from({ length: 41 }, () => "core") },
    { readOnly: false, boards: "all", extra: true },
    {},
    null,
  ];
  for (const scope of scopes) {
    assertEquals(
      problemOf(() => tree.addRecipe(Object.assign(recipe("n", "X"), { scope }))),
      "bad_recipe",
      JSON.stringify(scope)?.slice(0, 40),
    );
  }
  assertEquals(tree.recipes(), []);
});

Deno.test("recipes: prototype words are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    const tree = new VaultTree();
    const ids = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of ids) tree.addRecipe(recipe(word, word));
    assertEquals(tree.recipes().map((each) => each.id).sort(), [...ids].sort());
    tree.renameRecipe("__proto__", "Renamed");
    tree.removeRecipe("constructor");
    assertEquals(tree.recipes().some((each) => each.name === "Renamed"), true);
    assertEquals(tree.recipes().some((each) => each.id === "constructor"), false);
  });
});

Deno.test("recipes: the 201st is refused", () => {
  const tree = new VaultTree();
  for (let index = 0; index < MAX_RECIPES; index++) {
    tree.addRecipe(recipe(`r${index}`, `Recipe ${index}`));
  }
  assertEquals(problemOf(() => tree.addRecipe(recipe("extra", "Extra"))), "too_many_recipes");
  assertEquals(tree.recipes().length, MAX_RECIPES);
});

/**
 * Two trees that have exchanged everything, as two devices of one vault.
 */
function twoDevices(): { readonly first: VaultTree; readonly second: VaultTree } {
  const first = new VaultTree();
  first.commit();
  const document = CrdtDocument.create();
  document.import(first.document.exportSince(null));
  return { first, second: new VaultTree(document) };
}

/**
 * Brings two trees to the same state by each importing the other's changes.
 */
function exchange(first: VaultTree, second: VaultTree): void {
  first.commit();
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
}

Deno.test("recipes: two devices saving at once both keep theirs, listed alike", () => {
  const { first, second } = twoDevices();
  first.addRecipe(recipe("one", "Tidy"));
  second.addRecipe(recipe("two", "Tidy"));
  exchange(first, second);
  assertEquals(first.recipes(), second.recipes());
  assertEquals(first.recipes().map((each) => each.id), ["one", "two"]);
  first.renameRecipe("one", "Kit");
  second.removeRecipe("one");
  exchange(first, second);
  assertEquals(first.recipes(), second.recipes());
});

Deno.test("recipes: two edits at once settle on one pointer on both devices, and both blobs are still named by someone", () => {
  const { first, second } = twoDevices();
  first.addRecipe(recipe("r", "Tidy"));
  exchange(first, second);
  first.updateRecipe("r", { ...recipe("r", "Tidy"), script: blob("b") });
  second.updateRecipe("r", { ...recipe("r", "Tidy"), script: blob("c") });
  exchange(first, second);
  assertEquals(first.recipes(), second.recipes());
  const pointer = first.recipes()[0]?.script;
  assertEquals([blob("b"), blob("c")].includes(pointer ?? ""), true);
});

Deno.test("recipes: an entry that cannot be read, or whose header was edited by hand past the schema, is left out and not rewritten", () => {
  const tree = new VaultTree();
  tree.addRecipe(recipe("ok", "Ok"));
  const root = loroOf(tree.document).getMap(RECIPES_ROOT);
  root.set("plain", { name: "Plain", author: {}, scope: {}, script: blob("a") });
  const noScript = root.setContainer("noscript", new LoroMap());
  noScript.set("name", "No script");
  noScript.set("author", { kind: "agent", name: "A" });
  noScript.set("scope", { readOnly: false, boards: "all" });
  const wide = root.setContainer("wide", new LoroMap());
  wide.set("name", "Claims too much");
  wide.set("author", { kind: "agent", name: "A" });
  wide.set("scope", { readOnly: false, boards: ["x"], everything: true });
  wide.set("script", blob("c"));
  const evil = root.setContainer("evil", new LoroMap());
  evil.set("name", "‮evil");
  evil.set("author", { kind: "agent", name: "A" });
  evil.set("scope", { readOnly: false, boards: "all" });
  evil.set("script", blob("c"));
  const forged = root.setContainer("forged", new LoroMap());
  forged.set("name", "Forged author");
  forged.set("author", { kind: "owner", name: "Root" });
  forged.set("scope", { readOnly: false, boards: "all" });
  forged.set("script", blob("c"));
  const before = JSON.stringify(root.toJSON());
  assertEquals(names(tree), ["Ok"]);
  // Reading changed nothing, and one that cannot be read cannot be renamed or removed by its id.
  assertEquals(JSON.stringify(root.toJSON()), before);
  assertEquals(problemOf(() => tree.removeRecipe("wide")), "missing");
  assertEquals(problemOf(() => tree.renameRecipe("forged", "Fine")), "missing");
});

Deno.test("removed recipes: a removal is kept with the recipe's fields and put back as the same recipe (ADR-0604)", () => {
  const tree = new VaultTree();
  assertEquals(tree.removedRecipes(), []);
  assertEquals(Object.hasOwn(loroOf(tree.document).getShallowValue(), REMOVED_RECIPES_ROOT), false);
  const first = recipe("a", "Alpha", { description: "Grids", script: blob("c") });
  tree.addRecipe(first);
  tree.addRecipe(recipe("b", "Beta"));
  tree.removeRecipe("a", 1_000);
  tree.removeRecipe("b", 2_000);
  assertEquals(names(tree), []);
  // The latest removal first, each with every field and when it was removed.
  assertEquals(tree.removedRecipes().map((each) => [each.id, each.removedAt]), [["b", 2_000], [
    "a",
    1_000,
  ]]);
  assertEquals(tree.removedRecipes()[1], { ...first, removedAt: 1_000 });
  tree.restoreRecipe("a");
  assertEquals(tree.recipes(), [first]);
  assertEquals(tree.removedRecipes().map((each) => each.id), ["b"]);
  // A removal whose time is not known reads as 0, and a time that is no whole number is not kept.
  tree.removeRecipe("a", Number.NaN);
  assertEquals(tree.removedRecipes().find((each) => each.id === "a")?.removedAt, 0);
});

Deno.test("removed recipes: a restore refused says why and changes nothing", () => {
  const tree = new VaultTree();
  tree.addRecipe(recipe("a", "Alpha"));
  tree.removeRecipe("a", 5);
  assertEquals(problemOf(() => tree.restoreRecipe("gone")), "missing");
  // Another recipe was renamed to its name since: refused, not renamed behind the person's back.
  tree.addRecipe(recipe("b", "Beta"));
  tree.renameRecipe("b", "alpha");
  assertEquals(problemOf(() => tree.restoreRecipe("a")), "duplicate");
  assertEquals(names(tree), ["alpha"]);
  assertEquals(tree.removedRecipes().map((each) => each.id), ["a"]);
  // Renamed away, the restore works; a recipe with the removed one's id is refused too.
  tree.renameRecipe("b", "Beta");
  tree.addRecipe(recipe("c", "Gamma"));
  tree.restoreRecipe("a");
  assertEquals(names(tree), ["Alpha", "Beta", "Gamma"]);
  assertEquals(problemOf(() => tree.restoreRecipe("a")), "missing");
});

Deno.test("removed recipes: a full vault refuses the restore, the oldest of 200 removals is forgotten, prototype words are ids", () => {
  const tree = new VaultTree();
  for (let index = 0; index < MAX_RECIPES; index++) {
    tree.addRecipe(recipe(`r${index}`, `Recipe ${index}`));
    tree.removeRecipe(`r${index}`, index + 1);
  }
  assertEquals(tree.removedRecipes().length, MAX_RECIPES);
  tree.addRecipe(recipe("extra", "Extra"));
  tree.removeRecipe("extra", 10_000);
  // The oldest removal went; the newest is first.
  assertEquals(tree.removedRecipes().length, MAX_RECIPES);
  assertEquals(tree.removedRecipes()[0]?.id, "extra");
  assertEquals(tree.removedRecipes().some((each) => each.id === "r0"), false);
  for (let index = 1; index <= MAX_RECIPES; index++) {
    tree.addRecipe(recipe(`n${index}`, `N ${index}`));
  }
  assertEquals(problemOf(() => tree.restoreRecipe("extra")), "too_many_recipes");
  assertEquals(tree.recipes().length, MAX_RECIPES);
  const words = new VaultTree();
  for (const word of PROTOTYPE_WORDS) {
    words.addRecipe(recipe(word, `Name ${word}`));
    words.removeRecipe(word, 1);
    words.restoreRecipe(word);
  }
  assertEquals(words.recipes().length, PROTOTYPE_WORDS.length);
});

Deno.test("removed recipes: two devices removing and restoring at once agree, and an unreadable record is left out", () => {
  const { first, second } = twoDevices();
  first.addRecipe(recipe("a", "Alpha"));
  first.addRecipe(recipe("b", "Beta"));
  exchange(first, second);
  first.removeRecipe("a", 1);
  second.removeRecipe("b", 2);
  exchange(first, second);
  assertEquals(first.removedRecipes(), second.removedRecipes());
  assertEquals(first.removedRecipes().map((each) => each.id), ["b", "a"]);
  // A record edited by hand past the schema reads as none, and a read does not rewrite it.
  const root = loroOf(first.document).getMap(REMOVED_RECIPES_ROOT);
  const odd = root.setContainer("odd", new LoroMap());
  odd.set("name", "Odd");
  assertEquals(first.removedRecipes().map((each) => each.id), ["b", "a"]);
  assertEquals(root.get("odd") instanceof LoroMap, true);
});
