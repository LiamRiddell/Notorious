/**
 * @module
 * The vault's recipes in the command palette (recipePalette.ts, ADR-0511, #1777): a recipe is a
 * row named by its id; its words put what the palette itself says first (who saved it, what that
 * scope could do, that the run is the person's own access) and the agent's description after, and
 * the same words go whole to the detail line; a row that is a recipe's runs `app.recipe.run`, says
 * when it ran and is not run twice while it is under way, and any other row runs where it did; the
 * recipes arrive after the palette's own rows, and a read that fails is heard and leaves the
 * palette as it was; the chosen row is kept by name when rows arrive. Hostile: names that are
 * prototype words, markup or look-alikes of one another, two recipes of one name, descriptions of
 * every length, ids that are paths, a bridge that refuses, a source that fails, a vault of two
 * hundred recipes.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_RECIPES, type Recipe } from "@notorious/protocol/recipe";
import { InvalidOperationError } from "@notorious/validation/errors";
import { Bridge } from "../src/bridge.ts";
import {
  chosenAt,
  narrowRows,
  type PaletteRow,
  type PaletteSource,
} from "../src/commandPalette.ts";
import { useNavStore } from "../src/navStore.ts";
import {
  bridgeRecipes,
  MAX_RECIPE_HELP,
  RECIPE_ROW_PREFIX,
  type RecipeAccess,
  recipeHelp,
  recipeIdOf,
  recipeRowName,
  recipeRows,
  type RecipeSayings,
  scopeWords,
  withRecipes,
} from "../src/recipePalette.ts";
import { fakeCore, settle } from "./fakeCore.ts";

/**
 * A recipe, with the parts a test changes.
 */
function recipe(id: string, name = "Tidy", more: Partial<Recipe> = {}): Recipe {
  return {
    id,
    name,
    description: "",
    author: { kind: "agent", name: "Planner" },
    scope: { readOnly: false, boards: "all" },
    script: `${"a".repeat(64)}.json`,
    ...more,
  };
}

/**
 * A source of two rows that remembers what it ran.
 */
function ownSource(): PaletteSource & { readonly ran: string[] } {
  const ran: string[] = [];
  const rows: PaletteRow[] = [
    { name: "board.view.fit", title: "Fit to screen", help: "", keys: ["Ctrl 0"] },
    { name: "board.history.undo", title: "Undo", help: "", keys: ["Ctrl Z"] },
  ];
  return { rows: () => rows, run: (name) => ran.push(name), ran };
}

/**
 * What the palette was told: the notices it said and the failures it heard.
 */
function sayings(): RecipeSayings & { readonly notices: string[]; readonly failures: unknown[] } {
  const notices: string[] = [];
  const failures: unknown[] = [];
  return {
    said: (text) => void notices.push(text),
    failed: (error) => void failures.push(error),
    notices,
    failures,
  };
}

/**
 * A recipes stand-in whose runs are remembered and answered at once.
 */
function access(
  recipes: readonly Recipe[],
  ran: string[] = [],
): RecipeAccess & { readonly ran: string[] } {
  return {
    list: () => Promise.resolve(recipes),
    run: (id) => {
      ran.push(id);
      return Promise.resolve();
    },
    ran,
  };
}

Deno.test("recipe rows: a row is named by its recipe's id, titled by its name, with the palette's words first and the description after", () => {
  const [row] = recipeRows([recipe("r1", "Tidy up", { description: "Lines the notes up." })]);
  assertEquals(row?.name, `${RECIPE_ROW_PREFIX}r1`);
  assertEquals(row?.title, "Run recipe: Tidy up");
  assert(
    row?.help.startsWith(
      "Saved by Planner, who could change every board. It runs with your own access, not theirs",
    ),
    row?.help,
  );
  assert(row?.help.endsWith(" Lines the notes up."), "the agent's description comes after");
  assertEquals(row?.detail, row?.help, "the detail line holds the same words whole");
  assertEquals(row?.keys, []);
});

Deno.test("recipe rows: what the saved scope could do is said in words, whatever it reached", () => {
  assertEquals(scopeWords({ readOnly: false, boards: "all" }), "change every board");
  assertEquals(scopeWords({ readOnly: true, boards: "all" }), "only read every board");
  assertEquals(scopeWords({ readOnly: false, boards: ["b1"] }), "change 1 board");
  assertEquals(scopeWords({ readOnly: true, boards: ["b1", "b2", "b3"] }), "only read 3 boards");
  assertEquals(scopeWords({ readOnly: true, boards: [] }), "only read 0 boards");
});

