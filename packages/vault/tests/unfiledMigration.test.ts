/**
 * @module
 * The migration of ADR-0186: a vault that holds boards at the top of its tree has them moved
 * into a project called Unfiled when it opens. The migration is idempotent, loses nothing,
 * keeps stars and order, reuses an Unfiled project that is there, and a board is refused a
 * place at the top from then on.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { readTreeSchema, TREE_SCHEMA, VaultTree } from "@notorious/model";
import {
  createVault,
  DocumentStore,
  newId,
  openTree,
  openVault,
  TREE_FOLDER,
  VaultService,
} from "../module.ts";

const OLD_BUILD = "01JB8Q00000000000000000AAA";

/**
 * A vault folder in a temporary place, removed afterwards.
 */
async function withFolder(run: (folder: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-unfiled-" }));
  try {
    await run(join(root, "vault"));
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * What an older build wrote: a vault whose tree holds `top` boards at the top (named by
 * `names`, the first one starred), and a project called "Japan" holding one board.
 */
async function legacyVault(folder: string, names: readonly string[]): Promise<void> {
  const { storage } = await createVault(folder);
  const { store, tree } = await openTree(storage, OLD_BUILD);
  const japan = tree.createProject("Japan");
  tree.createBoard("Planning", newId(), japan);
  names.forEach((name, index) => {
    const id = tree.createBoard(name, newId(), null);
    if (index === 0) tree.setStar(id, true);
  });
  tree.commit();
  await store.save();
}

/**
 * Opens the vault at `folder`, reads its entries and closes it.
 */
async function entriesAt(folder: string) {
  const vault = await VaultService.start(folder, newId(), false);
  try {
    return vault.entries();
  } finally {
    await vault.close();
  }
}

Deno.test("unfiled: top-level boards move into one Unfiled project, in order, keeping their star", async () => {
  await withFolder(async (folder) => {
    await legacyVault(folder, ["Budget", "Trip", "Notes"]);
    const entries = await entriesAt(folder);
    const unfiled = entries.filter((entry) => entry.kind === "project" && entry.name === "Unfiled");
    assertEquals(unfiled.length, 1);
    assertEquals(entries.filter((entry) => entry.kind === "board" && entry.parent === null), []);
    const moved = entries.filter((entry) => entry.parent === unfiled[0]?.id);
    assertEquals(moved.map((entry) => entry.name), ["Budget", "Trip", "Notes"]);
    assertEquals(moved.map((entry) => entry.starred), [true, undefined, undefined]);
    assert(moved.every((entry) => entry.documentId !== null), "each keeps its document");
    // The board that was already in a project stays where it was.
    const planning = entries.find((entry) => entry.name === "Planning");
    assertEquals(planning?.parent, entries.find((entry) => entry.name === "Japan")?.id);
  });
});

Deno.test("unfiled: opening again changes nothing, and a vault with no loose board gets no project", async () => {
  await withFolder(async (folder) => {
    await legacyVault(folder, ["Budget"]);
    const once = await entriesAt(folder);
    const twice = await entriesAt(folder);
    const thrice = await entriesAt(folder);
    assertEquals(twice, once);
    assertEquals(thrice, once);
  });
  await withFolder(async (folder) => {
    await legacyVault(folder, []);
    const entries = await entriesAt(folder);
    assertEquals(entries.map((entry) => entry.name), ["Japan", "Planning"]);
  });
});

Deno.test("unfiled: a project the person already called Unfiled is reused, not doubled", async () => {
  await withFolder(async (folder) => {
    const { storage } = await createVault(folder);
    const { store, tree } = await openTree(storage, OLD_BUILD);
    const mine = tree.createProject("Unfiled");
    tree.createBoard("Mine", newId(), mine);
    tree.createBoard("Loose", newId(), null);
    tree.commit();
    await store.save();
    const entries = await entriesAt(folder);
    assertEquals(entries.filter((entry) => entry.name === "Unfiled").length, 1);
    assertEquals(
      entries.filter((entry) => entry.parent === mine).map((entry) => entry.name),
      ["Mine", "Loose"],
    );
  });
});

Deno.test("unfiled: names that only look like Unfiled, or are prototype words, are left alone", async () => {
  await withFolder(async (folder) => {
    const { storage } = await createVault(folder);
    const { store, tree } = await openTree(storage, OLD_BUILD);
    // Case, a suffix, a Cyrillic capital that looks like a U, and a nested project of that name.
    const lookalikes = ["unfiled", "UNFILED", "Unfiled 2", "Уnfiled", ...PROTOTYPE_WORDS];
    for (const name of lookalikes) tree.createProject(name);
    const outer = tree.createProject("Outer");
    tree.createProject("Unfiled", outer);
    for (const name of PROTOTYPE_WORDS) tree.createBoard(name, newId(), null);
    tree.commit();
    await store.save();
    await expectPrototypeUntouched(async () => {
      const entries = await entriesAt(folder);
      const unfiled = entries.filter((entry) => entry.name === "Unfiled" && entry.parent === null);
      assertEquals(unfiled.length, 1, "a new top-level Unfiled was made");
      const inside = entries.filter((entry) => entry.parent === unfiled[0]?.id);
      assertEquals(inside.map((entry) => entry.name), [...PROTOTYPE_WORDS]);
      for (const name of lookalikes) {
        assert(entries.some((entry) => entry.kind === "project" && entry.name === name), name);
      }
      assertEquals(entries.filter((entry) => entry.kind === "board" && entry.parent === null), []);
    });
  });
});

Deno.test("unfiled: two devices opening the same old vault at once lose no board", async () => {
  await withFolder(async (folder) => {
    await legacyVault(folder, ["A", "B", "C", "D"]);
    const [first, second] = await Promise.all([
      VaultService.start(folder, newId(), false),
      VaultService.start(folder, newId(), false),
    ]);
    await first.close();
    await second.close();
    const entries = await entriesAt(folder);
    const unfiled = new Set(
      entries.filter((entry) => entry.kind === "project" && entry.name === "Unfiled").map((entry) =>
        entry.id
      ),
    );
    assert(unfiled.size >= 1 && unfiled.size <= 2, `${unfiled.size} Unfiled projects`);
    const boards = entries.filter((entry) => entry.kind === "board" && entry.name.length === 1);
    assertEquals(boards.map((entry) => entry.name).sort(), ["A", "B", "C", "D"]);
    assert(boards.every((entry) => entry.parent !== null && unfiled.has(entry.parent)));
    // Opening once more leaves the tree as it is.
    assertEquals(await entriesAt(folder), entries);
  });
});

Deno.test("unfiled: a removed Unfiled project is made again only when a board is loose", async () => {
  await withFolder(async (folder) => {
    await legacyVault(folder, ["Budget"]);
    const vault = await VaultService.start(folder, newId(), false);
    const unfiled = vault.entries().find((entry) => entry.name === "Unfiled");
    assert(unfiled !== undefined);
    await vault.remove(unfiled.id);
    await vault.close();
    // Removed with its board: nothing is loose, so nothing is made.
    assertEquals((await entriesAt(folder)).some((entry) => entry.name === "Unfiled"), false);
    // An older build adds a board at the top again; the next open files it in a new Unfiled.
    const { storage } = await openVault(folder);
    const { store, tree } = await openTree(storage, OLD_BUILD);
    tree.createBoard("Again", newId(), null);
    tree.commit();
    await store.save();
    const entries = await entriesAt(folder);
    const again = entries.find((entry) => entry.name === "Again");
    assertEquals(entries.find((entry) => entry.id === again?.parent)?.name, "Unfiled");
  });
});

Deno.test("unfiled: a board is refused a place at the top, and a removed one returns to Unfiled", async () => {
  await withFolder(async (folder) => {
    const vault = await VaultService.start(folder, newId(), true);
    try {
      await assertRejects(() => vault.createBoard("Loose", null), Error, "parent project");
      assertEquals(vault.entries(), []);
      const project = (await vault.createProject("Trip", null)).created;
      assert(project !== null);
      const made = await vault.createBoard("Budget", project);
      const board = vault.entries().find((entry) => entry.id === made.created);
      assert(board !== undefined);
      await assertRejects(() => vault.move(board.id, null), Error, "parent project");
      // The board and its project are removed together; undo with no project to return to.
      await vault.remove(project);
      const restored = await vault.restore([{
        key: board.id,
        kind: "board",
        name: board.name,
        parent: null,
        documentId: board.documentId,
      }], null);
      const back = restored.entries.find((entry) => entry.id === restored.created);
      assertEquals(restored.entries.find((entry) => entry.id === back?.parent)?.name, "Unfiled");
    } finally {
      await vault.close();
    }
  });
});

Deno.test("unfiled: thousands of top-level boards move in one pass within a budget", async () => {
  await withFolder(async (folder) => {
    const { storage } = await createVault(folder);
    const { store, tree } = await openTree(storage, OLD_BUILD);
    const count = 4_000;
    for (let index = 0; index < count; index++) tree.createBoard(`Board ${index}`, newId(), null);
    tree.commit();
    await store.save();
    const started = performance.now();
    const entries = await entriesAt(folder);
    const elapsed = performance.now() - started;
    const unfiled = entries.filter((entry) => entry.name === "Unfiled");
    assertEquals(unfiled.length, 1);
    assertEquals(entries.filter((entry) => entry.parent === unfiled[0]?.id).length, count);
    assertFasterThan(elapsed, 20_000, `${count} boards took ${Math.round(elapsed)} ms`);
  });
});

/**
 * A vault whose tree is schema 1, as the build before brand colors wrote it: no `meta.schema`,
 * and `names` as boards at the top.
 */
async function schemaOneVault(folder: string, names: readonly string[]): Promise<void> {
  const { storage } = await createVault(folder);
  await DocumentStore.create(storage, TREE_FOLDER, "tree");
  const store = await DocumentStore.open(storage, TREE_FOLDER, OLD_BUILD);
  const tree = new VaultTree(store.document);
  for (const name of names) tree.createBoard(name, newId(), null);
  tree.commit();
  await store.save();
  assertEquals(readTreeSchema(store.document), 1);
}

/**
 * The schema of the tree stored in the vault at `folder`.
 */
async function schemaAt(folder: string): Promise<number> {
  const { storage } = await openVault(folder);
  const { store } = await openTree(storage, newId());
  return readTreeSchema(store.document);
}

Deno.test("unfiled: a schema 1 vault gets both upgrades, brand colors' first, then the move", async () => {
  await withFolder(async (folder) => {
    await schemaOneVault(folder, ["Budget", "Trip"]);
    const entries = await entriesAt(folder);
    const unfiled = entries.find((entry) => entry.name === "Unfiled");
    assert(unfiled !== undefined);
    assertEquals(
      entries.filter((entry) => entry.parent === unfiled.id).map((entry) => entry.name),
      ["Budget", "Trip"],
    );
    assertEquals(await schemaAt(folder), TREE_SCHEMA);
    // Both upgrades are done: opening again changes neither.
    assertEquals(await entriesAt(folder), entries);
    assertEquals(await schemaAt(folder), TREE_SCHEMA);
  });
});

Deno.test("unfiled: two devices opening a schema 1 vault at once agree on schema and boards", async () => {
  await withFolder(async (folder) => {
    await schemaOneVault(folder, ["A", "B", "C"]);
    const [first, second] = await Promise.all([
      VaultService.start(folder, newId(), false),
      VaultService.start(folder, newId(), false),
    ]);
    await first.close();
    await second.close();
    assertEquals(await schemaAt(folder), TREE_SCHEMA);
    const entries = await entriesAt(folder);
    const boards = entries.filter((entry) => entry.kind === "board");
    assertEquals(boards.map((entry) => entry.name).sort(), ["A", "B", "C"]);
    const homes = new Set(
      entries.filter((entry) => entry.name === "Unfiled").map((entry) => entry.id),
    );
    assert(boards.every((entry) => entry.parent !== null && homes.has(entry.parent)));
    assertEquals(await entriesAt(folder), entries);
  });
});
