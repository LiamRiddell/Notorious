/**
 * @module
 * The vault's recipes in the vault worker (ADR-0511, #1777): a script saved as a JSON blob by its
 * hash and the recipe in the tree, read back after reopening; an edit writing a new blob and
 * leaving the old one's bytes alone; a script that is not text, or past 64 KB, refused before
 * anything is written; a blob changed on disk, or that is no recipe's, refused when read; a vault
 * moved while open refusing the change by name; a vault whose tree an older build wrote (schema 2)
 * opened and brought to 3; and a tree from a newer build refused by name without losing a recipe.
 */
import { TEST_DEVICE } from "./deviceKit.ts";
import { recipeScriptOf } from "../src/recipeStore.ts";
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry, renameWithRetry } from "#test-kit";
import {
  migrateTree,
  readTreeSchema,
  TREE_MIGRATIONS,
  TREE_SCHEMA,
  TreeError,
  VaultTree,
} from "@notorious/model";
import { MAX_RECIPE_SCRIPT, type Recipe } from "@notorious/protocol/recipe";
import {
  createVault,
  DocumentStore,
  newId,
  TREE_FOLDER,
  VaultFenceError,
  VaultService,
} from "../module.ts";

const HEADER = {
  name: "Tidy",
  description: "Grids the stickies",
  author: { kind: "agent", name: "Planner" },
  scope: { readOnly: false, boards: "all" },
} as const;

const SCRIPT =
  "const board = notorious.board(id);\nawait board.layout.grid(await board.query({}));";

/**
 * A recipe to save under `id`, without its script.
 */
function recipeOf(id: string, name = "Tidy"): Omit<Recipe, "script"> {
  return { ...HEADER, id, name };
}

/**
 * A new vault in a temporary folder, removed after `run`.
 */
async function withVault(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recipes-" }));
  try {
    const folder = join(root, "vault");
    await (await VaultService.start(
      folder,
      TEST_DEVICE.replica,
      true,
      null,
      null,
      null,
      TEST_DEVICE,
    ))
      .close();
    await run(folder);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * The files in a vault's blobs folder, by name.
 */
async function blobsIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(join(folder, "blobs"))) names.push(entry.name);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return names.sort();
}

Deno.test("recipes: the script a blob, the recipe in the tree, read back after reopening", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    assertEquals(first.recipes.list(), []);
    const saved = present((await first.recipes.save(recipeOf("r1"), SCRIPT))[0]);
    assertEquals([saved.name, saved.description, saved.author, saved.scope], [
      "Tidy",
      "Grids the stickies",
      HEADER.author,
      HEADER.scope,
    ]);
    assert(/^[0-9a-f]{64}\.json$/.test(saved.script));
    assertEquals(await blobsIn(folder), [saved.script]);
    assertEquals(await first.recipes.read("r1"), SCRIPT);
    // The same script under another recipe writes no new blob.
    await first.recipes.save(recipeOf("r2", "Again"), SCRIPT);
    assertEquals((await blobsIn(folder)).length, 1);
    await first.recipes.rename("r2", "Again 2", "Described");
    await first.recipes.remove("r1");
    await first.close();
    // Another device opening the vault reads the same recipes and script.
    const second = await VaultService.start(folder, newId(), false);
    assertEquals(second.recipes.list().map((each) => [each.id, each.name, each.description]), [
      ["r2", "Again 2", "Described"],
    ]);
    assertEquals(await second.recipes.read("r2"), SCRIPT);
    await assertRejects(() => second.recipes.read("r1"));
    await second.close();
  });
});

