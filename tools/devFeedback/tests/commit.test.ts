import {
  assert,
  assertEquals,
  assertInstanceOf,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import { join } from "@std/path";
import {
  ConflictError,
  InvalidOperationError,
  NotFoundError,
  TimeoutError,
} from "@notorious/validation/errors";
import { ChangeStore, isChangePath } from "../changeStore.ts";
import {
  ChangeActions,
  type ChangeActionsOptions,
  type CheckRunner,
  commitMessage,
  commitTitle,
  readIndexEntries,
  runGit,
  writeIndexEntries,
} from "../commit.ts";
import { jsonNames } from "../files.ts";
import { FeedbackStore } from "../store.ts";
import { git, snapshotTree } from "../../devLoop/snapshot.ts";

import { removeWithRetry } from "#test-kit";
const PASSING: CheckRunner = () =>
  Promise.resolve([{ name: "format", passed: true, output: "" }, {
    name: "lint",
    passed: true,
    output: "",
  }]);

interface Fixture {
  readonly root: string;
  readonly store: FeedbackStore;
  readonly changes: ChangeStore;
  actions(checks?: CheckRunner, pause?: ChangeActionsOptions["pause"]): ChangeActions;
  /**
   * A thread asking for `text`, as the owner would type it.
   */
  thread(text: string): Promise<string>;
  /**
   * One agent run on `id`: writes the files (null deletes), snapshots around it, records it.
   */
  run(id: string, edits: Record<string, string | null>): Promise<void>;
  /**
   * The commit HEAD names now.
   */
  head(): Promise<string>;
  message(): Promise<string>;
}

/**
 * Runs `test` on a fresh git repository in a temporary folder with three committed files, a feedback
 * store inside it and the helpers of `Fixture`, then removes the folder.
 */
async function withRepository(test: (fixture: Fixture) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-commit-" });
  try {
    // The owner's repository: one branch, an identity, no signing, and a gitignored store.
    await git(root, ["init", "-q", "-b", "main"]);
    await git(root, ["config", "user.email", "owner@example.com"]);
    await git(root, ["config", "user.name", "Owner"]);
    await git(root, ["config", "commit.gpgsign", "false"]);
    await git(root, ["config", "core.autocrlf", "false"]);
    await Deno.writeTextFile(join(root, ".gitignore"), ".feedback/\n");
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 1;\n");
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 1;\n");
    await Deno.writeTextFile(join(root, "other.txt"), "other\n");
    await git(root, ["add", "-A"]);
    await git(root, ["commit", "-q", "-m", "base"]);
    const store = new FeedbackStore(join(root, ".feedback"));
    await store.open();
    const changes = new ChangeStore(store.root);
    await test({
      root,
      store,
      changes,
      actions: (checks = PASSING, pause) =>
        new ChangeActions({ repositoryRoot: root, changes, threads: store, checks, pause }),
      thread: async (text) => (await store.addMessage(text)).id,
      run: async (id, edits) => {
        const before = await snapshotTree(root);
        for (const [path, content] of Object.entries(edits)) {
          if (content === null) await Deno.remove(join(root, path));
          else await Deno.writeTextFile(join(root, path), content);
        }
        const after = await snapshotTree(root);
        await changes.record(id, {
          before,
          after,
          files: Object.keys(edits),
          checks: "Checks: format passed, lint passed",
          checksPassed: true,
        });
      },
      head: async () => (await git(root, ["rev-parse", "HEAD"])).trim(),
      message: async () => await git(root, ["log", "-1", "--format=%B"]),
    });
  } finally {
    await removeWithRetry(root);
  }
}

async function committedFiles(root: string): Promise<string[]> {
  const text = await git(root, ["show", "--name-only", "--format=", "HEAD"]);
  return text.split("\n").filter((line) => line !== "").sort();
}

Deno.test("done: one commit from the title with the thread's files and trailers, nothing else swept in", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Make the save button blue\nand a little larger");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "new.ts": "export const n = 1;\n" });
    // The owner has other work: one file edited, one staged for another commit.
    await Deno.writeTextFile(join(root, "other.txt"), "owner edit\n");
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 2;\n");
    await git(root, ["add", "b.ts"]);
    const result = await fixture.actions().done(id);
    assertEquals(result.title, "Make the save button blue");
    assertEquals(result.files.toSorted(), ["a.ts", "new.ts"]);
    assertEquals(await committedFiles(root), ["a.ts", "new.ts"]);
    const message = await fixture.message();
    assertStringIncludes(message, "Make the save button blue\n");
    assertStringIncludes(message, `Feedback-Thread: ${id}`);
    assertStringIncludes(message, "Feedback-File: a.ts");
    assertStringIncludes(message, "Feedback-File: new.ts");
    assertStringIncludes(message, "Feedback-Checks: format passed, lint passed");
    // The trailers parse as git trailers.
    const trailers = await git(root, [
      "log",
      "-1",
      "--format=%(trailers:key=Feedback-Thread,valueonly)",
    ]);
    assertEquals(trailers.trim(), id);
    // The owner's staged file is still staged and not committed; their edit is still there.
    assertEquals((await git(root, ["diff", "--cached", "--name-only"])).trim(), "b.ts");
    assertEquals(await Deno.readTextFile(join(root, "other.txt")), "owner edit\n");
    const summary = await fixture.actions().summary(id);
    assertEquals(summary.state, "committed");
    assertEquals(summary.commit, result.commit);
    // A second press has nothing to do and says why.
    const again = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(again.message, "committed already");
  });
});

