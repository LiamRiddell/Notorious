/**
 * Thread documents survive a vault worker that ends before saving (#829, ADR-0032): a thread
 * decision, a recorded thread and a posted message kept inside the half-second save pause are
 * read back from the crash journal by the next worker on the same vault and journal, and saved;
 * a save clears the journal; the board journal's pruning leaves the thread journals alone; a
 * journal from another thread or one that is damaged never stops a thread opening; a journal
 * that cannot be written shows in the vault's health; and thousands of quick posts with a
 * worker ending in the middle lose none and duplicate none.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import type { ThreadRecord } from "@notorious/model";
import type { ThreadMessageView } from "@notorious/protocol";
import {
  JOURNAL_SUFFIX,
  newId,
  THREAD_INDEX_JOURNAL,
  THREAD_JOURNAL_FOLDER,
  threadFolder,
  ThreadJournal,
  THREADS_FOLDER,
  VaultService,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The paths of one test: the vault folder and its journal folder in the app data folder.
 */
interface Paths {
  readonly folder: string;
  readonly journal: string;
  /**
   * The folder of the thread journals inside the journal folder.
   */
  readonly threads: string;
}

/**
 * A fresh vault folder and journal folder, removed after `run`.
 */
async function withPaths(run: (paths: Paths) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-thread-crash-" }));
  const journal = join(root, "app data", "journal", "vault");
  try {
    await run({
      folder: join(root, "vault"),
      journal,
      threads: join(journal, THREAD_JOURNAL_FOLDER),
    });
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * A record of `thread` changing the board at `at`, by the planner.
 */
function record(thread: string, at: number): ThreadRecord {
  return { thread, board: BOARD, at, author: { kind: "agent", name: "Planner" } };
}

/**
 * A message numbered `index`, by the planner.
 */
function message(index: number, text = `Message ${index}`): ThreadMessageView {
  const id = `01JB8Q${String(index).padStart(20, "0")}`;
  return { id, author: { kind: "agent", name: "Planner" }, at: index, kind: "message", text };
}

/**
 * The chunks this device's `replica` wrote in a document folder of the vault.
 */
function chunksOf(folder: string, document: string, replica: string): string[] {
  try {
    return [...Deno.readDirSync(join(folder, document, "changes", replica))].map((entry) =>
      entry.name
    );
  } catch {
    return [];
  }
}

/**
 * A vault worker that ends before its save: the vault as it was left, and a second worker
 * started on the same folder and journal, as a restart after a crash would. The first is closed
 * once `run` has read what the second found, so its timers stop.
 */
async function afterCrash(
  paths: Paths,
  keep: (vault: VaultService, replica: string) => Promise<void>,
  run: (vault: VaultService) => Promise<void>,
): Promise<void> {
  const replica = newId();
  const first = await VaultService.start(paths.folder, replica, true, paths.journal);
  try {
    await keep(first, replica);
    const second = await VaultService.start(paths.folder, newId(), false, paths.journal);
    try {
      await run(second);
    } finally {
      await second.close();
    }
  } finally {
    await first.close().catch(() => {});
  }
}

Deno.test("thread crash: a decision kept just before the worker ends is read back and saved", async () => {
  await withPaths(async (paths) => {
    await afterCrash(paths, async (vault, replica) => {
      await vault.recordThreads([record("t-planner", 1)]);
      await vault.flush(BOARD).catch(() => {});
      await vault.decideThread("t-planner", "discarded", 5);
      // Only the journal holds the decision: the index has no chunk of this device yet.
      assertEquals(chunksOf(paths.folder, THREADS_FOLDER, replica), []);
      const kept = await new ThreadJournal(paths.threads).read(THREAD_INDEX_JOURNAL);
      assertEquals(kept.length, 1);
    }, async (vault) => {
      const thread = await vault.getThread("t-planner");
      assertEquals(thread?.state, "discarded");
      assertEquals(thread?.boards, [BOARD]);
      // The next save holds the decision, and the journal is cleared.
      await vault.close();
      assertEquals(await new ThreadJournal(paths.threads).read(THREAD_INDEX_JOURNAL), []);
    });
    const again = await VaultService.start(paths.folder, newId(), false, paths.journal);
    assertEquals((await again.getThread("t-planner"))?.state, "discarded");
    await again.close();
  });
});

Deno.test("thread crash: a recorded thread kept just before the worker ends is read back", async () => {
  await withPaths(async (paths) => {
    await afterCrash(paths, async (vault) => {
      await vault.recordThreads([record("t1", 1), record("t2", 2)]);
      await vault.recordThreads([record("t3", 3)]);
    }, async (vault) => {
      const listed = await vault.listThreads(null);
      assertEquals(listed.map((thread) => thread.id), ["t3", "t2", "t1"]);
    });
  });
});

Deno.test("thread crash: a message posted just before the worker ends is read back, once", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    await afterCrash(paths, async (vault, replica) => {
      await vault.postMessage(thread, message(1));
      await vault.postMessage(thread, message(2));
      assertEquals(chunksOf(paths.folder, threadFolder(thread), replica), []);
    }, async (vault) => {
      const page = await vault.readMessages(thread, null, 50);
      assertEquals(page.messages, [message(1), message(2)]);
      await vault.postMessage(thread, message(3));
      assertEquals((await vault.readMessages(thread, null, 50)).messages.length, 3);
    });
  });
});