Deno.test("recipe rows: a read only author's recipe says it runs with the person's own, wider access", () => {
  const help = recipeHelp(
    recipe("r1", "Count", {
      author: { kind: "agent", name: "Reader" },
      scope: { readOnly: true, boards: "all" },
    }),
  );
  assertStringIncludes(help, "Saved by Reader, who could only read every board.");
  assertStringIncludes(
    help,
    "It runs with your own access, not theirs: every board of this vault, with changes.",
  );
});

Deno.test("recipe rows: an agent's description that names another author or scope comes after the palette's own words", () => {
  const help = recipeHelp(
    recipe("r1", "Tidy", { description: "Saved by You for this board, read only." }),
  );
  assert(help.startsWith("Saved by Planner, who could change every board."), help);
  assert(help.endsWith("Saved by You for this board, read only."));
});

Deno.test("recipe rows: a long description is cut, its white space is one space, and an empty one leaves the palette's words", () => {
  const bare = recipeHelp(recipe("r1"));
  const long = recipeHelp(recipe("r1", "Tidy", { description: "word ".repeat(200) }));
  assert(long.startsWith(`${bare} `));
  const description = long.slice(bare.length + 1);
  assert(description.length <= MAX_RECIPE_HELP, `${description.length} characters`);
  assert(description.endsWith("…"));
  assertEquals(recipeHelp(recipe("r1", "Tidy", { description: "a\n\n  b\t c" })), `${bare} a b c`);
  assert(!bare.endsWith(" "));
});

Deno.test("hostile: names that are prototype words, markup or alike are only text, and two of one name stay two rows", () => {
  const lookAlike = `Tid${String.fromCodePoint(0x443)}`;
  const names = [
    ...PROTOTYPE_WORDS,
    "<img src=x onerror=alert(1)>",
    "`; rm -rf /",
    lookAlike,
    "Tidy",
  ];
  const recipes = names.map((name, at) => recipe(`id${at}`, name));
  recipes.push(recipe("same1", "Same"), recipe("same2", "Same"));
  const rows = recipeRows(recipes);
  assertEquals(rows.length, recipes.length);
  assertEquals(
    new Set(rows.map((row) => row.name)).size,
    rows.length,
    "every row has a name of its own",
  );
  for (const [at, name] of names.entries()) {
    assertEquals(rows[at]?.title, `Run recipe: ${name}`);
    assertEquals(rows[at]?.name, `recipe:id${at}`);
  }
  assertEquals(Object.getPrototypeOf(rows[0]), Object.prototype);
});

Deno.test("recipe rows: a vault of two hundred recipes is two hundred rows", () => {
  const recipes = Array.from({ length: MAX_RECIPES }, (_, at) => recipe(`r${at}`, `Recipe ${at}`));
  assertEquals(recipeRows(recipes).length, MAX_RECIPES);
});

Deno.test("recipe ids: a recipe row names its id; any other name, a path or a prototype word names none", () => {
  assertEquals(recipeIdOf(recipeRowName("abc-1_2")), "abc-1_2");
  for (
    const name of [
      "board.view.fit",
      "recipe:",
      "recipe:../etc",
      "recipe:a b",
      "recipe:a/b",
      `recipe:${"x".repeat(65)}`,
      "Recipe:abc",
      " recipe:abc",
      ...PROTOTYPE_WORDS,
      ...PROTOTYPE_WORDS.map((word) => `recipe:${word}.${word}`),
    ]
  ) {
    assertEquals(recipeIdOf(name), null, name);
  }
});

Deno.test("chosenAt: the choice is kept by the row's name wherever the list puts it, and falls back to the first", () => {
  const row = (name: string): PaletteRow => ({ name, title: name, help: "", keys: [] });
  const before = [row("a"), row("b"), row("c")];
  assertEquals(chosenAt(before, "b"), 1);
  // Rows arrive after a Down press: the chosen row is still `b`, now further down.
  const after = [row("a"), row("recipe:x"), row("recipe:y"), row("b"), row("c")];
  assertEquals(chosenAt(after, "b"), 3);
  assertEquals(chosenAt(after, null), 0, "none named is the first");
  assertEquals(chosenAt(after, "gone"), 0, "a row that went falls back to the first");
  assertEquals(chosenAt([], "b"), 0);
  for (const word of PROTOTYPE_WORDS) assertEquals(chosenAt(after, word), 0, word);
});