Deno.test("done: a deleted file is committed as a deletion", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Remove b");
    await fixture.run(id, { "b.ts": null });
    await fixture.actions().done(id);
    assertEquals(await committedFiles(fixture.root), ["b.ts"]);
    assertEquals((await git(fixture.root, ["ls-files", "b.ts"])).trim(), "");
  });
});

Deno.test("done: a failing check refuses in plain words, stages nothing and commits nothing", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Break the format");
    await fixture.run(id, { "a.ts": "export const a   =   2\n", "new.ts": "x\n" });
    const before = await fixture.head();
    const failing: CheckRunner = () =>
      Promise.resolve([
        { name: "format", passed: false, output: "a.ts is not formatted\nmore" },
        { name: "lint", passed: true, output: "" },
        { name: "type check", passed: false, output: "TS2304" },
      ]);
    const error = await assertRejects(
      () => fixture.actions(failing).done(id),
      InvalidOperationError,
    );
    assertStringIncludes(error.message, "format and type check failed");
    assertStringIncludes(error.message, "a.ts is not formatted");
    assert(error.message.length <= 300);
    assertEquals(await fixture.head(), before);
    assertEquals((await git(fixture.root, ["diff", "--cached", "--name-only"])).trim(), "");
    // The thread is still ready, so Done works once the checks pass.
    assertEquals((await fixture.actions().summary(id)).state, "ready");
    await fixture.actions().done(id);
  });
});

Deno.test("done: a hook that refuses the commit leaves nothing of this thread staged and the owner's staging alone", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Hooked");
    await fixture.run(id, { "a.ts": "export const a = 3;\n", "new.ts": "n\n" });
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 9;\n");
    await git(root, ["add", "b.ts"]);
    const hook = join(root, ".git", "hooks", "pre-commit");
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'lint hook says no' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755).catch((error: unknown) => {
      // Windows has no file modes; git for Windows runs the hook without one.
      if (!(error instanceof Deno.errors.NotSupported) && Deno.build.os !== "windows") throw error;
    });
    const before = await fixture.head();
    const error = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(error.message, "refused the commit");
    assertStringIncludes(error.message, "lint hook says no");
    assertEquals(await fixture.head(), before);
    // Only the owner's own staged file is staged; the thread's are back to unstaged and untracked.
    assertEquals((await git(root, ["diff", "--cached", "--name-only"])).trim(), "b.ts");
    assertEquals(
      (await git(root, ["status", "--porcelain", "--", "new.ts"])).trim(),
      "?? new.ts",
    );
    assertEquals((await fixture.actions().summary(id)).state, "ready");
    // With the hook gone, the same press commits.
    await Deno.remove(hook);
    await fixture.actions().done(id);
    assertEquals(await committedFiles(root), ["a.ts", "new.ts"]);
  });
});

Deno.test("done: a hook that refuses the commit puts a partly staged thread file back exactly as the owner had staged it", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Partly staged");
    await fixture.run(id, {
      "a.ts": "export const a = 2;\nexport const c = 3;\n",
      "new.ts": "n\n",
    });
    // The owner staged only part of a.ts (what `git add -p` leaves: a blob that is neither the last
    // commit's nor the working file's) and staged all of the thread's new file.
    const half = join(root, ".git", "half.txt");
    await Deno.writeTextFile(half, "export const a = 2;\n");
    const partial = await git(root, ["hash-object", "-w", half]);
    await git(root, ["update-index", "--cacheinfo", `100644,${partial.trim()},a.ts`]);
    await git(root, ["add", "new.ts"]);
    const staged = await git(root, ["ls-files", "--stage", "--", "a.ts", "new.ts"]);
    assertEquals(staged.trim().split("\n").length, 2);
    const hook = join(root, ".git", "hooks", "pre-commit");
    await Deno.writeTextFile(hook, "#!/bin/sh\necho 'lint hook says no' >&2\nexit 1\n");
    await Deno.chmod(hook, 0o755).catch((error: unknown) => {
      // Windows has no file modes; git for Windows runs the hook without one.
      if (!(error instanceof Deno.errors.NotSupported) && Deno.build.os !== "windows") throw error;
    });
    const before = await fixture.head();
    const error = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(error.message, "refused the commit");
    assertEquals(await fixture.head(), before);
    // Every index entry equals what it was, the partial blob included, and the files are untouched.
    assertEquals(await git(root, ["ls-files", "--stage", "--", "a.ts", "new.ts"]), staged);
    assertEquals(
      await Deno.readTextFile(join(root, "a.ts")),
      "export const a = 2;\nexport const c = 3;\n",
    );
    assertEquals(await Deno.readTextFile(join(root, "new.ts")), "n\n");
  });
});

/**
 * Leaves `b.ts` in the middle of a merge: both branches changed it, so the index holds stages 1, 2
 * and 3 for it and no stage 0.
 */
async function conflictOnB(root: string): Promise<void> {
  await git(root, ["checkout", "-q", "-b", "side"]);
  await Deno.writeTextFile(join(root, "b.ts"), "export const b = 'side';\n");
  await git(root, ["commit", "-q", "-am", "side"]);
  await git(root, ["checkout", "-q", "main"]);
  await Deno.writeTextFile(join(root, "b.ts"), "export const b = 'main';\n");
  await git(root, ["commit", "-q", "-am", "main"]);
  // The merge stops with a conflict, which is the state under test, so its exit code is expected.
  const merge = await new Deno.Command("git", { args: ["merge", "side"], cwd: root }).output();
  assertEquals(merge.success, false);
}

