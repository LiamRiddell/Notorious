/**
 * @module
 * The crash log through the core's commands (#1272, ADR-0322): a session that ended without a
 * clean exit is in the log at the next start, `app.crash.read` answers it as Details shows it,
 * `app.crash.seen` marks it seen with the notice, and `app.crash.clear` empties the log. A core
 * without a log answers an empty one; a log whose disk is gone never stops the core.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { check } from "@notorious/validation";
import { crashLogReadSchema } from "@notorious/protocol/crashLog";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { SESSION_SETTING } from "../src/appCoreTypes.ts";
import { CRASH_FOLDER, CrashLog, folderCrashFiles } from "../src/crashLog.ts";

/**
 * Starts a core with a crash log in `root`, runs `run`, and closes it.
 */
async function withLoggedCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore, log: CrashLog) => Promise<void>,
  crashes = join(root, CRASH_FOLDER),
): Promise<void> {
  const crashLog = new CrashLog({
    files: folderCrashFiles(crashes),
    writer: "core",
    version: "0.8.0",
    report: () => {},
  });
  const core = await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    crashLog,
  }, () => newId());
  try {
    await run(core, crashLog);
  } finally {
    await core.close();
  }
}

/**
 * What `app.crash.read` answers, read through the page's schema.
 */
async function readCrashes(core: AppCore) {
  const read = check(crashLogReadSchema(), await core.runCommand("app.crash.read", {}));
  assert(read.ok, read.ok ? "" : read.problem.message);
  return read.value;
}

Deno.test("crash log commands: an unclean end is read at the next start, then seen with the notice", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crashlog-" });
  const appState = new MemoryAppState();
  try {
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    await withLoggedCore(appState, root, async (core) => {
      const read = await readCrashes(core);
      assertEquals(read.unseen, 1);
      assertEquals(read.entries[0]?.code, "process.ended");
      assertEquals(read.entries[0]?.part, "process");
      assertEquals(read.entries[0]?.often.today, 1);
      await core.runCommand("app.crash.seen", {});
      assertEquals((await readCrashes(core)).unseen, 0);
      assertEquals((await readCrashes(core)).total, 1);
    });
    // A clean exit: the next start records nothing new.
    await withLoggedCore(appState, root, async (core) => {
      assertEquals(await readCrashes(core), { entries: [], unseen: 0, total: 1 });
      const cleared = await core.runCommand("app.crash.clear", {});
      assertEquals(cleared, { entries: [], unseen: 0, total: 0 });
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash log commands: a core without a log answers an empty one", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crashlog-" });
  try {
    // A core started with no crash log at all, as a tool or a test starts one.
    const core = await AppCore.start({
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
    }, () => newId());
    try {
      assertEquals(await core.runCommand("app.crash.read", {}), {
        entries: [],
        unseen: 0,
        total: 0,
      });
      assertEquals(await core.runCommand("app.crash.clear", {}), {
        entries: [],
        unseen: 0,
        total: 0,
      });
    } finally {
      await core.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash log commands: a crash folder that cannot be made never stops the core", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crashlog-" });
  const appState = new MemoryAppState();
  try {
    // A file where the folder should be: every write fails, as on a disk that refuses it.
    const blocked = join(root, "blocked");
    await Deno.writeTextFile(blocked, "not a folder");
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    await withLoggedCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).crash, { startedAt: "2026-10-06T09:00:00.000Z" });
      assertEquals(await readCrashes(core), { entries: [], unseen: 0, total: 0 });
      await core.runCommand("app.crash.seen", {});
      assertEquals((await core.snapshot()).crash, null);
    }, join(blocked, CRASH_FOLDER));
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
