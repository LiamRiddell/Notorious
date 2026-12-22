/**
 * @module
 * Where the core keeps each board's relationship index between runs (#1270): written beside the
 * file and renamed over it, read back whole, removed when its board leaves the vault. Hostile
 * names never become a path: a vault or board that is no id, one that tries to leave the folder
 * or is named like an inherited property, is refused. A link and a folder in the file's place
 * read as none, and a write that fails leaves no half written file behind.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import { FolderRelationshipFiles, NO_RELATIONSHIP_FILES } from "../src/relationshipFiles.ts";

const VAULT = "01JB8Q00000000000000000V0T";
const BOARD = "01JB8Q00000000000000000FWX";
const OTHER = "01JB8Q00000000000000000FWY";

/**
 * Runs `test` with a store in a fresh folder, removed afterwards.
 */
async function withFolder(
  test: (files: FolderRelationshipFiles, folder: string) => Promise<void>,
): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-relationships-" });
  try {
    await test(new FolderRelationshipFiles(folder), folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

Deno.test("relationship files: what is written reads back, replaced whole", async () => {
  await withFolder(async (files, folder) => {
    assertEquals(await files.read(VAULT, BOARD), null);
    await files.write(VAULT, BOARD, new Uint8Array([1, 2, 3]));
    await files.write(VAULT, BOARD, new Uint8Array([4, 5]));
    assertEquals(await files.read(VAULT, BOARD), new Uint8Array([4, 5]));
    // Nothing is left beside it.
    const names: string[] = [];
    for await (const entry of Deno.readDir(join(folder, VAULT))) names.push(entry.name);
    assertEquals(names, [`${BOARD}.relationships`]);
  });
});

Deno.test("relationship files: a board no longer in its vault has its file removed", async () => {
  await withFolder(async (files, folder) => {
    await files.write(VAULT, BOARD, new Uint8Array([1]));
    await files.write(VAULT, OTHER, new Uint8Array([2]));
    await Deno.writeTextFile(join(folder, VAULT, "notes.txt"), "kept");
    assertEquals(await files.prune(VAULT, new Set([BOARD])), 1);
    assertEquals(await files.read(VAULT, OTHER), null);
    assertEquals(await files.read(VAULT, BOARD), new Uint8Array([1]));
    // A file that is not an index is left alone, and a vault with no folder removes nothing.
    assertEquals(await Deno.readTextFile(join(folder, VAULT, "notes.txt")), "kept");
    assertEquals(await files.prune(OTHER, new Set()), 0);
  });
});

Deno.test("hostile: a vault or board that is no id never becomes a path", async () => {
  await withFolder(async (files) => {
    for (const name of [...PATH_ESCAPES, ...PROTOTYPE_WORDS, "", BOARD.toLowerCase()]) {
      await assertRejects(() => files.write(name, BOARD, new Uint8Array([1])), ArgumentError);
      await assertRejects(() => files.write(VAULT, name, new Uint8Array([1])), ArgumentError);
      await assertRejects(() => files.read(VAULT, name), ArgumentError);
      await assertRejects(() => files.prune(name, new Set()), ArgumentError);
    }
  });
});

Deno.test("hostile: a folder or a link in the file's place reads as none", async () => {
  await withFolder(async (files, folder) => {
    await Deno.mkdir(join(folder, VAULT, `${BOARD}.relationships`), { recursive: true });
    assertEquals(await files.read(VAULT, BOARD), null);
    const outside = join(folder, "outside.bin");
    await Deno.writeFile(outside, new Uint8Array([9]));
    const link = join(folder, VAULT, `${OTHER}.relationships`);
    // Making a link may need rights a test runner lacks; then there is no link to read.
    const linked = await Deno.symlink(outside, link).then(() => true, (error) => {
      if (
        error instanceof Deno.errors.PermissionDenied || error instanceof Deno.errors.NotCapable
      ) {
        return false;
      }
      throw error;
    });
    if (linked) assertEquals(await files.read(VAULT, OTHER), null);
  });
});

Deno.test("relationship files: a write that fails leaves no half written file", async () => {
  await withFolder(async (files, folder) => {
    // A folder where the vault's folder should be makes every write fail, as a full disk would.
    await Deno.writeTextFile(join(folder, VAULT), "not a folder");
    await assertRejects(() => files.write(VAULT, BOARD, new Uint8Array([1])));
    assertEquals(await Deno.readTextFile(join(folder, VAULT)), "not a folder");
  });
});

Deno.test("relationship files: with no folder, nothing is kept", async () => {
  await NO_RELATIONSHIP_FILES.write(VAULT, BOARD, new Uint8Array([1]));
  assertEquals(await NO_RELATIONSHIP_FILES.read(VAULT, BOARD), null);
  assertEquals(await NO_RELATIONSHIP_FILES.prune(VAULT, new Set()), 0);
  assert(Object.isFrozen(NO_RELATIONSHIP_FILES));
});
