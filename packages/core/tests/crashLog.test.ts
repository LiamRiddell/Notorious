/**
 * @module
 * The local crash log (#1272, ADR-0322): what it records and leaves out, how it is bounded (50
 * entries, 32 KB each, 20 a minute), how often is counted, what is seen, and how it holds up
 * against hostile text, a broken disk, files cut short or forged, two writers at once, and a
 * worker broken over and over under the supervisor.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { check } from "@notorious/validation";
import {
  InvalidOperationError,
  IOError,
  NotoriousError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { routeErrorLog, toLogEntry } from "@notorious/validation/errorReports";
import { ProtocolError } from "@notorious/protocol";
import {
  CRASH_ID,
  type CrashEntry,
  crashLogReadSchema,
  MAX_CRASH_ENTRIES,
  MAX_CRASH_ENTRY_BYTES,
} from "@notorious/protocol/crashLog";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  answeredEntry,
  countsAt,
  type CrashFiles,
  CrashLog,
  type CrashLogOptions,
  fittedEntry,
  folderCrashFiles,
  MAX_CRASHES_PER_MINUTE,
  readEntry,
  SEEN_FILE,
  stoppedPart,
} from "../src/crashLog.ts";
import {
  type Supervised,
  SUPERVISION,
  Supervisor,
  type SupervisorClock,
} from "../src/supervisor.ts";

/**
 * The crash log's files in memory, which a test can make fail.
 */
class MemoryFiles implements CrashFiles {
  readonly files = new Map<string, string>();
  failWrites = false;
  failReads = false;
  writes = 0;

  names(): Promise<string[]> {
    if (this.failReads) return Promise.reject(new Error("the disk is gone"));
    return Promise.resolve([...this.files.keys()]);
  }

  read(name: string, maxBytes: number): Promise<string | null> {
    if (this.failReads) return Promise.reject(new Error("the disk is gone"));
    const body = this.files.get(name);
    if (body === undefined || new TextEncoder().encode(body).length > maxBytes) {
      return Promise.resolve(null);
    }
    return Promise.resolve(body);
  }

  write(name: string, text: string): Promise<void> {
    if (this.failWrites) return Promise.reject(new Error("no space left on the disk"));
    this.writes += 1;
    this.files.set(name, text);
    return Promise.resolve();
  }

  remove(name: string): Promise<void> {
    this.files.delete(name);
    return Promise.resolve();
  }
}

/**
 * A clock the test moves by hand, starting on 30 October 2026 at noon, local time.
 */
function clockAt(start = new Date(2026, 9, 30, 12, 0, 0).getTime()) {
  const clock = { time: start, now: () => clock.time };
  return clock;
}

/**
 * Random parts counted up, so ids are unique and known.
 */
function counter(): () => string {
  let next = 0;
  return () => (next++).toString(36).padStart(8, "0");
}

/**
 * A crash log over `files`, with what the test gives.
 */
function logOver(files: CrashFiles, options: Partial<CrashLogOptions> = {}): CrashLog {
  return new CrashLog({
    files,
    writer: "core",
    version: "0.8.0",
    platform: "Windows 11 (26200)",
    home: "C:\\Users\\Sam",
    random: counter(),
    report: () => {},
    ...options,
  });
}

/**
 * A worker failure, as the supervisor sees one.
 */
function failure(message = "board worker 2 stopped"): NotoriousError {
  return new IOError({
    code: "worker.failed",
    message: message,
    cause: new UnexpectedError({ code: "unexpected", message: "boom", part: "board-worker" }),
  });
}

Deno.test("crash log: a recorded crash reads back since the last seen, then is seen", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  const entry = await log.record(failure(), "restart-worker");
  assert(entry !== null);
  assert(CRASH_ID.test(entry.id), entry.id);
  assertEquals(entry.did, "restart-worker");
  assertEquals(entry.version, "0.8.0");
  assertEquals(entry.error.code, "worker.failed");
  const read = await log.readSinceSeen();
  assertEquals(read.unseen, 1);
  assertEquals(read.total, 1);
  assertEquals(read.entries[0]?.part, "board-worker", "the worker that stopped, not the core");
  assertEquals(read.entries[0]?.often, { today: 1, week: 1, month: 1 });
  assertStringIncludes(read.entries[0]?.technical ?? "", "Caused by");
  assert(check(crashLogReadSchema(), read).ok, "the answer reads through the page's schema");
  await log.markSeen();
  const after = await log.readSinceSeen();
  assertEquals(after.unseen, 0);
  assertEquals(after.entries, []);
  assertEquals(after.total, 1, "seen entries stay in the log");
});