Deno.test("done: a thread file in the middle of a merge is refused up front, and the index is untouched", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    await conflictOnB(root);
    const id = await fixture.thread("Resolve it");
    await fixture.run(id, { "b.ts": "export const b = 'resolved';\n", "new.ts": "n\n" });
    const before = await git(root, ["ls-files", "--stage", "--", "b.ts"]);
    assertEquals(before.trim().split("\n").length, 3, "stages 1, 2 and 3");
    const head = await fixture.head();
    const error = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(error.message, "b.ts has an unfinished merge");
    assertStringIncludes(error.message, "Finish or abort the merge");
    assertEquals(await fixture.head(), head);
    assertEquals(await git(root, ["ls-files", "--stage", "--", "b.ts"]), before);
    assertEquals((await git(root, ["status", "--porcelain", "--", "new.ts"])).trim(), "?? new.ts");
  });
});

Deno.test("indexEntries: every stage of a conflicted path is saved and written back exactly, and nothing mixed is left", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    await conflictOnB(root);
    const before = await git(root, ["ls-files", "--stage", "--", "b.ts", "a.ts"]);
    const saved = await readIndexEntries(root, ["b.ts", "a.ts", "new.ts"]);
    assertEquals(saved.get("b.ts")?.length, 3, "a line for each stage");
    assertEquals(saved.get("a.ts")?.length, 1);
    assertEquals(saved.has("new.ts"), false);
    // The path is resolved and staged whole (stage 0), as a stray `git add` would leave it, and a
    // new file is staged; then the saved entries are written back.
    await git(root, ["add", "b.ts"]);
    await Deno.writeTextFile(join(root, "new.ts"), "n\n");
    await git(root, ["add", "new.ts"]);
    assertEquals(
      (await git(root, ["ls-files", "--stage", "--", "b.ts"])).trim().split("\n").length,
      1,
    );
    await writeIndexEntries(root, ["b.ts", "a.ts", "new.ts"], saved);
    assertEquals(await git(root, ["ls-files", "--stage", "--", "b.ts", "a.ts"]), before);
    assertEquals((await git(root, ["ls-files", "--stage", "--", "new.ts"])).trim(), "");
    // A half-restored state is never left: no stage 0 beside stage 3.
    const stages = (await git(root, ["ls-files", "--stage", "--", "b.ts"])).trim().split("\n")
      .map((line) => line.split(/\s+/)[2]);
    assertEquals(stages, ["1", "2", "3"]);
  });
});

Deno.test("done: an owner edit made while the checks run, or right after them, is never committed unchecked", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Edited meanwhile");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "new.ts": "n\n" });
    const head = await fixture.head();
    // An edit made while the checks run: the checks saw the old file.
    const during: CheckRunner = async () => {
      await Deno.writeTextFile(join(root, "a.ts"), "export const a = 'owner during';\n");
      return await PASSING(root, []);
    };
    const first = await assertRejects(() => fixture.actions(during).done(id), ConflictError);
    assertStringIncludes(first.message, "a.ts was edited after the checks");
    assertStringIncludes(first.message, "never checked");
    assertEquals(await fixture.head(), head);
    assertEquals((await git(root, ["diff", "--cached", "--name-only"])).trim(), "");
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 'owner during';\n");
    // An edit made after the checks passed and before the stage, through the seam in that gap.
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 2;\n");
    const gap = async (point: string) => {
      if (point === "checked") {
        await Deno.writeTextFile(join(root, "new.ts"), "owner after\n");
      }
    };
    const second = await assertRejects(
      () => fixture.actions(PASSING, gap).done(id),
      ConflictError,
    );
    assertStringIncludes(second.message, "new.ts was edited after the checks");
    assertEquals(await fixture.head(), head);
    assertEquals((await git(root, ["diff", "--cached", "--name-only"])).trim(), "");
    // With no edit in the gap, the same press commits what was checked.
    await Deno.writeTextFile(join(root, "new.ts"), "n\n");
    await fixture.actions().done(id);
    assertEquals(await committedFiles(root), ["a.ts", "new.ts"]);
  });
});

Deno.test("revert: an owner edit made after the comparison of trees stops the revert and is never taken with it", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Revert window");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "b.ts": "export const b = 2;\n" });
    const gap = async (point: string) => {
      if (point === "compared") {
        await Deno.writeTextFile(join(root, "b.ts"), "export const b = 'owner after';\n");
      }
    };
    const error = await assertRejects(
      () => fixture.actions(PASSING, gap).revert(id),
      ConflictError,
    );
    assertStringIncludes(error.message, "b.ts was edited after the comparison");
    assertStringIncludes(error.message, "lose that edit");
    // Nothing was restored and the edit is where the owner left it.
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 2;\n");
    assertEquals(await Deno.readTextFile(join(root, "b.ts")), "export const b = 'owner after';\n");
    assertEquals((await fixture.actions().summary(id)).state, "ready");
    // Without the edit in the gap the revert goes through.
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 2;\n");
    const result = await fixture.actions().revert(id);
    assertEquals([...result.restored].sort(), ["a.ts", "b.ts"]);
  });
});

/**
 * Installs a git hook with the given script body.
 */
async function installHook(root: string, name: string, body: string): Promise<void> {
  const hook = join(root, ".git", "hooks", name);
  await Deno.writeTextFile(hook, `#!/bin/sh\n${body}\n`);
  await Deno.chmod(hook, 0o755).catch((error: unknown) => {
    // Windows has no file modes; git for Windows runs the hook without one.
    if (!(error instanceof Deno.errors.NotSupported) && Deno.build.os !== "windows") throw error;
  });
}

/**
 * A pre-commit hook that changes a.ts inside the commit being made: `git add` in a hook updates
 * the commit's own index, so the commit holds a file that is not the one that was checked.
 */
const EDIT_INSIDE_COMMIT = "printf 'export const a = 99;\\n' > a.ts\ngit add a.ts";

