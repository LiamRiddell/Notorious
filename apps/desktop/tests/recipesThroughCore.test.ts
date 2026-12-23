/**
 * @module
 * The vault's recipes through the core (ADR-0511, #1777): the person and an agent save, list, read,
 * edit, rename and remove them with the `vault.recipe.*` commands; the author and the scope they
 * were saved under are written from who called, never from the input, and shown without being
 * applied; another device opening the vault reads the same recipes; hostile input is refused and
 * changes nothing; a vault moved while open refuses the change by name; and a vault's export writes
 * each recipe as TypeScript text under a JSON header in a `Recipes` folder, a project's does not.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { check } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "@notorious/core";
import type { RunnerScope } from "@notorious/mcp-gateway";
import {
  MAX_RECIPE_SCRIPT,
  type Recipe,
  RECIPE_LIST_ANSWER,
  REMOVED_RECIPE_LIST_ANSWER,
} from "@notorious/protocol/recipe";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { renameWhenFree } from "./movedVault.ts";

const SCRIPT = 'const board = notorious.board("b1");\nawait board.block.add({ block: {} });';

/**
 * A core with one vault open, in a temporary folder removed after `run`.
 */
async function withVault(
  run: (core: AppCore, path: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recipes-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      pluginCommands: CORE_PLUGIN_PACKAGES,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Recipes", location: root });
    await run(core, (await core.snapshot()).vault?.path ?? "", root);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * A field of an answer of unknown shape.
 */
function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

/**
 * The recipes an answer holds, read through their schema.
 */
function recipesOf(answer: unknown): readonly Recipe[] {
  const read = check(RECIPE_LIST_ANSWER, { recipes: fieldOf(answer, "recipes") });
  assert(read.ok, JSON.stringify(answer));
  return read.value.recipes;
}

/**
 * The vault's recipes by name, as `vault.recipe.list` answers them.
 */
async function listed(core: AppCore): Promise<readonly Recipe[]> {
  return recipesOf(await core.runCommand("vault.recipe.list", {}));
}

/**
 * The scope an agent's call carries: the boards and groups its key names and its name.
 */
function agentScope(boards: RunnerScope["boards"], groups: readonly string[] | null): RunnerScope {
  const ticket = { check: () => null, landed: () => {}, holder: () => Promise.resolve(null) };
  return { groups, boards, name: "Planner", thread: "t-plan-1", ticket };
}

Deno.test("recipes: the person saves, lists, reads, edits, renames and removes, the header written from the person", async () => {
  await withVault(async (core) => {
    // A save answers the new id, and the list shows the header the core wrote from the person.
    const saved = await core.runCommand("vault.recipe.save", {
      name: "Tidy",
      description: "Grids the stickies",
      script: SCRIPT,
    });
    const id = fieldOf(saved, "saved");
    assert(typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id), String(id));
    const [recipe, ...others] = await listed(core);
    assertEquals(others, []);
    assertEquals([recipe?.id, recipe?.name, recipe?.description], [
      id,
      "Tidy",
      "Grids the stickies",
    ]);
    assertEquals(recipe?.author, { kind: "person", name: "Sam" });
    assertEquals(recipe?.scope, { readOnly: false, boards: "all" });
    const read = await core.runCommand("vault.recipe.read", { recipe: id });
    assertEquals(fieldOf(read, "script"), SCRIPT);
    assertEquals(fieldOf(fieldOf(read, "recipe"), "name"), "Tidy");
    await core.runCommand("vault.recipe.update", { recipe: id, script: `${SCRIPT}\n// v2` });
    const again = await core.runCommand("vault.recipe.read", { recipe: id });
    assertEquals(fieldOf(again, "script"), `${SCRIPT}\n// v2`);
    await core.runCommand("vault.recipe.rename", { recipe: id, name: "Tidy up" });
    assertEquals((await listed(core)).map((each) => each.name), ["Tidy up"]);
    assertEquals(recipesOf(await core.runCommand("vault.recipe.remove", { recipe: id })), []);
  });
});

Deno.test("recipes: an agent's recipe carries the agent and its scope, written from the call and not the input", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    const scope = agentScope(["board-a", "board-b"], ["core", "tables"]);
    const answer = await core.runAgentCommand(
      "vault.recipe.save",
      { name: "Agent's", script: SCRIPT },
      vault,
      scope,
      "key-1",
    );
    // The header is the call's: the agent's name and the boards and groups of its scope.
    const [recipe] = recipesOf(answer);
    assertEquals(recipe?.author, { kind: "agent", name: "Planner" });
    assertEquals(recipe?.scope, {
      readOnly: false,
      boards: ["board-a", "board-b"],
      groups: ["core", "tables"],
    });
    // A header in the input is no input: the schema refuses a field it does not name.
    await assertRejects(() =>
      core.runAgentCommand(
        "vault.recipe.save",
        { name: "Forged", script: SCRIPT, author: { kind: "person", name: "Sam" }, scope: {} },
        vault,
        scope,
      )
    );
    // The person updating it now holds the header, which says so.
    const id = present(recipe, "the saved recipe").id;
    await core.runCommand("vault.recipe.update", { recipe: id, script: `${SCRIPT}\n// edited` });
    assertEquals((await listed(core))[0]?.author, { kind: "person", name: "Sam" });
  });
});

