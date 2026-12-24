/**
 * @module
 * Snapshots and git's "racily clean" rule. Git trusts a file whose size and modification second
 * match its index entry, and checks the content only when the entry is as new as the index file
 * itself. A snapshot works on a copy of the index, so the copy must keep the index's time or a
 * same-size edit made in the second the file was committed is taken for no edit at all (it was
 * missed about once in thirty runs of the Done and Revert tests).
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { git, snapshotTree, touchedBetween } from "../snapshot.ts";

import { removeWithRetry } from "#test-kit";
/**
 * A repository whose file `a.txt` was committed with a modification time five seconds back, and
 * whose index file carries that same time, as an index written in the second the file was.
 */
async function racyRepository(): Promise<{ root: string; time: Date }> {
  const root = await Deno.makeTempDir({ prefix: "devloop-racy-" });
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.email", "owner@example.com"]);
  await git(root, ["config", "user.name", "Owner"]);
  await git(root, ["config", "commit.gpgsign", "false"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  // Only the size and the second are compared, as on a system whose git ignores nanoseconds and
  // a change time that moves with every write.
  await git(root, ["config", "core.trustctime", "false"]);
  const time = new Date(Math.floor(Date.now() / 1000) * 1000 - 5_000);
  await Deno.writeTextFile(join(root, "a.txt"), "one\n");
  await Deno.utime(join(root, "a.txt"), time, time);
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "base"]);
  await Deno.utime(join(root, ".git", "index"), time, time);
  return { root, time };
}

Deno.test("snapshots: a same-size edit in the second the file was committed is found", async () => {
  const { root, time } = await racyRepository();
  try {
    const before = await snapshotTree(root);
    // The same size, and the same modification time down to the second as the committed file.
    await Deno.writeTextFile(join(root, "a.txt"), "two\n");
    await Deno.utime(join(root, "a.txt"), time, time);
    const after = await snapshotTree(root);
    const files = await touchedBetween(root, before, after);
    assertEquals(files.map((file) => `${file.change}:${file.path}`), ["modified:a.txt"]);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("snapshots: the real index is left as it was, time included", async () => {
  const { root, time } = await racyRepository();
  try {
    await snapshotTree(root);
    const index = await Deno.stat(join(root, ".git", "index"));
    assertEquals(index.mtime?.getTime(), time.getTime());
  } finally {
    await removeWithRetry(root);
  }
});