Deno.test("done: a commit that holds an unchecked file is taken back to its parent, with the files and the staging as they were", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Taken back");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "new.ts": "n\n" });
    await installHook(root, "pre-commit", EDIT_INSIDE_COMMIT);
    const before = await fixture.head();
    const error = await assertRejects(() => fixture.actions().done(id), ConflictError);
    assertStringIncludes(error.message, "a.ts");
    assertStringIncludes(error.message, "no longer the ones that were checked");
    // The commit is gone and HEAD is where it was; the working files are not touched.
    assertEquals(await fixture.head(), before);
    assertEquals(await Deno.readTextFile(join(root, "new.ts")), "n\n");
    assertEquals((await git(root, ["status", "--porcelain", "--", "new.ts"])).trim(), "?? new.ts");
  });
});

Deno.test("done: when HEAD moved in the gap, the person's commit is untouched and the words say the commit is kept", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Branch moves");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    // The gap: the commit is made with an unchecked file, and a commit of the owner's lands on the
    // branch right after it (the seam stands for the owner committing at that moment).
    await installHook(root, "pre-commit", EDIT_INSIDE_COMMIT);
    const before = await fixture.head();
    const gap = async (point: string) => {
      if (point === "committed") {
        await git(root, ["commit", "-q", "--no-verify", "--allow-empty", "-m", "owner"]);
      }
    };
    const error = await assertRejects(
      () => fixture.actions(PASSING, gap).done(id),
      ConflictError,
    );
    assertStringIncludes(
      error.message,
      "a.ts changed after the commit; the commit is kept, check it.",
    );
    // Both commits are still there: this thread's, then the owner's on top; nothing was reset.
    assertEquals((await git(root, ["log", "-2", "--format=%s"])).trim().split("\n")[0], "owner");
    assertEquals((await git(root, ["rev-list", "--count", `${before}..HEAD`])).trim(), "2");
  });
});

Deno.test("done: a root commit is never taken back, it is kept and the words say so", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    // A branch with no history: the thread's commit will be its root commit.
    await git(root, ["checkout", "-q", "--orphan", "solo"]);
    const id = await fixture.thread("Root");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    await installHook(root, "pre-commit", EDIT_INSIDE_COMMIT);
    const error = await assertRejects(() => fixture.actions().done(id), ConflictError);
    assertStringIncludes(
      error.message,
      "a.ts changed after the commit; the commit is kept, check it.",
    );
    assertEquals((await git(root, ["rev-list", "--count", "HEAD"])).trim(), "1");
    assertEquals((await git(root, ["log", "-1", "--format=%P"])).trim(), "");
  });
});

Deno.test("done: nothing to commit, no change, a detached HEAD and an unknown thread are honest refusals", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    // No agent change at all.
    const quiet = await fixture.thread("Nothing happened");
    await assertRejects(() => fixture.actions().done(quiet), NotFoundError, "no change");
    await assertRejects(() => fixture.actions().revert(quiet), NotFoundError, "no change");
    assertEquals((await fixture.actions().summary(quiet)).state, "none");
    // The agent changed a file and the owner put it back by hand.
    const same = await fixture.thread("Same again");
    await fixture.run(same, { "a.ts": "export const a = 5;\n" });
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 1;\n");
    const empty = await assertRejects(() => fixture.actions().done(same), InvalidOperationError);
    assertStringIncludes(empty.message, "Nothing to commit");
    // A detached HEAD would leave the commit on no branch.
    const detached = await fixture.thread("Detached");
    await fixture.run(detached, { "b.ts": "export const b = 5;\n" });
    await git(root, ["checkout", "-q", "--detach"]);
    const before = await fixture.head();
    const refused = await assertRejects(
      () => fixture.actions().done(detached),
      InvalidOperationError,
    );
    assertStringIncludes(refused.message, "detached");
    assertEquals(await fixture.head(), before);
    // An id that is not an item id, and one that names nothing.
    await assertRejects(() => fixture.actions().done("../../etc"), Error);
    await assertRejects(() => fixture.actions().done("fb-zzzzzzzz-aaaaaa"), NotFoundError);
  });
});

Deno.test("done: paths are literal and never reach outside the repository, .git or the store", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    // A file whose name is a glob pattern, beside a file the pattern would match.
    await Deno.writeTextFile(join(root, "[a].ts"), "export const literal = 0;\n");
    await git(root, ["add", "[a].ts"]);
    await git(root, ["commit", "-q", "-m", "literal"]);
    const id = await fixture.thread("Glob names");
    await fixture.run(id, { "[a].ts": "export const literal = 1;\n" });
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 99;\n");
    await fixture.actions().done(id);
    assertEquals(await committedFiles(root), ["[a].ts"]);
    assertEquals((await git(root, ["status", "--porcelain"])).trim(), "M a.ts");
    // A record that names a path outside the repository, or inside .git, is refused whole.
    for (
      const bad of [
        "../outside.txt",
        ".git/config",
        ".feedback/session.json",
        "/etc/passwd",
        "C:/x",
        "-rf",
        "a/../../b",
      ]
    ) {
      assertEquals(isChangePath(bad), false, bad);
      const hostile = await fixture.thread(`Hostile ${bad}`);
      await fixture.changes.record(hostile, {
        before: "a".repeat(40),
        after: "b".repeat(40),
        files: [bad],
        checks: "",
        checksPassed: false,
      });
      await assertRejects(() => fixture.actions().done(hostile), Error);
      await assertRejects(() => fixture.actions().revert(hostile), Error);
    }
    assertEquals((await git(root, ["status", "--porcelain"])).trim(), "M a.ts");
  });
});