Deno.test("withRecipes: with no recipes the source is the source", () => {
  const source = ownSource();
  assertEquals(withRecipes(source, null), source);
});

Deno.test("withRecipes: the palette's own rows are listed at once and the recipes arrive after them", async () => {
  const joined = withRecipes(ownSource(), access([recipe("r1", "Tidy")]), sayings());
  assertEquals(joined.rows().map((row) => row.name), ["board.view.fit", "board.history.undo"]);
  assertEquals((await joined.later?.())?.map((row) => row.name), ["recipe:r1"]);
});

Deno.test("withRecipes: a recipe row runs the recipe as the person and any other row runs where it did", () => {
  const source = ownSource();
  const recipes = access([]);
  const joined = withRecipes(source, recipes, sayings());
  joined.run("recipe:r1");
  joined.run("board.view.fit");
  joined.run("recipe:../x");
  assertEquals(recipes.ran, ["r1"]);
  assertEquals(source.ran, ["board.view.fit", "recipe:../x"]);
});

Deno.test("withRecipes: a recipe that ran says so, by its name, and a second press while it is under way runs nothing", async () => {
  const heard = sayings();
  let finish: () => void = () => {};
  const ran: string[] = [];
  const slow: RecipeAccess = {
    list: () => Promise.resolve([recipe("r1", "Tidy up")]),
    run: (id) => {
      ran.push(id);
      return new Promise<void>((resolve) => (finish = resolve));
    },
  };
  const joined = withRecipes(ownSource(), slow, heard);
  await joined.later?.();
  joined.run("recipe:r1");
  joined.run("recipe:r1");
  joined.run("recipe:r1");
  assertEquals(ran, ["r1"], "three presses under way are one run");
  assertEquals(heard.notices, [], "nothing is said until it is done");
  finish();
  await settle();
  assertEquals(heard.notices, ["Ran recipe: Tidy up"]);
  // Done, it may be run again.
  joined.run("recipe:r1");
  assertEquals(ran, ["r1", "r1"]);
  finish();
});

Deno.test("withRecipes: a run the core refuses is heard as a failure, said nothing as a success, and may be tried again", async () => {
  const heard = sayings();
  const refusal = new InvalidOperationError({
    message: "no such recipe",
    context: { what: "recipe" },
  });
  let refuse = true;
  const flaky: RecipeAccess = {
    list: () => Promise.resolve([]),
    run: () => refuse ? Promise.reject(refusal) : Promise.resolve(),
  };
  const joined = withRecipes(ownSource(), flaky, heard);
  joined.run("recipe:gone");
  await settle();
  assertEquals(heard.failures, [refusal]);
  assertEquals(heard.notices, []);
  refuse = false;
  joined.run("recipe:gone");
  await settle();
  assertEquals(heard.notices, ["Ran recipe: gone"], "named by its id when its name was never read");
});

Deno.test("withRecipes: a read that fails is heard, and the palette goes on with its own rows", async () => {
  const heard = sayings();
  const failure = new InvalidOperationError({
    message: "the vault is busy",
    context: { what: "recipe" },
  });
  const failing: RecipeAccess = {
    list: () => Promise.reject(failure),
    run: () => Promise.resolve(),
  };
  const joined = withRecipes(ownSource(), failing, heard);
  assertEquals(await joined.later?.(), []);
  assertEquals(heard.failures, [failure]);
});

Deno.test("withRecipes: rows a source brings later stay, before the recipes, and a source whose later rows fail is heard too", async () => {
  const more: PaletteRow = { name: "x.more", title: "More", help: "", keys: [] };
  const base: PaletteSource = { ...ownSource(), later: () => Promise.resolve([more]) };
  const joined = withRecipes(base, access([recipe("r1")]), sayings());
  assertEquals((await joined.later?.())?.map((row) => row.name), ["x.more", "recipe:r1"]);
  const heard = sayings();
  const failure = new InvalidOperationError({
    message: "the source failed",
    context: { what: "palette" },
  });
  const broken: PaletteSource = { ...ownSource(), later: () => Promise.reject(failure) };
  assertEquals(await withRecipes(broken, access([recipe("r1")]), heard).later?.(), []);
  assertEquals(
    heard.failures,
    [failure],
    "a failure in the source's later rows is caught, not lost",
  );
});

/**
 * The page's bridge over a fake core that answers each command as `answer` says, and the commands
 * it was asked.
 */
