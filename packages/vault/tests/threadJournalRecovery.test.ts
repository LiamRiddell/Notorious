/**
 * Thread documents survive a vault worker that ends before saving (#829, ADR-0032): a thread
 * decision, a recorded thread and a posted message kept inside the half-second save pause are
 * read back from the crash journal by the next worker on the same vault and journal, and saved;
 * a save clears the journal; the board journal's pruning leaves the thread journals alone; a
 * journal from another thread or one that is damaged never stops a thread opening; a journal
 * that cannot be written shows in the vault's health, and what is told kept meanwhile is in a chunk
 * already; a record from a newer build hides nothing told kept after it; and thousands of quick
 * posts with a worker ending in the middle lose none and duplicate none.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import {
  type CrdtDocument,
  migrateThreadIndex,
  migrateThreadMessages,
  THREAD_INDEX_MIGRATIONS,
  THREAD_INDEX_SCHEMA,
  THREAD_MESSAGES_MIGRATIONS,
  THREAD_MESSAGES_SCHEMA,
  type ThreadRecord,
} from "@notorious/model";
import type { ThreadMessageView } from "@notorious/protocol";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { withHeldChunks } from "./heldChunkKit.ts";
import {
  DocumentStore,
  JOURNAL_SUFFIX,
  LocalFolderStorage,
  newId,
  THREAD_INDEX_JOURNAL,
  THREAD_JOURNAL_FOLDER,
  threadFolder,
  ThreadJournal,
  THREADS_FOLDER,
  VaultService,
  WRITING_SUFFIX,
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
 * How many chunks of a thread's messages are in the vault, whichever device wrote them.
 */
function chunkCount(folder: string, thread: string): number {
  try {
    const changes = join(folder, threadFolder(thread), "changes");
    return [...Deno.readDirSync(changes)].flatMap(({ name }) =>
      [...Deno.readDirSync(join(changes, name))].filter((chunk) => chunk.name.endsWith(".chg"))
    ).length;
  } catch (error) {
    return fallbackWhenExpected(error, 0, Deno.errors.NotFound);
  }
}

/**
 * A step a newer build would add to a document.
 */
const FUTURE = { from: 0, describe: "a step of a newer build", apply: () => {} };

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
      // What a crash left of one being written goes at the start.
      await Deno.writeTextFile(join(paths.threads, `one${WRITING_SUFFIX}`), "half of a journal");
    }, async (vault) => {
      const names = [...Deno.readDirSync(paths.threads)].map((entry) => entry.name);
      assert(!names.some((name) => name.endsWith(WRITING_SUFFIX)), names.join(", "));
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
      const thread = newId();
      // A new vault writes its asset registry behind the answer; the chunk held is the message's.
      await vault.assets();
      await withHeldChunks(async ({ reached, letGo }) => {
        let answered = false;
        const posted = vault.postMessage(thread, message(1)).finally(() => (answered = true));
        await reached;
        // The journal can't protect the message, so it is not told kept before its chunk is there.
        const problem = vault.health().saveProblem;
        assert(problem?.startsWith("the crash journal could not be written"), String(problem));
        assertEquals([answered, chunkCount(paths.folder, thread)], [false, 0]);
        letGo();
        assertEquals(await posted, message(1));
        assertEquals(chunkCount(paths.folder, thread), 1);
      });
      await Deno.remove(paths.threads);
      await vault.decideThread("t1", "accepted", 2);
      assertEquals(vault.health().saveProblem, null);
    } finally {
      await vault.close();
    }
  });
});

for (const how of ["a file in place of its folder", "a full disk"]) {
  Deno.test(`thread crash: with ${how}, the health still says so once each message is saved (#4524)`, async () => {
    await withPaths(async (paths) => {
      const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
      const { writeFile } = Deno;
      try {
        await vault.assets();
        if (how === "a full disk") {
          Deno.writeFile = (path, data, options) =>
            /threads[\\/].*\.writing$/.test(String(path))
              ? Promise.reject(new Deno.errors.PermissionDenied("no space left"))
              : writeFile(path, data, options);
        } else {
          await Deno.mkdir(paths.journal, { recursive: true });
          await Deno.writeTextFile(paths.threads, "in the way");
        }
        const thread = newId();
        for (const index of [1, 2, 3]) {
          await vault.postMessage(thread, message(index));
          // Its save is done and has emptied the journal, which was never there.
          assertEquals(chunkCount(paths.folder, thread), index);
          const health = await vault.check();
          const problem = health.saveProblem;
          assert(problem?.startsWith("the crash journal could not be written"), String(problem));
          assertEquals(health.journalUnread, undefined);
        }
        // Once the disk takes a journal again, the next message ends it.
        Deno.writeFile = writeFile;
        if (how !== "a full disk") await Deno.remove(paths.threads);
        await vault.postMessage(thread, message(4));
        assertEquals((await vault.check()).saveProblem, null);
      } finally {
        Deno.writeFile = writeFile;
        await vault.close();
      }
    });
  });
}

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

