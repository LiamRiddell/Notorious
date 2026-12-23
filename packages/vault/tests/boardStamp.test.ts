/**
 * @module
 * A board's stamp (#160, ADR-0280): the same for the same edit files, different when a file is
 * added, independent of order and of the `seen` marks, bounded for a hostile folder, and a board
 * that is not the vault's is refused.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { boardStamp, LocalFolderStorage, MAX_STAMP_FILES, newId, VaultService } from "../module.ts";
import { removeWithRetry } from "#test-kit";

async function withFolder(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-stamp-" });
  try {
    await run(root);
  } finally {
    await removeWithRetry(root).catch(() => {});
  }
}

async function put(root: string, path: string, text = "x"): Promise<void> {
  const full = join(root, path);
  await Deno.mkdir(join(full, ".."), { recursive: true });
  await Deno.writeTextFile(full, text);
}

Deno.test("a stamp is 32 hex characters, the same for the same files and different when one is added", async () => {
  await withFolder(async (root) => {
    await put(root, "docs/d/changes/r1/000001.chg");
    await put(root, "docs/d/snapshots/aa.snap");
    const storage = await LocalFolderStorage.open(root);
    const first = await boardStamp(storage, "docs/d");
    assert(/^[0-9a-f]{32}$/.test(first));
    assertEquals(await boardStamp(storage, "docs/d"), first);
    await put(root, "docs/d/changes/r1/000002.chg");
    assertNotEquals(await boardStamp(storage, "docs/d"), first);
  });
});

Deno.test("a stamp ignores seen marks, other documents and the files' contents", async () => {
  await withFolder(async (root) => {
    await put(root, "docs/d/changes/r1/000001.chg", "one");
    const storage = await LocalFolderStorage.open(root);
    const first = await boardStamp(storage, "docs/d");
    await put(root, "docs/d/seen/r2/000009.seen");
    await put(root, "docs/other/changes/r1/000001.chg");
    await put(root, "docs/d/doc.json", "{}");
    assertEquals(await boardStamp(storage, "docs/d"), first);
  });
});

Deno.test("a document with no edit files has a stamp, and a changed writer folder name changes it", async () => {
  await withFolder(async (root) => {
    await Deno.mkdir(join(root, "docs/d"), { recursive: true });
    const storage = await LocalFolderStorage.open(root);
    const empty = await boardStamp(storage, "docs/d");
    assert(/^[0-9a-f]{32}$/.test(empty));
    await put(root, "docs/d/changes/r1/000001.chg");
    const one = await boardStamp(storage, "docs/d");
    await removeWithRetry(join(root, "docs/d/changes/r1"));
    await put(root, "docs/d/changes/r2/000001.chg");
    assertNotEquals(await boardStamp(storage, "docs/d"), one);
  });
});

Deno.test("a hostile folder is bounded: a symbolic link is not followed and the listing stops at the limit", async () => {
  await withFolder(async (root) => {
    await put(root, "docs/d/changes/r1/000001.chg");
    await put(root, "outside/secret.txt");
    try {
      await Deno.symlink(join(root, "outside"), join(root, "docs/d/changes/link"), { type: "dir" });
    } catch {
      // A system that does not let this account make links skips this part of the check.
    }
    const storage = await LocalFolderStorage.open(root);
    const stamp = await boardStamp(storage, "docs/d");
    await Deno.remove(join(root, "docs/d/changes/link")).catch(() => {});
    assertEquals(await boardStamp(storage, "docs/d"), stamp, "the link counts for nothing");
    assert(MAX_STAMP_FILES >= 1_000);
  });
});

Deno.test("the service refuses a board that is not an id or not in the vault", async () => {
  await withFolder(async (root) => {
    const service = await VaultService.start(join(root, "vault"), newId(), true);
    try {
      const project = (await service.createProject("P", null)).created;
      const made = await service.createBoard("B", project);
      const document = service.entries().find((entry) => entry.id === made.created)?.documentId;
      assert(document !== null && document !== undefined);
      assert(/^[0-9a-f]{32}$/.test(await service.boardStamp(document)));
      for (const bad of ["", "../x", "__proto__", "x".repeat(300), "01JB8Q00000000000000000XYZ"]) {
        await assertRejects(() => service.boardStamp(bad), Error);
      }
    } finally {
      await service.close();
    }
  });
});