Deno.test("recipes: an agent whose scope is too wide to write down in a header is refused, and nothing is saved", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    const boards = Array.from({ length: 201 }, (_, index) => `board-${index}`);
    await assertRejects(() =>
      core.runAgentCommand(
        "vault.recipe.save",
        { name: "Wide", script: SCRIPT },
        vault,
        agentScope(boards, null),
      )
    );
    assertEquals(await listed(core), []);
  });
});

Deno.test("recipes: another device opening the vault reads the same recipes", async () => {
  await withVault(async (core, path, root) => {
    await core.runCommand("vault.recipe.save", { name: "Shared", script: SCRIPT });
    await core.close();
    const reader = await AppCore.start(
      {
        appState: new MemoryAppState(),
        person: "Reader",
        defaultLocation: root,
        pluginCommands: CORE_PLUGIN_PACKAGES,
      },
      () => newId(),
    );
    try {
      await reader.runCommand("app.vault.open", { path });
      const [recipe] = await listed(reader);
      assertEquals(recipe?.name, "Shared");
      const read = await reader.runCommand("vault.recipe.read", { recipe: recipe?.id });
      assertEquals(fieldOf(read, "script"), SCRIPT);
    } finally {
      await reader.close();
    }
  });
});

Deno.test("recipes: hostile input is refused and changes nothing", async () => {
  await withVault(async (core) => {
    const refused = (name: string, input: Record<string, unknown>) =>
      assertRejects(() => core.runCommand(name, input));
    await refused("vault.recipe.save", { name: "", script: SCRIPT });
    await refused("vault.recipe.save", { name: " padded", script: SCRIPT });
    await refused("vault.recipe.save", { name: "Zero​width", script: SCRIPT });
    await refused("vault.recipe.save", { name: "Flipped ‮txet", script: SCRIPT });
    await refused("vault.recipe.save", { name: "x".repeat(121), script: SCRIPT });
    await refused("vault.recipe.save", { name: "Empty", script: "" });
    await refused("vault.recipe.save", { name: "Huge", script: "x".repeat(MAX_RECIPE_SCRIPT + 1) });
    await refused("vault.recipe.save", { name: "Nul", script: "a\u0000b" });
    await refused("vault.recipe.save", { name: "Extra", script: SCRIPT, hidden: true });
    await refused("vault.recipe.read", { recipe: "../etc" });
    await refused("vault.recipe.read", { recipe: "nobody" });
    await refused("vault.recipe.remove", { recipe: "nobody" });
    await refused("vault.recipe.update", { recipe: "nobody", script: SCRIPT });
    await refused("vault.recipe.rename", { recipe: "nobody", name: "X" });
    assertEquals(await listed(core), []);
    // Script-shaped text in a name or a script is only text.
    await core.runCommand("vault.recipe.save", {
      name: "<script>alert(1)</script>",
      script: "</script>",
    });
    assertEquals((await listed(core)).map((each) => each.name), ["<script>alert(1)</script>"]);
  });
});

Deno.test("recipes: prototype words are ordinary names", async () => {
  await withVault(async (core) => {
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS.filter((each) => each.trim() === each && each !== "")) {
        await core.runCommand("vault.recipe.save", {
          name: word.slice(0, 120),
          script: `${SCRIPT}\n// ${word}`,
        });
      }
      assert((await listed(core)).length > 0);
    });
  });
});

Deno.test("recipes: a vault moved while open refuses the change by name and keeps what it had", async () => {
  await withVault(async (core, path, root) => {
    await core.runCommand("vault.recipe.save", { name: "Kept", script: SCRIPT });
    const away = join(root, "Away");
    await renameWhenFree(path, away);
    try {
      await assertRejects(
        () => core.runCommand("vault.recipe.save", { name: "Lost", script: `${SCRIPT}\n// lost` }),
        Error,
        "moved",
      );
    } finally {
      await renameWhenFree(away, path);
    }
    assertEquals((await listed(core)).map((each) => each.name), ["Kept"]);
  });
});