/**
 * Copies a folder with everything in it.
 */
async function copyFolder(from: string, to: string): Promise<void> {
  await Deno.mkdir(to, { recursive: true });
  for await (const entry of Deno.readDir(from)) {
    const [source, target] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory) await copyFolder(source, target);
    else await Deno.copyFile(source, target);
  }
}

/**
 * A copy of `paths` as a crash right after `message(0)` was posted to `thread` leaves them: the
 * message in the thread's journal alone, and in the index's the decision on `t-decided`, if one was
 * made.
 */
async function crashedThread(
  paths: Paths,
  thread: string,
  decided?: "accepted",
): Promise<Paths> {
  const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
  const crashed = join(paths.folder, "..", "crashed");
  const [folder, journal] = [join(crashed, "vault"), join(crashed, "journal")];
  try {
    // A new vault writes its asset registry behind the answer (ADR-0434 §19): the copy waits for it,
    // or a file could be renamed between its listing and its copy.
    await vault.assets();
    // No save lands before the copy is made, however slow the machine is.
    await withHeldChunks(async () => {
      if (decided !== undefined) await vault.decideThread("t-decided", decided, 3);
      await vault.postMessage(thread, message(0));
      await copyFolder(paths.folder, folder);
      await copyFolder(paths.journal, journal);
    });
  } finally {
    await vault.close();
  }
  return { folder, journal, threads: join(journal, THREAD_JOURNAL_FOLDER) };
}

Deno.test("thread crash: a journal another program holds as the thread opens keeps its message (#4342)", async () => {
  // The other program lets go before the next message, or only after the worker is closed.
  for (const letsGo of ["soon", "late"]) {
    await withPaths(async (paths) => {
      const thread = newId();
      const crashed = await crashedThread(paths, thread);
      const { readFile } = Deno;
      let held = true;
      const restoreLog = routeErrorLog(() => {});
      Deno.readFile = (path, options) =>
        held && String(path).endsWith(JOURNAL_SUFFIX)
          ? Promise.reject(new Deno.errors.PermissionDenied("in use"))
          : readFile(path, options);
      try {
        const vault = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
        assertEquals(
          (await vault.readMessages(thread, null, 10)).messages,
          [],
          "opened without it",
        );
        const { journalUnread, saveProblem } = vault.health();
        assertEquals([journalUnread, saveProblem], [true, null], "and the person is told");
        held = letsGo === "late";
        await vault.postMessage(thread, message(1));
        assertEquals(vault.health().saveProblem, null, "no save failed");
        // Closing saves the second message, and must not take the first one's journal with it.
        await vault.close();
      } finally {
        Deno.readFile = readFile;
        restoreLog();
      }
      const again = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
      try {
        const { messages } = await again.readMessages(thread, null, 10);
        assertEquals(messages.map((one) => one.text), ["Message 0", "Message 1"], letsGo);
      } finally {
        await again.close();
      }
      assertEquals(
        await new ThreadJournal(crashed.threads).read(thread),
        [],
        "and is then cleared",
      );
    });
  }
});

Deno.test("thread crash: what is told kept while the journal is held is in a chunk already (#4342)", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    const crashed = await crashedThread(paths, thread, "accepted");
    const { readFile } = Deno;
    const restoreLog = routeErrorLog(() => {});
    Deno.readFile = (path, options) =>
      String(path).endsWith(JOURNAL_SUFFIX)
        ? Promise.reject(new Deno.errors.PermissionDenied("in use"))
        : readFile(path, options);
    const vault = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
    // What a fresh start finds in a copy of the files made the moment each one is answered.
    const left: Awaited<ReturnType<typeof whatIsLeft>>[] = [];
    const look = async () => {
      const files = join(paths.folder, "..", `answered-${left.length}`);
      await copyFolder(crashed.journal, join(files, "journal"));
      await copyFolder(crashed.folder, join(files, "vault"));
      const held = Deno.readFile;
      Deno.readFile = readFile;
      left.push(await whatIsLeft(files, thread));
      Deno.readFile = held;
    };
    try {
      // Many at once share the work, and each is answered.
      const posts = [1, 2, 3].map((index) => vault.postMessage(thread, message(index)));
      assertEquals(await Promise.all(posts), [message(1), message(2), message(3)]);
      await look();
      assertEquals(left[0]?.messages, ["Message 0", "Message 1", "Message 2", "Message 3"]);
      await vault.recordThreads([record("t-new", 5)]);
      await look();
      assertEquals(left[1]?.recorded, "t-new");
      await vault.decideThread("t-decided", "discarded", 6);
      await look();
      assertEquals(left[2]?.decided, "discarded");
      const { journalUnread, saveProblem } = vault.health();
      assertEquals([journalUnread, saveProblem], [true, null]);
    } finally {
      Deno.readFile = readFile;
      restoreLog();
      await vault.close();
    }
  });
});