Deno.test("recipes: an edit writes a new blob and the old blob's bytes are never changed", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const first = present((await vault.recipes.save(recipeOf("r"), SCRIPT))[0]);
    const oldBytes = await Deno.readFile(join(folder, "blobs", first.script));
    const edited = `${SCRIPT}\nconsole.log("done");`;
    const header = {
      author: { kind: "person", name: "Sam" },
      scope: { readOnly: true, boards: ["b1"] },
    } as const;
    const second = present((await vault.recipes.update("r", header, edited))[0]);
    assert(second.script !== first.script);
    assertEquals(second.author, header.author);
    assertEquals(second.scope, header.scope);
    assertEquals(await vault.recipes.read("r"), edited);
    // Both blobs are on disk, and the first one's bytes are exactly what they were.
    assertEquals((await blobsIn(folder)).sort(), [first.script, second.script].sort());
    assertEquals(await Deno.readFile(join(folder, "blobs", first.script)), oldBytes);
    await assertRejects(() => vault.recipes.update("gone", header, edited));
    await vault.close();
  });
});

Deno.test("recipes: a script that is not text, or is past 64 KB, writes nothing", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const hostile: unknown[] = [
      null,
      undefined,
      42,
      { script: "x" },
      ["x"],
      "x".repeat(MAX_RECIPE_SCRIPT + 1),
    ];
    for (const script of hostile) {
      // A caller outside TypeScript can hand over anything as a script.
      await assertRejects(() =>
        Reflect.apply(vault.recipes.save, vault.recipes, [recipeOf("r"), script])
      );
    }
    await assertRejects(() => vault.recipes.save(recipeOf("r"), "x".repeat(MAX_RECIPE_SCRIPT + 1)));
    assertEquals(vault.recipes.list(), []);
    assertEquals(await blobsIn(folder), []);
    // A script of exactly the limit is kept, whole.
    const limit = "y".repeat(MAX_RECIPE_SCRIPT);
    await vault.recipes.save(recipeOf("big"), limit);
    assertEquals((await vault.recipes.read("big")).length, MAX_RECIPE_SCRIPT);
    await vault.close();
  });
});

Deno.test("recipes: script-shaped text is only text, kept and read back as written", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const shaped =
      `</script><svg onload="alert(1)">\n\${process.exit()}\n__proto__ constructor "quoted" \\ end`;
    await vault.recipes.save(recipeOf("r"), shaped);
    assertEquals(await vault.recipes.read("r"), shaped);
    await vault.close();
  });
});

Deno.test("recipes: a script holding a NUL is refused whole, since it could not be read back", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await assertRejects(() => vault.recipes.save(recipeOf("r"), "const a = 1;\u0000"), TreeError);
    assertEquals(vault.recipes.list(), []);
    assertEquals(await blobsIn(folder), []);
    await vault.close();
  });
});

Deno.test("recipes: a duplicate id leaves the list as it was", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.recipes.save(recipeOf("r"), SCRIPT);
    await assertRejects(() => vault.recipes.save(recipeOf("r", "Other"), `${SCRIPT}\n// other`));
    assertEquals(vault.recipes.list().map((each) => each.name), ["Tidy"]);
    assertEquals(await vault.recipes.read("r"), SCRIPT);
    await vault.close();
  });
});

Deno.test("recipes: a script changed on disk is refused when read", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const saved = present((await vault.recipes.save(recipeOf("r"), SCRIPT))[0]);
    // Edited outside the app: the bytes no longer match the blob's name.
    const path = join(folder, "blobs", saved.script);
    await Deno.writeTextFile(path, (await Deno.readTextFile(path)).replace("grid", "rm"));
    await assertRejects(() => vault.recipes.read("r"));
    await vault.close();
  });
});