Deno.test("thread crash: a save clears each thread journal, and only then", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    try {
      await vault.recordThreads([record("t1", 1)]);
      await vault.postMessage(thread, message(1));
      const names = [...Deno.readDirSync(paths.threads)].map((entry) => entry.name).sort();
      assertEquals(names, [`${thread}${JOURNAL_SUFFIX}`, `index${JOURNAL_SUFFIX}`].sort());
    } finally {
      await vault.close();
    }
    assertEquals([...Deno.readDirSync(paths.threads)], []);
  });
});

Deno.test("thread crash: the board journal's pruning leaves the thread journals alone", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    await afterCrash(paths, async (vault) => {
      await vault.postMessage(thread, message(1));
      await vault.decideThread("t1", "accepted", 3);
      // A stray file beside the thread journals is not one, and is never read.
      await Deno.writeTextFile(join(paths.threads, "stray.txt"), "not a journal");
    }, async (vault) => {
      // Starting the second worker pruned the board journals; the thread journals stay.
      assertEquals((await vault.readMessages(thread, null, 10)).messages, [message(1)]);
      assertEquals((await vault.getThread("t1"))?.state, "accepted");
    });
  });
});

Deno.test("thread crash: a journal damaged or from another thread never stops a thread opening", async () => {
  await withPaths(async (paths) => {
    const [thread, other] = [newId(), newId()];
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    await vault.postMessage(thread, message(1));
    await vault.postMessage(other, message(2));
    await vault.recordThreads([record("t1", 1)]);
    await vault.close();
    // Another thread's messages under this thread's name, and garbage for the index.
    const journal = new ThreadJournal(paths.threads);
    await journal.write(other, () => new TextEncoder().encode("<script>alert(1)</script>"));
    const otherVault = await VaultService.start(paths.folder, newId(), false, null);
    await otherVault.postMessage(other, message(3));
    await otherVault.close();
    await Deno.mkdir(paths.threads, { recursive: true });
    await Deno.writeFile(join(paths.threads, `${thread}${JOURNAL_SUFFIX}`), new Uint8Array(0));
    await Deno.copyFile(
      join(paths.threads, `${other}${JOURNAL_SUFFIX}`),
      join(paths.threads, `${thread}${JOURNAL_SUFFIX}`),
    );
    const again = await VaultService.start(paths.folder, newId(), false, paths.journal);
    try {
      assertEquals((await again.readMessages(thread, null, 10)).messages, [message(1)]);
      assertEquals((await again.listThreads(null)).map((each) => each.id), ["t1"]);
      assertEquals(again.health().saveProblem, null);
    } finally {
      await again.close();
    }
  });
});

Deno.test("thread crash: a thread journal that cannot be written shows in the vault's health", async () => {
  await withPaths(async (paths) => {
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    try {
      // A file where the thread journals' folder should be refuses every write, as a full disk
      // would; the board journals' folder beside it is fine. It is put there once the worker
      // started, since starting prunes the files in the board journals' folder.
      await Deno.mkdir(paths.journal, { recursive: true });
      await Deno.writeTextFile(paths.threads, "in the way");
      // The message is still kept and saved; only its protection before the save is missing.
      assertEquals(await vault.postMessage(newId(), message(1)), message(1));
      const problem = vault.health().saveProblem;
      assert(problem?.startsWith("the crash journal could not be written"), String(problem));
      await Deno.remove(paths.threads);
      await vault.decideThread("t1", "accepted", 2);
      assertEquals(vault.health().saveProblem, null);
    } finally {
      await vault.close();
    }
  });
});

Deno.test("thread crash: hostile thread names are refused before any journal is written", async () => {
  await withPaths(async (paths) => {
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    try {
      await expectPrototypeUntouched(async () => {
        for (const word of PROTOTYPE_WORDS) {
          await assertRejects(() => vault.postMessage(word, message(1)));
          await assertRejects(() => vault.readMessages(word, null, 10));
        }
        // A thread index entry may be named by a prototype word; its journal is the index's.
        await vault.decideThread("constructor", "accepted", 1);
        await vault.recordThreads([record("__proto__", 2)]);
      });
      const names = [...Deno.readDirSync(paths.threads)].map((entry) => entry.name);
      assertEquals(names, [`${THREAD_INDEX_JOURNAL}${JOURNAL_SUFFIX}`]);
    } finally {
      await vault.close();
    }
    const again = await VaultService.start(paths.folder, newId(), false, paths.journal);
    assertEquals((await again.listThreads(null)).map((each) => each.id).sort(), [
      "__proto__",
      "constructor",
    ]);
    await again.close();
  });
});

Deno.test("thread crash: thousands of quick posts with the worker ending in the middle lose none", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    const total = 3000;
    const replica = newId();
    const first = await VaultService.start(paths.folder, replica, true, paths.journal);
    const posts: Promise<ThreadMessageView>[] = [];
    for (let index = 1; index <= total / 2; index++) {
      posts.push(first.postMessage(thread, message(index)));
    }
    // Every post answered by the first worker, some saved and the rest only journaled.
    const answered = await Promise.all(posts);
    const second = await VaultService.start(paths.folder, newId(), false, paths.journal);
    try {
      for (let index = total / 2 + 1; index <= total; index++) {
        answered.push(await second.postMessage(thread, message(index)));
      }
      const read: string[] = [];
      let before: string | null = null;
      for (let pages = 0; pages < total; pages++) {
        const page = await second.readMessages(thread, before, 200);
        read.unshift(...page.messages.map((each) => each.id));
        before = page.messages[0]?.id ?? null;
        if (!page.more) break;
      }
      assertEquals(read.length, total, "none lost");
      assertEquals(new Set(read).size, total, "none duplicated");
      assertEquals(read, answered.map((each) => each.id));
    } finally {
      await second.close();
      await first.close().catch(() => {});
    }
  });
});