Deno.test("done: two presses at once make one commit", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Race");
    await fixture.run(id, { "a.ts": "export const a = 7;\n" });
    const before = await git(fixture.root, ["rev-list", "--count", "HEAD"]);
    const slow: CheckRunner = async () => {
      await new Promise((done) => setTimeout(done, 100));
      return PASSING(fixture.root, []);
    };
    const actions = fixture.actions(slow);
    const results = await Promise.allSettled([actions.done(id), actions.done(id)]);
    assertEquals(results.filter((result) => result.status === "fulfilled").length, 1);
    const failed = results.find((result) => result.status === "rejected");
    assertInstanceOf(failed?.reason, ConflictError);
    assertEquals(
      Number((await git(fixture.root, ["rev-list", "--count", "HEAD"])).trim()),
      Number(before.trim()) + 1,
    );
  });
});

Deno.test("done: a check runner that crashes is not a commit and not a stuck thread", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Crash");
    await fixture.run(id, { "a.ts": "export const a = 8;\n" });
    const before = await fixture.head();
    const broken: CheckRunner = () => Promise.reject(new TypeError("the runner broke"));
    await assertRejects(() => fixture.actions(broken).done(id), TypeError);
    // A server without permission to run programs says so in plain words.
    const forbidden: CheckRunner = () => Promise.reject(new Deno.errors.NotCapable("no run"));
    const refusal = await assertRejects(
      () => fixture.actions(forbidden).done(id),
      InvalidOperationError,
    );
    assertStringIncludes(refusal.message, "page:dev");
    assertEquals(await fixture.head(), before);
    assertEquals((await git(fixture.root, ["diff", "--cached", "--name-only"])).trim(), "");
    // The lock is released: the next press works.
    await fixture.actions().done(id);
  });
});

Deno.test("revert: modified files come back, added files go, and a second revert is refused", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Try this");
    await fixture.run(id, {
      "a.ts": "export const a = 2;\n",
      "new.ts": "export const n = 1;\n",
      "b.ts": null,
    });
    // The owner's unrelated edit is left alone.
    await Deno.writeTextFile(join(root, "other.txt"), "owner edit\n");
    const result = await fixture.actions().revert(id);
    assertEquals(result.restored.toSorted(), ["a.ts", "b.ts", "new.ts"]);
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 1;\n");
    assertEquals(await Deno.readTextFile(join(root, "b.ts")), "export const b = 1;\n");
    await assertRejects(() => Deno.stat(join(root, "new.ts")), Deno.errors.NotFound);
    assertEquals(await Deno.readTextFile(join(root, "other.txt")), "owner edit\n");
    assertEquals((await fixture.actions().summary(id)).state, "reverted");
    const again = await assertRejects(() => fixture.actions().revert(id), InvalidOperationError);
    assertStringIncludes(again.message, "was reverted");
    const done = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(done.message, "was reverted");
  });
});

Deno.test("revert: files the owner edited since are named, and nothing at all is changed", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Two files");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "b.ts": "export const b = 2;\n" });
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 'mine';\n");
    const error = await assertRejects(() => fixture.actions().revert(id), ConflictError);
    assertStringIncludes(error.message, "b.ts");
    assert(!error.message.includes("a.ts"));
    // All or nothing: the untouched file was not restored either.
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 2;\n");
    assertEquals(await Deno.readTextFile(join(root, "b.ts")), "export const b = 'mine';\n");
    assertEquals((await fixture.actions().summary(id)).state, "ready");
    // An edit to a file the thread did not touch does not matter.
    await Deno.writeTextFile(join(root, "b.ts"), "export const b = 2;\n");
    await Deno.writeTextFile(join(root, "other.txt"), "edited\n");
    await fixture.actions().revert(id);
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 1;\n");
  });
});

Deno.test("revert: an edit made between two runs of the thread is the owner's and is named", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Two runs");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 'owner between';\n");
    await fixture.run(id, { "a.ts": "export const a = 3;\n" });
    const error = await assertRejects(() => fixture.actions().revert(id), ConflictError);
    assertStringIncludes(error.message, "a.ts");
    // Two clean runs revert to before the first.
    const clean = await fixture.thread("Two clean runs");
    await fixture.run(clean, { "b.ts": "export const b = 2;\n" });
    await fixture.run(clean, { "b.ts": "export const b = 3;\n", "new.ts": "n\n" });
    await fixture.actions().revert(clean);
    assertEquals(await Deno.readTextFile(join(root, "b.ts")), "export const b = 1;\n");
  });
});

Deno.test("revert: a snapshot git no longer has is a refusal that changes nothing", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Gone");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    // Rewrite the record to name trees that do not exist, as after a git cleanup.
    const path = join(fixture.store.root, "changes", `${id}.json`);
    const record = JSON.parse(await Deno.readTextFile(path));
    record.baseline = "1".repeat(40);
    record.runs = [{ before: "1".repeat(40), after: "2".repeat(40) }];
    await Deno.writeTextFile(path, JSON.stringify(record));
    const error = await assertRejects(() => fixture.actions().revert(id), InvalidOperationError);
    assertStringIncludes(error.message, "snapshot");
    assertEquals(await Deno.readTextFile(join(fixture.root, "a.ts")), "export const a = 2;\n");
  });
});

Deno.test("a new run after Done starts a new record, and the thread can be done again", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Again");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    await fixture.actions().done(id);
    assertEquals((await fixture.changes.view(id)).record?.sequence, 1);
    await fixture.run(id, { "b.ts": "export const b = 2;\n" });
    const view = await fixture.changes.view(id);
    assertEquals(view.state, "ready");
    assertEquals(view.record?.sequence, 2);
    // The new record holds only the new run's file, so Done commits just that.
    assertEquals(view.record?.files, ["b.ts"]);
    await fixture.actions().done(id);
    assertEquals(await committedFiles(fixture.root), ["b.ts"]);
    assertEquals(Number((await git(fixture.root, ["rev-list", "--count", "HEAD"])).trim()), 3);
  });
});

