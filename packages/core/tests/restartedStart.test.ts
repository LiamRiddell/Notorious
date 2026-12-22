/**
 * @module
 * A start Windows made after a crash or a hang (#1276, ADR-0325): the core reports the last
 * session as restarted, whatever its marker says, and the crash log records the end with
 * `restart-app`, once. A start the person made after it is as before. Fault injection kills the
 * session many times in a row without a clean exit; every restart is reported and logged once.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { check } from "@notorious/validation";
import { crashLogReadSchema } from "@notorious/protocol/crashLog";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { SESSION_SETTING } from "../src/appCoreTypes.ts";
import { lastSessionCrash } from "../src/lastSession.ts";
import { CRASH_FOLDER, CrashLog, folderCrashFiles } from "../src/crashLog.ts";

const NOW = "2026-10-30T12:00:00.000Z";
const MARKER = "2026-10-30T11:00:00.000Z";

Deno.test("last session: Windows' restart always reports a crash, as restarted", () => {
  assertEquals(
    lastSessionCrash({ marker: MARKER, closedByWindows: false, restarted: true, now: NOW }),
    { startedAt: MARKER, restarted: true },
  );
  // A restart wins over a close mark: Windows restarts only a process that failed.
  assertEquals(
    lastSessionCrash({ marker: MARKER, closedByWindows: true, restarted: true, now: NOW }),
    { startedAt: MARKER, restarted: true },
  );
  // No readable marker: the time of this start stands in.
  for (const marker of [null, undefined, 3, "", "yesterday", "x".repeat(41), ...PROTOTYPE_WORDS]) {
    assertEquals(
      lastSessionCrash({ marker, closedByWindows: false, restarted: true, now: NOW }),
      { startedAt: NOW, restarted: true },
    );
  }
});

Deno.test("last session: without a restart the marker decides, and a close by Windows is none", () => {
  assertEquals(
    lastSessionCrash({ marker: MARKER, closedByWindows: false, restarted: false, now: NOW }),
    { startedAt: MARKER },
  );
  assertEquals(
    lastSessionCrash({ marker: MARKER, closedByWindows: true, restarted: false, now: NOW }),
    null,
  );
  assertEquals(
    lastSessionCrash({ marker: null, closedByWindows: false, restarted: false, now: NOW }),
    null,
  );
});

/**
 * Starts a core as Windows' restart or the person's start, with a crash log in `root`.
 */
function startCore(
  appState: MemoryAppState,
  root: string,
  restarted: boolean,
  log: CrashLog,
): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    crashLog: log,
    ...(restarted ? { restartedByWindows: true } : {}),
  }, () => newId());
}

/**
 * A crash log in `folder`.
 */
function crashLog(folder: string): CrashLog {
  return new CrashLog({
    files: folderCrashFiles(folder),
    writer: "core",
    version: "0.8.0",
    report: () => {},
  });
}

/**
 * What `app.crash.read` answers, read through the page's schema.
 */
async function readCrashes(core: AppCore) {
  const read = check(crashLogReadSchema(), await core.runCommand("app.crash.read", {}));
  assert(read.ok, read.ok ? "" : read.problem.message);
  return read.value;
}

Deno.test("restarted start: the snapshot says restarted and the log keeps restart-app", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-restarted-" });
  const appState = new MemoryAppState();
  try {
    await appState.setSetting(SESSION_SETTING, MARKER);
    const log = crashLog(join(root, CRASH_FOLDER));
    const core = await startCore(appState, root, true, log);
    try {
      assertEquals((await core.snapshot()).crash, { startedAt: MARKER, restarted: true });
      const read = await readCrashes(core);
      assertEquals(read.unseen, 1);
      assertEquals(read.entries[0]?.code, "process.ended");
      assertEquals(read.entries[0]?.did, "restart-app");
      assert(read.entries[0]?.technical.includes("Windows started Notorious again") === true);
      // Seen with the notice: a reloaded page shows nothing.
      await core.runCommand("app.crash.seen", {});
      assertEquals((await core.snapshot()).crash, null);
    } finally {
      await core.close();
    }
    // A clean exit, then the person's own start: no crash.
    const next = await startCore(appState, root, false, crashLog(join(root, CRASH_FOLDER)));
    try {
      assertEquals((await next.snapshot()).crash, null);
      assertEquals((await readCrashes(next)).total, 1);
    } finally {
      await next.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("restarted start: killed again and again, each restart is reported and logged once", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-restarted-" });
  const appState = new MemoryAppState();
  const files = join(root, CRASH_FOLDER);
  const abandoned: AppCore[] = [];
  try {
    // Fault injection: six sessions in a row end without a clean exit; Windows starts each next.
    for (let session = 0; session < 6; session++) {
      const core = await startCore(appState, root, session > 0, crashLog(files));
      const crash = (await core.snapshot()).crash;
      assertEquals(crash?.restarted, session > 0 ? true : undefined, `session ${session}`);
      // The marker this session runs with is what the next start reads.
      assertEquals(typeof await appState.getSetting(SESSION_SETTING), "string");
      // Each session runs a moment, so the next one's marker is later than this one's entry.
      await new Promise((done) => setTimeout(done, 5));
      abandoned.push(core);
    }
    const read = await crashLog(files).readSinceSeen();
    assertEquals(read.total, 5);
    assert(read.entries.every((entry) => entry.did === "restart-app"));
  } finally {
    // Each abandoned core's workers are stopped only now, after every start has read its marker.
    for (const core of abandoned) await core.close();
    await Deno.remove(root, { recursive: true });
  }
});