Deno.test("thread crash: adversarial: a disk that takes neither the journal nor a chunk says so, and tries again", async () => {
  await withPaths(async (paths) => {
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    const thread = newId();
    const { open, writeFile } = Deno;
    const full = () => Promise.reject(new Deno.errors.PermissionDenied("no space left"));
    await vault.assets();
    await vault.postMessage(thread, message(1));
    await vault.close();
    const again = await VaultService.start(paths.folder, newId(), false, paths.journal);
    try {
      await again.readMessages(thread, null, 10);
      Deno.writeFile = full;
      Deno.open = (path, options) =>
        /\.chg\..*\.part$/.test(String(path)) ? full() : open(path, options);
      // Answered, since it is in memory and shown; what is wrong is in the health, by name.
      assertEquals(await again.postMessage(thread, message(2)), message(2));
      assert(again.health().saveProblem !== null, "the person is told that nothing holds it");
      Deno.writeFile = writeFile;
      Deno.open = open;
      await again.postMessage(thread, message(3));
      await again.close();
    } finally {
      Deno.writeFile = writeFile;
      Deno.open = open;
    }
    const last = await VaultService.start(paths.folder, newId(), false, paths.journal);
    const { messages } = await last.readMessages(thread, null, 10);
    assertEquals(messages.map((one) => one.text), ["Message 1", "Message 2", "Message 3"]);
    await last.close();
  });
});

Deno.test("thread crash: adversarial: a record from a newer build hides nothing told kept after it (#4342)", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    const vault = await VaultService.start(paths.folder, newId(), true, paths.journal);
    await vault.postMessage(thread, message(1));
    await vault.recordThreads([record("t1", 1)]);
    await vault.close();
    // A newer build left a change this one can't read either document with, then it was put back.
    const leave = async (name: string, folder: string, raise: (document: CrdtDocument) => void) => {
      const storage = await LocalFolderStorage.open(paths.folder);
      const { document } = await DocumentStore.open(storage, folder, newId());
      const before = document.version();
      raise(document);
      await new ThreadJournal(paths.threads).write(name, () => document.exportSince(before));
    };
    await leave(thread, threadFolder(thread), (document) => {
      const steps = [...THREAD_MESSAGES_MIGRATIONS, { ...FUTURE, from: THREAD_MESSAGES_SCHEMA }];
      migrateThreadMessages(document, steps, THREAD_MESSAGES_SCHEMA + 1);
    });
    await leave(THREAD_INDEX_JOURNAL, THREADS_FOLDER, (document) => {
      const steps = [...THREAD_INDEX_MIGRATIONS, { ...FUTURE, from: THREAD_INDEX_SCHEMA }];
      migrateThreadIndex(document, steps, THREAD_INDEX_SCHEMA + 1);
    });
    const restoreLog = routeErrorLog(() => {});
    const crashed = join(paths.folder, "..", "crashed");
    const next = await VaultService.start(paths.folder, newId(), false, paths.journal);
    try {
      await next.postMessage(thread, message(2));
      await next.recordThreads([record("t-new", 5)]);
      await copyFolder(paths.journal, join(crashed, "journal"));
      await copyFolder(paths.folder, join(crashed, "vault"));
      // This start and the one after it, once what could be read was saved.
      for (const start of ["first", "second"]) {
        const { messages, recorded } = await whatIsLeft(crashed, thread);
        assertEquals([messages, recorded], [["Message 1", "Message 2"], "t-new"], start);
      }
      // The newer build's own change is still there for it.
      const journal = new ThreadJournal(join(crashed, "journal", THREAD_JOURNAL_FOLDER));
      assertEquals((await journal.read(thread)).length, 1);
      assertEquals((await journal.read(THREAD_INDEX_JOURNAL)).length, 1);
    } finally {
      restoreLog();
      await next.close();
    }
  });
});