Deno.test("crash log: a refusal is an answer, not a crash, and is never recorded", async () => {
  const files = new MemoryFiles();
  const log = logOver(files);
  assertEquals(
    await log.record(new InvalidOperationError({ code: "vault.refused", message: "no" }), "none"),
    null,
  );
  assertEquals(files.files.size, 0);
});

Deno.test("crash log: how often counts the crash itself, today, in 7 days and in 30", () => {
  const noon = new Date(2026, 9, 30, 12).getTime();
  const day = 24 * 60 * 60 * 1_000;
  const times = [noon - 40 * day, noon - 20 * day, noon - 3 * day, noon - 60_000, noon];
  assertEquals(countsAt(times, noon), { today: 2, week: 3, month: 4 });
  assertEquals(countsAt(times, noon - 3 * day), { today: 1, week: 1, month: 2 });
  assertEquals(countsAt([], noon), { today: 0, week: 0, month: 0 });
  // Just before midnight and just after are different days, though a minute apart.
  const midnight = new Date(2026, 9, 31, 0, 0, 30).getTime();
  assertEquals(countsAt([midnight - 60_000, midnight], midnight).today, 1);
  // A crash later than the one counted is never counted with it.
  assertEquals(countsAt([noon + 1], noon), { today: 0, week: 0, month: 0 });
});

Deno.test("crash log: each answered entry says how often as of its own time", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  for (let crash = 0; crash < 3; crash++) {
    await log.record(failure(`crash ${crash}`), "restart-worker");
    clock.time += 2 * 60_000;
  }
  const read = await log.readSinceSeen();
  assertEquals(read.entries.map((entry) => entry.often.today), [3, 2, 1], "newest first");
  assertEquals(await log.counts(), { today: 3, week: 3, month: 3 });
});

Deno.test("crash log: at most 50 are kept, the oldest dropped", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  const ids: string[] = [];
  for (let crash = 0; crash < MAX_CRASH_ENTRIES + 10; crash++) {
    const entry = await log.record(failure(`crash ${crash}`), "restart-worker");
    if (entry !== null) ids.push(entry.id);
    clock.time += MINUTE / MAX_CRASHES_PER_MINUTE + 1;
  }
  assertEquals(ids.length, MAX_CRASH_ENTRIES + 10);
  const kept = [...files.files.keys()].filter((name) => name !== SEEN_FILE).sort();
  assertEquals(kept.length, MAX_CRASH_ENTRIES);
  assertEquals(kept[0], `${ids[10]}.json`, "the ten oldest went");
  const read = await log.readSinceSeen();
  assertEquals(read.total, MAX_CRASH_ENTRIES);
  assertEquals(read.entries.length, 10, "at most ten are answered");
  assertEquals(read.unseen, MAX_CRASH_ENTRIES);
});

/**
 * A minute, in milliseconds.
 */
const MINUTE = 60_000;

Deno.test("crash log: a part failing in a tight loop writes 20 a minute, and the rest are counted", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  const written = [];
  for (let crash = 0; crash < MAX_CRASHES_PER_MINUTE + 25; crash++) {
    written.push(await log.record(failure(), "restart-worker"));
  }
  assertEquals(written.filter((entry) => entry !== null).length, MAX_CRASHES_PER_MINUTE);
  clock.time += MINUTE;
  const next = await log.record(failure(), "restart-worker");
  assertEquals(next?.dropped, 25, "the next one says how many were left out");
  assertStringIncludes(
    (await log.readSinceSeen()).entries[0]?.technical ?? "",
    "25 crashes before this one were not logged",
  );
  const after = await log.record(failure(), "restart-worker");
  assertEquals(after?.dropped, undefined, "and only the next one");
});