Deno.test("the thread notes what was committed or reverted", async () => {
  await withRepository(async (fixture) => {
    const first = await fixture.thread("Note one");
    await fixture.run(first, { "a.ts": "export const a = 2;\n" });
    const done = await fixture.actions().done(first);
    const second = await fixture.thread("Note two");
    await fixture.run(second, { "b.ts": "export const b = 2;\n" });
    await fixture.actions().revert(second);
    const firstView = await fixture.store.get(first);
    assert(
      firstView.history.some((entry) =>
        entry.kind === "noted" && entry.text.startsWith(`Committed ${done.commit.slice(0, 9)}`)
      ),
    );
    const secondView = await fixture.store.get(second);
    assert(secondView.history.some((entry) => entry.text.startsWith("Reverted: restored 1")));
  });
});

Deno.test("commit text: the title is one clean line and the trailers cannot be forged", () => {
  assertEquals(commitTitle("Fix\nFeedback-Thread: fb-forged", 3), "Fix Feedback-Thread: fb-forged");
  assertEquals(commitTitle("a\u0000b\u001b[31mc\u007f", 1), "a b [31mc");
  assertEquals(commitTitle("   ", 7), "Dev feedback thread 7");
  const message = commitMessage("Title", "fb-abc123-aaaaaa", ["a.ts", "dir/b.ts"], "");
  assertEquals(message.split("\n"), [
    "Title",
    "",
    "Feedback-Thread: fb-abc123-aaaaaa",
    "Feedback-File: a.ts",
    "Feedback-File: dir/b.ts",
    "Feedback-Checks: none run",
    "",
  ]);
});

Deno.test("the change store: openFiles names the files of open records and skips a bad record", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-open-" });
  try {
    const store = new ChangeStore(root);
    assertEquals([...await store.openFiles()], []);
    const trees = ["a", "b"].map((letter) => letter.repeat(40));
    await store.record("fb-abcdef12-0a1b2c", {
      before: trees[0] ?? "",
      after: trees[1] ?? "",
      files: ["x.ts", "dir/y.ts"],
      checks: "",
      checksPassed: true,
    });
    await Deno.writeTextFile(join(root, "changes", "fb-abcdef12-ffffff.json"), "{ not json");
    assertEquals([...await store.openFiles()].sort(), ["dir/y.ts", "x.ts"]);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("the change store: runs extend an open record, hand edits are skipped, bad values refused", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-changes-" });
  try {
    const store = new ChangeStore(root);
    const id = "fb-abcdef12-0a1b2c";
    const trees = ["a", "b", "c"].map((letter) => letter.repeat(40));
    assertEquals((await store.view(id)).state, "none");
    await store.record(id, {
      before: trees[0] ?? "",
      after: trees[1] ?? "",
      files: ["x.ts"],
      checks: "c",
      checksPassed: true,
    });
    const extended = await store.record(id, {
      before: trees[1] ?? "",
      after: trees[2] ?? "",
      files: ["y.ts", "x.ts"],
      checks: "d",
      checksPassed: false,
    });
    assertEquals(extended.baseline, trees[0]);
    assertEquals(extended.files, ["x.ts", "y.ts"]);
    assertEquals(extended.runs.length, 2);
    assertEquals(extended.sequence, 1);
    // A tree name that is not hex, and a record for another id, are refused.
    await assertRejects(
      () =>
        store.record(id, {
          before: "not a tree",
          after: trees[2] ?? "",
          files: [],
          checks: "",
          checksPassed: true,
        }),
      Error,
    );
    // A hand-edited or half-written file is skipped as if it were not there.
    await Deno.writeTextFile(join(root, "changes", `${id}.json`), "{ not json");
    assertEquals((await store.view(id)).state, "none");
    await Deno.writeTextFile(
      join(root, "changes", `${id}.json`),
      JSON.stringify({ ...extended, id: "fb-abcdef12-ffffff" }),
    );
    assertEquals((await store.view(id)).state, "none");
    // Prototype names in a record's values do nothing.
    const hostile = await store.record(id, {
      before: trees[0] ?? "",
      after: trees[1] ?? "",
      files: ["__proto__", "constructor"],
      checks: "",
      checksPassed: true,
    });
    assertEquals(hostile.files, ["__proto__", "constructor"]);
    assertEquals(Object.hasOwn({}, "files"), false);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("git runs with literal paths and answers plain words when it cannot start", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-git-" });
  try {
    await git(root, ["init", "-q"]);
    const status = await runGit(root, ["status", "--porcelain", "--", "*.ts"]);
    assertEquals(status.code, 0);
    await assertRejects(
      () => runGit(join(root, "missing-folder"), ["status"]),
      Error,
    );
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("done and revert wait while the agent runs on the thread, and a dead run's mark expires", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Running");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    await fixture.changes.markRunning(id);
    assertEquals((await fixture.actions().summary(id)).running, true);
    const done = await assertRejects(() => fixture.actions().done(id), InvalidOperationError);
    assertStringIncludes(done.message, "still working");
    const revert = await assertRejects(() => fixture.actions().revert(id), InvalidOperationError);
    assertStringIncludes(revert.message, "still working");
    assertEquals(await Deno.readTextFile(join(fixture.root, "a.ts")), "export const a = 2;\n");
    await fixture.changes.clearRunning(id);
    assertEquals((await fixture.actions().summary(id)).running, false);
    // A mark a dead loop left behind stops counting after its time, and a new loop clears all.
    const later = new ChangeStore(fixture.store.root, () => new Date(Date.now() + 31 * 60_000));
    await fixture.changes.markRunning(id);
    assertEquals(await later.isRunning(id), false);
    assertEquals(await fixture.changes.isRunning(id), true);
    await fixture.changes.clearAllRunning();
    assertEquals(await fixture.changes.isRunning(id), false);
    await fixture.actions().done(id);
  });
});

Deno.test("done refuses when the agent changes the thread while the checks run", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Race with the agent");
    await fixture.run(id, { "a.ts": "export const a = 2;\n" });
    const before = await fixture.head();
    // While the checks run, the agent finishes another run on the same thread.
    const interrupted: CheckRunner = async () => {
      await fixture.run(id, { "b.ts": "export const b = 2;\n" });
      return await PASSING(fixture.root, []);
    };
    const error = await assertRejects(() => fixture.actions(interrupted).done(id), ConflictError);
    assertStringIncludes(error.message, "while the checks ran");
    assertEquals(await fixture.head(), before);
    assertEquals((await git(fixture.root, ["diff", "--cached", "--name-only"])).trim(), "");
    // The thread is still ready and now holds both files.
    const summary = await fixture.actions().summary(id);
    assertEquals(summary.state, "ready");
    assertEquals(summary.files, ["a.ts", "b.ts"]);
    await fixture.actions().done(id);
    assertEquals(await committedFiles(fixture.root), ["a.ts", "b.ts"]);
  });
});