Deno.test("recipes: a blob that is no recipe's is refused by its format, whatever it hashes to", () => {
  const good = { format: "notorious.recipe", version: 1, script: "ok" };
  const read = (value: unknown) => recipeScriptOf(new TextEncoder().encode(JSON.stringify(value)));
  assertEquals(read(good), "ok");
  const wrong: unknown[] = [
    { ...good, format: "other" },
    { ...good, version: 2 },
    { ...good, script: 7 },
    { ...good, script: null },
    { ...good, extra: true },
    { format: "notorious.recipe", version: 1 },
    { ...good, script: "x".repeat(MAX_RECIPE_SCRIPT + 1) },
    [1, 2, 3],
    null,
    "text",
    42,
  ];
  for (const value of wrong) assertThrows(() => read(value), TreeError);
  // Not JSON, empty, nested past JSON's limits, or with a byte order mark.
  for (const text of ["", "not json", "{", "[".repeat(50_000), "﻿{}"]) {
    assertThrows(
      () => recipeScriptOf(new TextEncoder().encode(text)),
      TreeError,
      "",
      text.slice(0, 10),
    );
  }
  assertThrows(() => recipeScriptOf(new Uint8Array([0xff, 0xfe, 0x00])), TreeError);
});

Deno.test("recipes: a vault moved while open refuses the change by name, and writes nothing", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    await vault.recipes.save(recipeOf("t"), SCRIPT);
    const moved = `${folder} moved`;
    await renameWithRetry(folder, moved);
    try {
      const error = await assertRejects(
        () => vault.recipes.save(recipeOf("u"), `${SCRIPT}\n// u`),
        VaultFenceError,
      );
      assertEquals(error.problem, "vault_moved");
      await assertRejects(() => vault.recipes.rename("t", "T2"), VaultFenceError);
      await assertRejects(() => vault.recipes.remove("t"), VaultFenceError);
      assertEquals(vault.recipes.list().map((each) => each.name), ["Tidy"]);
      assertEquals((await blobsIn(moved)).length, 1);
    } finally {
      await renameWithRetry(moved, folder);
    }
    assertEquals((await vault.recipes.save(recipeOf("u"), `${SCRIPT}\n// u`)).length, 2);
    await vault.close();
  });
});

/**
 * A vault in a temporary folder whose tree an older build wrote at schema 2, with one project;
 * removed after `run`.
 */