Deno.test("crash log: an entry larger than 32 KB is cut until it fits, its code and part kept", async () => {
  let deepest: unknown = new Error("x".repeat(10_000));
  for (let link = 0; link < 40; link++) {
    const error = new UnexpectedError({
      code: "unexpected",
      message: `link ${link} ${"y".repeat(1_900)}`,
      part: "board-worker",
      cause: deepest,
    });
    error.stack = `NotoriousError: link ${link}\n${"    at frame (file.ts:1:1)\n".repeat(300)}`;
    deepest = error;
  }
  const huge = new IOError({ code: "worker.failed", message: "z".repeat(5_000), cause: deepest });
  huge.stack = "s".repeat(50_000);
  const files = new MemoryFiles();
  const entry = await logOver(files).record(huge, "restart-worker");
  assert(entry !== null);
  const body = files.files.get(`${entry.id}.json`) ?? "";
  assert(new TextEncoder().encode(body).length <= MAX_CRASH_ENTRY_BYTES, `${body.length}`);
  assertEquals(readEntry(body)?.error.code, "worker.failed");
  assert((readEntry(body)?.error.causesLeftOut ?? 0) > 0, "the far causes were counted");
  // Text made of characters three bytes long is cut by bytes, not by characters.
  const wide = new UnexpectedError({
    code: "unexpected",
    message: "\u4e2d".repeat(2_000),
    part: "core",
  });
  wide.stack = "\u4e2d".repeat(8_000);
  const fitted = fittedEntry(entryOf(wide));
  assert(new TextEncoder().encode(JSON.stringify(fitted)).length <= MAX_CRASH_ENTRY_BYTES);
});

/**
 * A plain entry for `error`, as a log writes one.
 */
function entryOf(error: NotoriousError): CrashEntry {
  return {
    format: 1,
    id: "20261030T120000000Z-core-00000000",
    at: "2026-10-30T12:00:00.000Z",
    version: "0.8.0",
    writer: "core",
    did: "none",
    error: toLogEntry(error),
  };
}

Deno.test("crash log: hostile text is written as text, the home folder as ~, prototype names nowhere", async () => {
  const files = new MemoryFiles();
  const log = logOver(files);
  const context: Record<string, unknown> = { worker: "board worker 2" };
  for (const word of PROTOTYPE_WORDS) context[word] = "polluted";
  const error = new UnexpectedError({
    code: "unexpected",
    message: "<script>alert(1)</script> at C:\\Users\\Sam\\Documents\\vault\u202e\u0430dmin",
    part: "core",
    context,
  });
  error.stack = "Error: at /home/sam/notorious/core.ts:1:1\n  at C:\\Users\\Sam\\x.ts:2:2";
  const recorded: { entry: CrashEntry | null } = { entry: null };
  // Recording and reading the hostile entry back leave every object as it was.
  await expectPrototypeUntouched(async () => {
    recorded.entry = await log.record(error, "restart-core");
    await log.readSinceSeen();
  });
  const entry = present(recorded.entry, "the entry");
  const body = files.files.get(`${entry.id}.json`) ?? "";
  assertFalse(body.includes("Sam"), body);
  assertFalse(body.includes("sam"), body);
  assertFalse(body.includes("\u202e"), "no character turns the text around");
  assertStringIncludes(body, "<script>alert(1)</script>", "kept as text, never markup");
  assertStringIncludes(body, "~");
  // The names that would reach every object never do; the rest are plain fields of the data.
  for (const word of ["__proto__", "constructor", "prototype"]) {
    assertFalse(Object.hasOwn(entry.error.context, word), word);
  }
  assert(PROTOTYPE_WORDS.length > 3);
});