Deno.test("thread crash: a journal let go of while the threads are open shows what it held (#4342)", async () => {
  await withPaths(async (paths) => {
    const thread = newId();
    const crashed = await crashedThread(paths, thread, "accepted");
    const { readFile } = Deno;
    const restoreLog = routeErrorLog(() => {});
    Deno.readFile = (path, options) =>
      String(path).endsWith(JOURNAL_SUFFIX)
        ? Promise.reject(new Deno.errors.PermissionDenied("in use"))
        : readFile(path, options);
    const vault = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
    try {
      assertEquals((await vault.getThread("t-decided"))?.state, undefined, "not known yet");
      assertEquals((await vault.readMessages(thread, null, 10)).messages, []);
      await vault.recordThreads([record("t-new", 5)]);
      assertEquals((await vault.check()).journalUnread, true);
      Deno.readFile = readFile;
      // The next health check takes both in, with no thread opened again.
      const { journalUnread, saveProblem } = await vault.check();
      assertEquals([journalUnread, saveProblem], [undefined, null]);
      assertEquals((await vault.getThread("t-decided"))?.state, "accepted");
      assertEquals((await vault.getThread("t-new"))?.id, "t-new");
      const { messages } = await vault.readMessages(thread, null, 10);
      assertEquals(messages.map((one) => one.text), ["Message 0"]);
      // The worker could end right here: the journals alone hold all of it.
      const next = new ThreadJournal(crashed.threads);
      assertEquals((await next.read(THREAD_INDEX_JOURNAL)).length, 1);
      assertEquals((await next.read(thread)).length, 1);
    } finally {
      Deno.readFile = readFile;
      restoreLog();
      await vault.close();
    }
    const again = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
    try {
      assertEquals((await again.getThread("t-decided"))?.state, "accepted");
      assertEquals((await again.readMessages(thread, null, 10)).messages, [message(0)]);
    } finally {
      await again.close();
    }
  });
});

/**
 * What a vault worker started afresh on a copy of the files has of the thread and of the index.
 */
async function whatIsLeft(files: string, thread: string) {
  const [folder, journal] = [join(files, "vault"), join(files, "journal")];
  const vault = await VaultService.start(folder, newId(), false, journal);
  try {
    return {
      messages: (await vault.readMessages(thread, null, 10)).messages.map((one) => one.text),
      decided: (await vault.getThread("t-decided"))?.state,
      recorded: (await vault.getThread("t-new"))?.id,
    };
  } finally {
    await vault.close();
  }
}

for (const document of ["message", "index"] as const) {
  Deno.test(`thread crash: a ${document} journal read again while a save is under way keeps what it held (#4342)`, async () => {
    await withPaths(async (paths) => {
      const thread = newId();
      const crashed = await crashedThread(paths, thread, "accepted");
      const { readFile, rename, remove } = Deno;
      const restoreLog = routeErrorLog(() => {});
      const vault = await VaultService.start(crashed.folder, newId(), false, crashed.journal);
      // Copies of the files after each step the end of the save takes on a journal.
      const looks: string[] = [];
      const look = async () => {
        const files = join(paths.folder, "..", `look-${looks.length}`);
        await copyFolder(crashed.journal, join(files, "journal"));
        await copyFolder(crashed.folder, join(files, "vault"));
        looks.push(files);
      };
      try {
        Deno.readFile = (path, options) =>
          String(path).endsWith(JOURNAL_SUFFIX)
            ? Promise.reject(new Deno.errors.PermissionDenied("in use"))
            : readFile(path, options);
        await withHeldChunks(async ({ reached, letGo }) => {
          // The save has what came after the crash alone, and is held on its way: with the journal
          // held, what is told kept is saved before the answer.
          const kept = document === "message"
            ? vault.postMessage(thread, message(1))
            : vault.recordThreads([record("t-new", 5)]);
          await reached;
          Deno.readFile = readFile;
          const saving = Promise.all([kept, vault.close()]);
          Deno.rename = async (from, to) => {
            await rename(from, to);
            if (String(to).endsWith(JOURNAL_SUFFIX)) await look();
          };
          Deno.remove = async (path, options) => {
            await remove(path, options);
            if (String(path).endsWith(JOURNAL_SUFFIX)) await look();
          };
          await vault.check();
          // This save goes on, and each one after it as it comes.
          const going = setInterval(letGo, 10);
          await saving.finally(() => clearInterval(going));
          await look();
        });
      } finally {
        Deno.readFile = readFile;
        Deno.rename = rename;
        Deno.remove = remove;
        restoreLog();
      }
      assert(looks.length > 1, `looked ${looks.length} times`);
      for (const [at, files] of looks.entries()) {
        const left = await whatIsLeft(files, thread);
        assertEquals([left.messages[0], left.decided], ["Message 0", "accepted"], `look ${at}`);
        // What came while the journal was held has its chunk alone, which ends the save.
        if (at < looks.length - 1) continue;
        if (document === "message") assertEquals(left.messages, ["Message 0", "Message 1"]);
        else assertEquals(left.recorded, "t-new");
      }
    });
  });
}
