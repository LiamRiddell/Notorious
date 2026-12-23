/**
 * @module
 * The others' stamp (ADR-0304): a board's stamp without this replica's own change folder, so a
 * board's own saves never ask for a second look at its schema, while a chunk or a snapshot
 * another device wrote does.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { join } from "@std/path";
import { boardStamp, LocalFolderStorage, othersStamp } from "../module.ts";
import { removeWithRetry } from "#test-kit";

async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-others-" });
  try {
    await run(root);
  } finally {
    await removeWithRetry(root).catch(() => {});
  }
}

async function put(root: string, path: string): Promise<void> {
  const full = join(root, path);
  await Deno.mkdir(join(full, ".."), { recursive: true });
  await Deno.writeTextFile(full, "x");
}

Deno.test("the others' stamp ignores this replica's own change folder and nothing else", async () => {
  await withFolder(async (root) => {
    await put(root, "docs/d/changes/mine/000001.chg");
    await put(root, "docs/d/changes/theirs/000001.chg");
    await put(root, "docs/d/snapshots/aa.snap");
    const storage = await LocalFolderStorage.open(root);
    const first = await othersStamp(storage, "docs/d", "mine");
    assert(/^[0-9a-f]{32}$/.test(first));
    // The board's own saves never change it.
    await put(root, "docs/d/changes/mine/000002.chg");
    assertEquals(await othersStamp(storage, "docs/d", "mine"), first);
    // A chunk or a snapshot another device wrote does.
    await put(root, "docs/d/changes/theirs/000002.chg");
    const second = await othersStamp(storage, "docs/d", "mine");
    assertNotEquals(second, first);
    await put(root, "docs/d/snapshots/bb.snap");
    assertNotEquals(await othersStamp(storage, "docs/d", "mine"), second);
    // Seen from the other side, the roles swap.
    assertNotEquals(
      await othersStamp(storage, "docs/d", "theirs"),
      await othersStamp(storage, "docs/d", "mine"),
    );
  });
});

Deno.test("the others' stamp is not fooled by a replica name that looks like a path or a prototype", async () => {
  await withFolder(async (root) => {
    await put(root, "docs/d/changes/r1/000001.chg");
    const storage = await LocalFolderStorage.open(root);
    const plain = await boardStamp(storage, "docs/d");
    // Names that are not the folder's name leave nothing out.
    for (const name of ["", "__proto__", "../r1", "r1/", "constructor", "R1"]) {
      assertEquals(await othersStamp(storage, "docs/d", name), plain, name);
    }
    // A document that is not there has the empty stamp, as for boardStamp.
    assertEquals(
      await othersStamp(storage, "docs/none", "r1"),
      await boardStamp(storage, "docs/none"),
    );
  });
});