Deno.test("crash log: a full disk loses the entry honestly, says why, and never throws", async () => {
  const files = new MemoryFiles();
  const said: string[] = [];
  const log = logOver(files, { report: (line) => said.push(line) });
  files.failWrites = true;
  assertEquals(await log.record(failure(), "restart-worker"), null);
  assertEquals(said.length, 1);
  assertStringIncludes(said[0] ?? "", "the crash log could not be written or read");
  assertStringIncludes(said[0] ?? "", '"code":"unexpected"');
  await log.markSeen();
  // A disk that cannot be read at all answers an empty log, not an error.
  files.failReads = true;
  assertEquals(await log.readSinceSeen(), { entries: [], unseen: 0, total: 0 });
  assertEquals(await log.counts(), { today: 0, week: 0, month: 0 });
  await log.clear();
  // Once the disk is back, the log carries on.
  files.failReads = false;
  files.failWrites = false;
  assert((await log.record(failure(), "restart-worker")) !== null);
  assertEquals((await log.readSinceSeen()).unseen, 1);
});

Deno.test("crash log: files cut short, forged, too large or misnamed are passed over", async () => {
  const files = new MemoryFiles();
  const log = logOver(files);
  const good = await log.record(failure(), "restart-worker");
  assert(good !== null);
  const body = files.files.get(`${good.id}.json`) ?? "";
  files.files.set("20261030T120000001Z-core-cutshort.json", body.slice(0, body.length / 2));
  files.files.set(
    "20261030T120000002Z-host-otherfmt.json",
    body.replace('"format":1', '"format":2'),
  );
  files.files.set(
    "20261030T120000003Z-core-toolarge.json",
    body + " ".repeat(MAX_CRASH_ENTRY_BYTES),
  );
  // A file whose name and id disagree is someone else's, not this entry.
  files.files.set("20261030T120000004Z-core-renamedd.json", body);
  files.files.set("__proto__.json", body);
  files.files.set("constructor", body);
  files.files.set("../escape.json", body);
  files.files.set(
    "20261030T120000005Z-core-badcode0.json",
    body.replace('"code":"worker.failed"', '"code":"<img src=x>"'),
  );
  const read = await log.readSinceSeen();
  assertEquals(read.total, 1);
  assertEquals(read.entries[0]?.id, good.id);
  // A seen mark that does not read is no mark.
  files.files.set(SEEN_FILE, "{not json");
  assertEquals((await log.readSinceSeen()).unseen, 1);
  files.files.set(SEEN_FILE, JSON.stringify({ format: 1, seen: "__proto__" }));
  assertEquals((await log.readSinceSeen()).unseen, 1);
});

Deno.test("crash log: the core and the host write one folder at once, each entry kept", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const core = logOver(files, { now: clock.now, writer: "core" });
  const host = logOver(files, { now: clock.now, writer: "host" });
  await Promise.all([
    core.record(failure("from the core"), "restart-worker"),
    host.record(new UnexpectedError({ code: "core.failed", message: "the core stopped" }), "none"),
  ]);
  const read = await core.readSinceSeen();
  assertEquals(read.total, 2);
  assertEquals(
    new Set(read.entries.map((entry) => entry.id.split("-")[1])),
    new Set(["core", "host"]),
  );
  assertEquals(read.entries[0]?.often.today, 2);
});

Deno.test("crash log: a session that ended uncleanly is recorded once at the next start", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  const startedAt = new Date(clock.time - 3_600_000).toISOString();
  const ended = await log.recordEnded(startedAt);
  assertEquals(ended?.error.code, "process.ended");
  assertEquals(ended?.error.severity, "fatal");
  assertEquals(ended?.error.context, { startedAt });
  // The host already logged the core stopping in that session: the end is not counted again.
  const second = logOver(new MemoryFiles(), { now: clock.now });
  const hostFiles = new MemoryFiles();
  const host = logOver(hostFiles, { now: () => clock.time - 60_000, writer: "host" });
  await host.record(
    new UnexpectedError({ code: "core.failed", message: "the core stopped" }),
    "none",
  );
  const next = logOver(hostFiles, { now: clock.now });
  assertEquals(await next.recordEnded(startedAt), null);
  assertEquals((await next.readSinceSeen()).total, 1);
  // A marker that is not a time records nothing.
  assertEquals(await second.recordEnded("yesterday"), null);
});