Deno.test("recipes: the vault's export writes each as TypeScript under a JSON header in a Recipes folder, a project's does not", async () => {
  await withVault(async (core, _path, root) => {
    const project = present((await core.createProject("Plans", null)).created, "Plans");
    await core.createBoard("Plan", project);
    await core.runCommand("vault.recipe.save", {
      name: "Tidy */ the stickies",
      description: "Grids them",
      script: SCRIPT,
    });
    await core.runCommand("vault.recipe.save", {
      name: "Tidy */ the stickies",
      script: "return 1;",
    });
    const out = join(root, "Exports");
    await Deno.mkdir(out);
    const exported = await core.exportVault("markdown", out);
    const written = exported.written.map((name) => name.replaceAll("\\", "/"));
    const recipes = written.filter((name) => name.includes("/Recipes/")).sort();
    assertEquals(recipes.length, 2, written.join(", "));
    // Two of one name are told apart, as every export's files are.
    assertEquals(new Set(recipes.map((name) => name.toLowerCase())).size, 2);
    const first = await Deno.readTextFile(join(out, present(recipes[0], "a recipe file")));
    // The header is JSON in one block comment that the name's `*/` cannot close early.
    assert(first.startsWith("/**\n * {"));
    const end = first.indexOf("\n */\n");
    const comment = first.slice(3, end).split("\n").map((line) => line.replace(/^ \* ?/, ""));
    const header: unknown = JSON.parse(comment.join("\n"));
    assertEquals(fieldOf(header, "format"), "notorious.recipe");
    assertEquals(fieldOf(header, "name"), "Tidy */ the stickies");
    assertEquals(fieldOf(header, "author"), { kind: "person", name: "Sam" });
    assertEquals(first.indexOf("*/"), end + 2, "only the header's own end closes it");
    assertStringIncludes(first, "\n */\n");
    // A project's export is the project's: no recipes.
    const projectOut = join(root, "Project");
    await Deno.mkdir(projectOut);
    const result = await core.exportProject(project, "markdown", projectOut);
    assert(!result.written.some((name) => name.includes("Recipes")));
  });
});

/**
 * The removed recipes the vault kept, as `vault.recipe.deleted.list` answers them.
 */
async function deleted(core: AppCore): Promise<readonly { id: string; name: string }[]> {
  const answer = await core.runCommand("vault.recipe.deleted.list", {});
  const read = check(REMOVED_RECIPE_LIST_ANSWER, { removed: fieldOf(answer, "removed") });
  assert(read.ok, JSON.stringify(answer));
  return read.value.removed;
}

Deno.test("recipes: a removed recipe is listed as deleted and restored as the same recipe, by the person or an agent (ADR-0604)", async () => {
  await withVault(async (core) => {
    // Save one, note how the list shows it, remove it, and read the deleted list.
    const vault = (await core.snapshot()).vault?.id ?? null;
    const saved = await core.runCommand("vault.recipe.save", { name: "Tidy", script: SCRIPT });
    const id = String(fieldOf(saved, "saved"));
    const before = present((await listed(core))[0], "the saved recipe");
    await core.runCommand("vault.recipe.remove", { recipe: id });
    assertEquals(await listed(core), []);
    assertEquals((await deleted(core)).map((each) => [each.id, each.name]), [[id, "Tidy"]]);
    // The whole vault's agent may restore; the recipe is the one that was removed.
    const answer = await core.runAgentCommand(
      "vault.recipe.restore",
      { recipe: id },
      vault,
      agentScope("all", null),
    );
    assertEquals(recipesOf(answer), [before]);
    assertEquals(
      fieldOf(await core.runCommand("vault.recipe.read", { recipe: id }), "script"),
      SCRIPT,
    );
    assertEquals(await deleted(core), []);
  });
});

Deno.test("recipes: a restore after another recipe took the name is refused honestly, and a missing or hostile id changes nothing", async () => {
  await withVault(async (core) => {
    // A second recipe takes the removed one's name, so its restore must be refused.
    const first = String(
      fieldOf(
        await core.runCommand("vault.recipe.save", { name: "Tidy", script: SCRIPT }),
        "saved",
      ),
    );
    await core.runCommand("vault.recipe.remove", { recipe: first });
    await core.runCommand("vault.recipe.save", {
      name: "Tidy",
      script: `${SCRIPT}
// second`,
    });
    await assertRejects(() => core.runCommand("vault.recipe.restore", { recipe: first }));
    assertEquals((await listed(core)).length, 1);
    assertEquals((await deleted(core)).length, 1);
    for (const recipe of ["gone", "../../x", "a b", ...PROTOTYPE_WORDS]) {
      await assertRejects(() => core.runCommand("vault.recipe.restore", { recipe }), Error);
    }
    await assertRejects(() => core.runCommand("vault.recipe.restore", {}));
    assertEquals((await listed(core)).length, 1);
  });
});