async function withSchemaTwoVault(
  run: (
    folder: string,
    storage: Awaited<ReturnType<typeof createVault>>["storage"],
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-recipes-old-" }));
  try {
    const folder = join(root, "vault");
    const { storage } = await createVault(folder, new Date(), null, null, TEST_DEVICE);
    await DocumentStore.create(storage, TREE_FOLDER, "tree");
    const old = await DocumentStore.open(storage, TREE_FOLDER, TEST_DEVICE.replica);
    new VaultTree(old.document).createProject("Old");
    migrateTree(old.document, TREE_MIGRATIONS.slice(0, 1), 2);
    await old.save();
    assertEquals(readTreeSchema(old.document, 2), 2);
    await run(folder, storage);
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("recipes: a vault from before the schema bump opens, is brought to schema 3 and keeps recipes", async () => {
  await withSchemaTwoVault(async (folder, storage) => {
    const replica = TEST_DEVICE.replica;
    const vault = await VaultService.start(folder, replica, false, null, null, null, TEST_DEVICE);
    assertEquals(vault.recipes.list(), []);
    assertEquals(vault.entries().map((entry) => entry.name), ["Old"]);
    await vault.recipes.save(recipeOf("r"), SCRIPT);
    await vault.close();
    // The migration was saved: a device reading the folder finds this build's schema and the recipe.
    const reread = await DocumentStore.open(storage, TREE_FOLDER, replica);
    assertEquals(readTreeSchema(reread.document), TREE_SCHEMA);
    assertEquals(new VaultTree(reread.document).recipes().map((each) => each.id), ["r"]);
  });
});

Deno.test("recipes: a tree from a newer Notorious is refused by name, and no recipe is lost", async () => {
  await withSchemaTwoVault(async (folder, storage) => {
    // The vault's own device: a change from a device the vault does not know is not read, so the
    // newer build below would write beside this migration and not after it, and either could win.
    const { replica } = TEST_DEVICE;
    const vault = await VaultService.start(folder, replica, false, null, null, null, TEST_DEVICE);
    await vault.recipes.save(recipeOf("r"), SCRIPT);
    await vault.close();
    const store = await DocumentStore.open(storage, TREE_FOLDER, TEST_DEVICE.replica);
    const newer = { from: TREE_SCHEMA, describe: "a newer build", apply: () => {} };
    migrateTree(store.document, [...TREE_MIGRATIONS, newer], TREE_SCHEMA + 1);
    await store.save();
    const again = await VaultService.start(folder, newId(), false);
    try {
      assertEquals(again.health().newerTree, true);
      // Every tree edit is refused before it changes anything, by name; the recipe is still read.
      const refused = await assertRejects(() => again.assertTreeWritable());
      assertEquals(Reflect.get(Object(refused), "problem"), "newer_format");
      assertEquals(again.recipes.list().map((each) => each.id), ["r"]);
      assertEquals(await again.recipes.read("r"), SCRIPT);
    } finally {
      await again.close().catch(() => {});
    }
  });
});

Deno.test("recipes: a removed recipe is kept, listed after reopening and restored as the same recipe (ADR-0604)", async () => {
  await withVault(async (folder) => {
    const first = await VaultService.start(folder, newId(), false);
    const saved = present((await first.recipes.save(recipeOf("r1"), SCRIPT))[0]);
    await first.recipes.update("r1", HEADER, `${SCRIPT}\n// v2`);
    const latest = present(first.recipes.list()[0]);
    await first.recipes.remove("r1");
    assertEquals(first.recipes.list(), []);
    await first.close();
    // Another device opening the vault lists the removal, with the latest script's blob.
    const second = await VaultService.start(folder, newId(), false);
    const [kept, ...others] = second.recipes.removed();
    assertEquals(others, []);
    assertEquals(
      [kept?.id, kept?.name, kept?.description, kept?.author, kept?.scope, kept?.script],
      ["r1", "Tidy", "Grids the stickies", HEADER.author, HEADER.scope, latest.script],
    );
    assert(kept !== undefined && kept.removedAt > 0 && kept.script !== saved.script);
    const back = await second.recipes.restore("r1");
    assertEquals(back, [latest]);
    assertEquals(await second.recipes.read("r1"), `${SCRIPT}\n// v2`);
    assertEquals(second.recipes.removed(), []);
    await second.close();
  });
});

Deno.test("recipes: a restore refused by name leaves the recipe removed and the list as it was", async () => {
  await withVault(async (folder) => {
    const vault = await VaultService.start(folder, newId(), false);
    const saved = present((await vault.recipes.save(recipeOf("r1"), SCRIPT))[0]);
    await vault.recipes.remove("r1");
    await assertRejects(() => vault.recipes.restore("nope"), TreeError);
    await assertRejects(() => vault.recipes.restore("../x"));
    // Another recipe took the name: refused honestly, and the removal is still kept.
    await vault.recipes.save(recipeOf("r2"), `${SCRIPT}\n// other`);
    const refused = await assertRejects(() => vault.recipes.restore("r1"), TreeError);
    assertEquals(refused.problem, "duplicate");
    assertEquals(vault.recipes.list().map((each) => each.id), ["r2"]);
    assertEquals(vault.recipes.removed().map((each) => each.id), ["r1"]);
    // A script blob that is gone, or changed outside the app, is refused before anything returns.
    await vault.recipes.rename("r2", "Other");
    const path = join(folder, "blobs", saved.script);
    const bytes = await Deno.readFile(path);
    await Deno.writeTextFile(path, (await Deno.readTextFile(path)).replace("grid", "rm"));
    await assertRejects(() => vault.recipes.restore("r1"));
    assertEquals(vault.recipes.list().map((each) => each.id), ["r2"]);
    await Deno.writeFile(path, bytes);
    assertEquals(present((await vault.recipes.restore("r1"))[0]).name, "Other");
    await vault.close();
  });
});