Deno.test("crash log: a session Windows restarted after is recorded with restart-app (#1276)", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  const startedAt = new Date(clock.time - 600_000).toISOString();
  const ended = await log.recordEnded(startedAt, true);
  assertEquals(ended?.did, "restart-app");
  assertEquals(ended?.error.code, "process.ended");
  assertEquals(ended?.error.context, { startedAt, restartedByWindows: true });
  assert(ended?.error.message.includes("Windows started Notorious again") === true);
});

Deno.test("crash log: sessions that crash one after another are each counted", async () => {
  const files = new MemoryFiles();
  const clock = clockAt();
  const log = logOver(files, { now: clock.now });
  // Each start records the end of the session before, a minute after that session began.
  for (let session = 0; session < 5; session++) {
    const startedAt = new Date(clock.time).toISOString();
    clock.time += 60_000;
    const ended = await log.recordEnded(startedAt, session % 2 === 0);
    assert(ended !== null, `session ${session} is counted`);
  }
  assertEquals((await log.readSinceSeen()).total, 5);
  assertEquals((await log.counts()).today, 5);
});

Deno.test("crash log: Clear removes every entry and the seen mark, and nothing else", async () => {
  const files = new MemoryFiles();
  const log = logOver(files);
  await log.record(failure(), "restart-worker");
  await log.markSeen();
  files.files.set("notes.txt", "someone else's");
  await log.clear();
  assertEquals([...files.files.keys()], ["notes.txt"]);
  assertEquals(await log.readSinceSeen(), { entries: [], unseen: 0, total: 0 });
});

Deno.test("crash log: a version or platform that is not one is never written as given", async () => {
  const files = new MemoryFiles();
  const log = logOver(files, { version: "<b>1</b>", platform: "Windows\u0000\n11" });
  const entry = await log.record(failure(), "none");
  assertEquals(entry?.version, "0.0.0");
  assertEquals(entry?.platform, undefined);
  const odd = logOver(files, { random: () => "../../x" });
  const other = await odd.record(failure(), "none");
  assert(other !== null && CRASH_ID.test(other.id), "a random part that is not one is replaced");
});

Deno.test("crash log: what stopped is the worker a cause names, else the error's part", () => {
  const entry = entryOf(failure());
  assertEquals(stoppedPart(entry), "board-worker");
  assertEquals(
    stoppedPart(entryOf(new UnexpectedError({ code: "core.failed", message: "gone" }))),
    "core",
  );
  const answered = answeredEntry(entryOf(failure()), { today: 1, week: 1, month: 1 });
  assertStringIncludes(answered.technical, "worker.failed (core, recoverable); did: none");
  assert(check(crashLogReadSchema(), { entries: [answered], unseen: 1, total: 1 }).ok);
});

Deno.test("crash log: the page's schema refuses answers that are not one", () => {
  const answered = answeredEntry(entryOf(failure()), { today: 1, week: 1, month: 1 });
  const odd: unknown[] = [
    null,
    [],
    { entries: [], unseen: -1, total: 0 },
    { entries: Array(11).fill(answered), unseen: 11, total: 11 },
    { entries: [{ ...answered, id: "../../etc" }], unseen: 1, total: 1 },
    { entries: [{ ...answered, did: "format-disk" }], unseen: 1, total: 1 },
    { entries: [{ ...answered, technical: "x".repeat(20_001) }], unseen: 1, total: 1 },
    { entries: [{ ...answered, often: { today: 1.5, week: 1, month: 1 } }], unseen: 1, total: 1 },
    JSON.parse('{"entries":[],"unseen":0,"total":0,"__proto__":{"x":1}}'),
  ];
  for (const value of odd) {
    assertFalse(check(crashLogReadSchema(), value).ok, JSON.stringify(value)?.slice(0, 80));
  }
});

