/**
 * Compaction through a real vault worker (#1765, ADR-0414 addendum): the vault's tree gets a chunk
 * for every edit and closing the vault compacts it once more than 32 lie past its snapshot. The
 * real core, whose vault worker is fenced as the core fences it, makes the edits and is closed;
 * the compaction worker the core starts for the vault worker must load and answer, which the
 * snapshot on disk shows. A worker started from inside the vault worker could not load under that
 * fence and wrote none, which the supervisor's own tests, starting the worker alone in a process
 * that holds more than the vault worker does, could not see.
 */
import { assert } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { recordOf } from "../testing.ts";
import { removeWithRetry } from "#test-kit";

/**
 * More tree edits than the vault compacts after (32).
 */
const EDITS = 36;

/**
 * Every file under `folder`.
 */
async function filesUnder(folder: string): Promise<string[]> {
  const found: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) found.push(...await filesUnder(join(folder, entry.name)));
    else found.push(join(folder, entry.name));
  }
  return found;
}

/**
 * Removes `folder` once the workers that wrote in it have let go of it, trying again a few times
 * (Windows refuses to remove a folder a thread still holds).
 */
async function removeWhenFree(folder: string): Promise<void> {
  for (let attempt = 1;; attempt++) {
    try {
      await removeWithRetry(folder);
      return;
    } catch (error) {
      if (attempt >= 20) throw error;
      await new Promise((done) => setTimeout(done, 250));
    }
  }
}

Deno.test("compaction: the worker the core starts for the vault worker loads and writes the tree's snapshot", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-compaction-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Compactor",
    defaultLocation: join(root, "Documents"),
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Thin", location: root });
    const path = String(recordOf(recordOf(made)["vault"])["path"]);
    // Each tree edit is saved as a chunk of its own.
    for (let index = 0; index < EDITS; index++) {
      await core.runCommand("vault.project.create", { name: `Project ${index}` });
    }
    // Closing the vault compacts the tree, and waits for it.
    await core.close();
    const snapshots = (await filesUnder(path)).filter((file) => file.endsWith(".snap"));
    assert(snapshots.length > 0, "the compaction worker wrote no snapshot");
  } finally {
    await removeWhenFree(root);
  }
});