Deno.test("revert can be retried after it stopped halfway, and ignores files already put back", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Halfway");
    await fixture.run(id, { "a.ts": "export const a = 2;\n", "b.ts": "export const b = 2;\n" });
    // A first attempt restored a.ts and then failed on b.ts.
    await git(root, ["checkout", "--", "a.ts"]);
    const result = await fixture.actions().revert(id);
    assertEquals(result.restored, ["b.ts"]);
    assertEquals(await Deno.readTextFile(join(root, "b.ts")), "export const b = 1;\n");
    assertEquals((await fixture.actions().summary(id)).state, "reverted");
  });
});

Deno.test("paths that Windows or git would read as another are refused, and ordinary dot names are kept", () => {
  // Each of these would name the repository's own folders, a stream, a short name or a control
  // character if a system read it the way Windows or git does.
  for (
    const bad of [
      ".GIT/hooks/pre-commit",
      "sub/.git/config",
      ".git./config",
      ".git /config",
      "a.ts::$DATA",
      ".git::$INDEX_ALLOCATION",
      "GIT~1/config",
      "FEEDB~1/session.json",
      ".feedback./session.json",
      "dir\\a.ts",
      "a/./b.ts",
      "a/b.ts.",
      "a/b.ts ",
      "a\u0007b.ts",
      "a\nb.ts",
    ]
  ) {
    assertEquals(isChangePath(bad), false, JSON.stringify(bad));
  }
  for (const good of [".gitignore", ".github/workflows/a.yml", "a~1.ts", "dir/[a].ts", "ü/é.ts"]) {
    assertEquals(isChangePath(good), true, good);
  }
});

Deno.test("done leaves a staged rename staged, and hooks do not see a pathspec setting", async () => {
  await withRepository(async (fixture) => {
    const { root } = fixture;
    const id = await fixture.thread("Beside a rename");
    await fixture.run(id, { "a.ts": "export const a = 4;\n" });
    await git(root, ["mv", "other.txt", "moved.txt"]);
    const hook = join(root, ".git", "hooks", "pre-commit");
    await Deno.writeTextFile(
      hook,
      '#!/bin/sh\necho "${GIT_LITERAL_PATHSPECS-unset}" > .git/hookenv.txt\nexit 0\n',
      // Git runs a hook only when its file is executable; Windows ignores the mode.
      { mode: 0o755 },
    );
    await fixture.actions().done(id);
    assertEquals(await committedFiles(root), ["a.ts"]);
    assertEquals(
      (await git(root, ["diff", "--cached", "--name-status"])).trim().replace(/\s+/g, " "),
      "R100 other.txt moved.txt",
    );
    assertEquals((await Deno.readTextFile(join(root, ".git", "hookenv.txt"))).trim(), "unset");
  });
});

Deno.test("done still commits when the outcome cannot be saved, and says so in the thread", async () => {
  await withRepository(async (fixture) => {
    const id = await fixture.thread("Outcome lost");
    await fixture.run(id, { "a.ts": "export const a = 6;\n" });
    // A file where the outcomes folder should be makes writing an outcome fail.
    await Deno.writeTextFile(join(fixture.store.root, "outcomes"), "in the way");
    const result = await fixture.actions().done(id);
    assertEquals(await committedFiles(fixture.root), ["a.ts"]);
    assertEquals(result.commit, await fixture.head());
    const view = await fixture.store.get(id);
    assert(view.history.some((entry) => entry.text.includes("could not save")));
  });
});