Deno.test("crash log: on disk, each entry is written whole, and a stale part file of its own is removed", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-crashes-" });
  try {
    const crashes = join(folder, "crashes");
    const files = folderCrashFiles(crashes);
    assertEquals(await files.names(), [], "no folder yet is an empty log");
    assertEquals(await files.read("missing.json", 100), null);
    await files.remove("missing.json");
    const log = logOver(files);
    await Deno.mkdir(crashes, { recursive: true });
    // A write of this writer that never finished, and one the host is in the middle of.
    await Deno.writeTextFile(join(crashes, "20261030T120000000Z-core-deadbeef.json.part"), "{");
    await Deno.writeTextFile(join(crashes, "20261030T120000000Z-host-inflight.json.part"), "{");
    const entry = await log.record(failure(), "restart-worker");
    assert(entry !== null);
    const names = (await files.names()).sort();
    assertEquals(
      names,
      [
        "20261030T120000000Z-host-inflight.json.part",
        `${entry.id}.json`,
      ].sort(),
    );
    assertEquals((await log.readSinceSeen()).total, 1);
    await log.markSeen();
    assert((await files.names()).includes(SEEN_FILE));
    // A file larger than the limit is never read whole.
    await Deno.writeTextFile(join(crashes, "big.json"), "x".repeat(2_000));
    assertEquals(await files.read("big.json", 1_000), null);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

/**
 * A clock the supervisor runs on, moved by hand.
 */
class FakeClock implements SupervisorClock {
  time = 0;
  #tasks: { at: number; run: () => void; live: boolean }[] = [];

  now(): number {
    return this.time;
  }

  schedule(run: () => void, ms: number): () => void {
    const task = { at: this.time + ms, run, live: true };
    this.#tasks.push(task);
    return () => (task.live = false);
  }

  /**
   * Moves the clock on, running every task that falls due, and letting promises settle.
   */
  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const next = this.#tasks.filter((task) => task.live && task.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (next === undefined) break;
      next.live = false;
      this.time = next.at;
      next.run();
      for (let turn = 0; turn < 5; turn++) await Promise.resolve();
    }
    this.time = end;
  }
}

Deno.test("crash log: fault injection, a worker broken again and again is logged each time, then stopped", async () => {
  const clock = new FakeClock();
  const files = new MemoryFiles();
  const log = logOver(files, { now: () => new Date(2026, 9, 30, 12).getTime() + clock.time });
  // The supervisor tells the log of each crash, as the core wires it.
  const supervisor = new Supervisor(clock, () => {});
  supervisor.onCrash((error, did) => void log.record(error, did));
  // A worker whose every ping finds it closed: broken again after each restart.
  let breaks = 0;
  const unit: Supervised = {
    name: "board worker 2",
    ping: () => {
      breaks += 1;
      return Promise.reject(new ProtocolError("closed", `the thread stopped ${breaks}`));
    },
    restart: () => Promise.resolve(),
    stop: () => {},
  };
  supervisor.watch(unit);
  await clock.advance(SUPERVISION.failureWindowMs - 1);
  await log.settled();
  const read = await log.readSinceSeen();
  assertEquals(read.total, SUPERVISION.maxFailures);
  const did = read.entries.map((entry) => entry.did).reverse();
  assertEquals(did, [
    ...Array(SUPERVISION.maxFailures - 1).fill("restart-worker"),
    "stopped",
  ]);
  assertEquals(read.entries[0]?.code, "worker.stopped");
  assertEquals(read.entries[0]?.often.today, SUPERVISION.maxFailures);
  supervisor.close();
});

Deno.test("crash log: a crash listener that throws never stops the supervisor", async () => {
  const clock = new FakeClock();
  const supervisor = new Supervisor(clock, () => {});
  // What the supervisor logs about the listener, kept off standard error.
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  supervisor.onCrash(() => {
    throw new Error("the listener is broken");
  });
  let restarts = 0;
  supervisor.watch({
    name: "solve worker 1",
    ping: () => Promise.reject(new ProtocolError("timeout", "silent")),
    restart: () => {
      restarts += 1;
      return Promise.resolve();
    },
    stop: () => {},
  });
  await clock.advance(SUPERVISION.failureWindowMs - 1);
  unroute();
  assertEquals(restarts, SUPERVISION.maxFailures - 1);
  assertEquals(supervisor.stopped, ["solve worker 1"]);
  assertEquals(logged.length, SUPERVISION.maxFailures, "each listener failure is logged");
  assert(logged.every((line) => line.includes("the listener is broken")));
  supervisor.close();
});