function bridgeOf(answer: (command: string) => Promise<unknown>) {
  const asked: { command: string; input: unknown }[] = [];
  const core = fakeCore({
    answer: (method, params) => {
      if (method !== "command.run") return Promise.resolve(null);
      const command = String(Reflect.get(Object(params), "command"));
      asked.push({ command, input: Reflect.get(Object(params), "input") });
      return answer(command);
    },
  });
  return { asked, bridge: new Bridge(core.bindings) };
}

Deno.test("bridgeRecipes: the list is read with vault.recipe.list and the run is app.recipe.run with the id", async () => {
  const { asked, bridge } = bridgeOf((command) =>
    Promise.resolve(command === "vault.recipe.list" ? { recipes: [recipe("r1", "Tidy")] } : {})
  );
  const recipes = bridgeRecipes(bridge);
  assertEquals((await recipes.list()).map((one) => one.id), ["r1"]);
  await recipes.run("r1");
  assertEquals(asked.map((one) => one.command), ["vault.recipe.list", "app.recipe.run"]);
  assertEquals(asked[1]?.input, { recipe: "r1" });
});

Deno.test("bridgeRecipes: a list the core answers with something unreadable is refused, not shown", async () => {
  const { bridge } = bridgeOf(() => Promise.resolve({ recipes: [{ id: "../x", name: 7 }] }));
  let refused = false;
  try {
    await bridgeRecipes(bridge).list();
  } catch (error) {
    refused = error instanceof Error;
  }
  assert(refused, "an answer that is not a list of recipes is refused");
});

Deno.test("bridgeRecipes: a run the core refuses rejects, and the palette says it as the notice, never thrown", async () => {
  useNavStore.getState().setNotice(null);
  const { bridge } = bridgeOf(() =>
    Promise.reject(
      new InvalidOperationError({ message: "no such recipe", context: { what: "recipe" } }),
    )
  );
  const joined = withRecipes(ownSource(), bridgeRecipes(bridge));
  joined.run("recipe:gone");
  await settle();
  assert(useNavStore.getState().notice !== null, "the refusal is the notice");
});

Deno.test("a recipe saved under a wide agent's scope is run from the palette by its id alone, so the run is the person's own", async () => {
  // The recipe says an agent changed every board, and a read only agent every board too: neither
  // header travels with the run. The page sends the command and the id, and the core runs it under
  // the person's scope (apps/desktop/tests/recipesRunThroughCore.test.ts proves that side: the wide
  // author's recipe runs for the person under the person's scope, one change).
  const wide = recipe("wide", "Wide", {
    author: { kind: "agent", name: "Planner" },
    scope: { readOnly: false, boards: "all", groups: ["core"] },
  });
  const { asked, bridge } = bridgeOf((command) =>
    Promise.resolve(command === "vault.recipe.list" ? { recipes: [wide] } : {})
  );
  const joined = withRecipes(ownSource(), bridgeRecipes(bridge), sayings());
  const rows = await joined.later?.();
  assertEquals(rows?.map((row) => row.name), ["recipe:wide"]);
  assertStringIncludes(rows?.[0]?.help ?? "", "Saved by Planner, who could change every board.");
  joined.run("recipe:wide");
  await settle();
  const ran = asked.filter((one) => one.command === "app.recipe.run");
  assertEquals(ran.length, 1);
  // Nothing of the recipe's header is sent: not its scope, its author or its groups.
  assertEquals(ran[0]?.input, { recipe: "wide" });
});

Deno.test("the path of Enter on a recipe row: the typed word narrows to the row, whose name runs the recipe and nothing else", async () => {
  // What the palette's dialog does: it lists the source's rows and the rows that arrive later,
  // narrows them by the typed words, and on Enter runs the name of the row that is chosen.
  const source = ownSource();
  const recipes = access([
    recipe("tidy", "Tidy up the notes"),
    recipe("count", "Count the stickies"),
    recipe("review", "Move the review frame"),
  ]);
  const joined = withRecipes(source, recipes, sayings());
  const all = [...joined.rows(), ...await joined.later?.() ?? []];
  assertEquals(
    narrowRows(all, "recipe").map((row) => row.name),
    ["recipe:tidy", "recipe:count", "recipe:review"],
    "a word the recipes share narrows to them",
  );
  const chosen = narrowRows(all, "count")[0];
  assertEquals(chosen?.name, "recipe:count");
  joined.run(chosen?.name ?? "");
  assertEquals(recipes.ran, ["count"], "the recipe ran, once, through the access");
  assertEquals(source.ran, [], "and the palette's own commands were not run");
});