Deno.test("jsonNames: a missing folder, and a path below a file, each hold no names", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-names-" });
  try {
    await Deno.writeTextFile(join(root, "file"), "not a folder");
    await Deno.writeTextFile(join(root, "kept.json"), "{}");
    assertEquals(await jsonNames(join(root, "missing")), []);
    assertEquals(await jsonNames(join(root, "file", "below")), []);
    assertEquals(await jsonNames(root), ["kept.json"]);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("git: a command that quits early is a result, and one that runs too long is a typed refusal", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-git-" });
  try {
    await git(root, ["init", "-q"]);
    const early = await runGit(root, ["--no-such-flag"], { input: "x".repeat(2_000_000) });
    assert(early.code !== 0);
    await assertRejects(
      () => runGit(root, ["-c", "alias.slow=!sleep 2", "slow"], { timeoutMs: 300 }),
      TimeoutError,
      "too long",
    );
    // What git started (the alias's shell and its sleep) is not git and goes on for a moment; the
    // folder is let go when they end, so the removal tries again for a bounded time.
  } finally {
    await removeWithRetry(root);
  }
});

/**
 * Starts `run` with every process it starts through `Deno.Command` watched, and hands it a
 * function that says whether the first of them has ended yet.
 */
async function watchingFirstProcess<Result>(
  run: (firstEnded: () => boolean) => Promise<Result>,
): Promise<Result> {
  const original = Deno.Command.prototype.spawn;
  let ended = false;
  let watched = false;
  const watching = function (this: Deno.Command): Deno.ChildProcess {
    const child = original.call(this);
    if (!watched) {
      watched = true;
      child.status.then(() => ended = true, () => ended = true);
    }
    return child;
  };
  Reflect.set(Deno.Command.prototype, "spawn", watching);
  try {
    return await run(() => ended);
  } finally {
    Reflect.set(Deno.Command.prototype, "spawn", original);
  }
}

Deno.test("git: a run that is too long is refused once git itself has ended, so its folder is let go (#4008)", async () => {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-git-" });
  try {
    await git(root, ["init", "-q"]);
    await watchingFirstProcess(async (firstEnded) => {
      let refusal: unknown = null;
      try {
        await runGit(root, ["-c", "alias.slow=!sleep 2", "slow"], { timeoutMs: 300 });
      } catch (error) {
        refusal = error;
      }
      // Read as the refusal reaches the caller: git is still running then if it was not waited for.
      assertInstanceOf(refusal, TimeoutError);
      assert(firstEnded(), "the refusal was told while git was still running");
    });
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("done and revert: a file another thread holds is refused, naming that thread", async () => {
  await withRepository(async (fixture) => {
    const { root, store, changes } = fixture;
    const mine = await fixture.thread("first request");
    const other = await fixture.thread("second request");
    await fixture.run(mine, { "a.ts": "export const a = 2;\n" });
    const leaseFile = join(store.root, "leases.json");
    const actions = new ChangeActions({
      repositoryRoot: root,
      changes,
      threads: store,
      checks: PASSING,
      leaseFile,
    });
    // The other thread holds a.ts right now.
    const held = { version: 1, leases: [{ key: "a.ts", holder: other, waiting: [] }], refused: [] };
    await Deno.writeTextFile(leaseFile, JSON.stringify(held));
    const number = (await store.get(other)).number;
    for (const action of [() => actions.done(mine), () => actions.revert(mine)]) {
      await assertRejects(action, Error, `thread ${number} is changing a.ts right now`);
    }
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 2;\n");
    // A lease file that cannot be read as one refuses nothing: Done goes ahead.
    await Deno.writeTextFile(leaseFile, "{ not json");
    assertEquals((await actions.done(mine)).files, ["a.ts"]);
  });
});

Deno.test("revert: a file another open change also lists is refused, naming that thread, and nothing is touched", async () => {
  await withRepository(async (fixture) => {
    const { root, store, changes } = fixture;
    const first = await fixture.thread("first request");
    const second = await fixture.thread("second request");
    // Both threads started from the original file; the second's edit sits on the first's.
    const original = await snapshotTree(root);
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 2;\n");
    const afterFirst = await snapshotTree(root);
    await changes.record(first, {
      before: original,
      after: afterFirst,
      files: ["a.ts"],
      checks: "",
      checksPassed: true,
    });
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 3;\n");
    await changes.record(second, {
      before: original,
      after: await snapshotTree(root),
      files: ["a.ts"],
      checks: "",
      checksPassed: true,
    });
    const actions = new ChangeActions({
      repositoryRoot: root,
      changes,
      threads: store,
      checks: PASSING,
    });
    const numbers = [(await store.get(first)).number, (await store.get(second)).number];
    await assertRejects(
      () => actions.revert(second),
      Error,
      `thread ${numbers[0]} also changed a.ts`,
    );
    await assertRejects(
      () => actions.revert(first),
      Error,
      `thread ${numbers[1]} also changed a.ts`,
    );
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 3;\n");
  });
});

Deno.test("revert: the newer of two changes on one file can be reverted and keeps the older one's edit, while the older is refused", async () => {
  await withRepository(async (fixture) => {
    const { root, store, changes } = fixture;
    const first = await fixture.thread("first request");
    const second = await fixture.thread("second request");
    const original = await snapshotTree(root);
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 2;\n");
    const afterFirst = await snapshotTree(root);
    await changes.record(first, {
      before: original,
      after: afterFirst,
      files: ["a.ts"],
      checks: "",
      checksPassed: true,
    });
    // The second pick started from what the first left, as a second pick on one element does.
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 3;\n");
    await changes.record(second, {
      before: afterFirst,
      after: await snapshotTree(root),
      files: ["a.ts"],
      checks: "",
      checksPassed: true,
    });
    const actions = new ChangeActions({
      repositoryRoot: root,
      changes,
      threads: store,
      checks: PASSING,
    });
    const secondNumber = (await store.get(second)).number;
    // The older change would take the newer one's edit with it: still refused, naming the newer.
    await assertRejects(
      () => actions.revert(first),
      Error,
      `thread ${secondNumber} also changed a.ts`,
    );
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 3;\n");
    // The newer one goes back to where it started, which is the older one's edit.
    assertEquals((await actions.revert(second)).restored, ["a.ts"]);
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 2;\n");
    // With the newer one gone, the older one can be reverted too.
    assertEquals((await actions.revert(first)).restored, ["a.ts"]);
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 1;\n");
  });
});
