import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { awaitLease, LeaseMirror } from "../leaseFile.ts";
import {
  LEASE_LIMITS,
  leaseFileSchema,
  leaseKey,
  LeaseTable,
  readLeaseFile,
  repositoryPath,
  verdictFor,
} from "../leaseTable.ts";
import { formatTargets, guardSettings, writtenFile, writtenFiles } from "../safety.ts";
import { formattedFiles } from "../claudeStream.ts";
import { DEFAULT_THREAD_CAP, threadCap, ThreadScheduler } from "../threadScheduler.ts";

import { removeWithRetry } from "#test-kit";
Deno.test("leaseKey: one key for one file, whatever the case or slashes; none for a path no lease can name", () => {
  assertEquals(leaseKey("Packages\\App\\A.tsx"), "packages/app/a.tsx");
  assertEquals(leaseKey("packages/app/a.tsx"), "packages/app/a.tsx");
  for (
    const bad of ["", "../x.ts", "/etc/passwd", "C:\\x.ts", "a\u0000b.ts", "a\nb.ts"]
  ) {
    assertEquals(leaseKey(bad), null, JSON.stringify(bad));
  }
  assertEquals(repositoryPath("/work/repo", "/work/repo/a/b.ts"), "a/b.ts");
  assert(repositoryPath("/work/repo", "/elsewhere/b.ts").startsWith(".."));
});

Deno.test("leases: a free file is granted, a held file queues in order, and release hands it on", () => {
  const table = new LeaseTable();
  assertEquals(table.request("a", "x.ts"), "granted");
  assertEquals(table.request("a", "x.ts"), "granted");
  assertEquals(table.request("b", "x.ts"), "waiting");
  assertEquals(table.request("c", "x.ts"), "waiting");
  assertEquals(table.request("b", "x.ts"), "waiting");
  assertEquals(table.releaseAll("a").granted, [{ thread: "b", key: "x.ts" }]);
  assertEquals(table.holderOf("x.ts"), "b");
  assertEquals(table.releaseAll("b").granted, [{ thread: "c", key: "x.ts" }]);
  assertEquals(table.releaseAll("c").granted, []);
  assertEquals(table.size, 0);
});

Deno.test("leases: two threads that would wait for each other are refused at once, and a crash frees both", () => {
  const table = new LeaseTable();
  table.request("a", "one.ts");
  table.request("b", "two.ts");
  assertEquals(table.request("a", "two.ts"), "waiting");
  assertEquals(table.request("b", "one.ts"), "refused");
  assertEquals(table.request("b", "one.ts"), "refused");
  const file = table.toFile();
  assertEquals(file.refused, [{ thread: "b", key: "one.ts", reason: "cycle" }]);
  // Thread b crashes: a gets two.ts, and b's refusal is forgotten.
  assertEquals(table.releaseAll("b").granted, [{ thread: "a", key: "two.ts" }]);
  assertEquals(table.toFile().refused, []);
  assertEquals(table.holderOf("two.ts"), "a");
});

Deno.test("leases: a longer cycle is refused too, and the limits hold", () => {
  const table = new LeaseTable();
  table.request("a", "1");
  table.request("b", "2");
  table.request("c", "3");
  assertEquals(table.request("a", "2"), "waiting");
  assertEquals(table.request("b", "3"), "waiting");
  assertEquals(table.request("c", "1"), "refused");
  const full = new LeaseTable();
  for (let index = 0; index < LEASE_LIMITS.perThread; index++) {
    assertEquals(full.request("t", `f${index}`), "granted");
  }
  assertEquals(full.request("t", "over"), "refused");
  assertEquals(full.toFile().refused[0]?.reason, "limit");
  assertEquals(full.request("u", "free"), "granted");
});

Deno.test("leases: hostile file names are only names", () => {
  const table = new LeaseTable();
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    assertEquals(table.request("a", name), "granted");
    assertEquals(table.request("b", name), "waiting");
  }
  const read = readLeaseFile(JSON.stringify(table.toFile()));
  assert(read !== null);
  assertEquals(verdictFor(read, "a", "__proto__"), { kind: "allow" });
  assertEquals(verdictFor(read, "b", "__proto__"), { kind: "wait", holder: "a" });
  assertEquals(verdictFor(read, "z", "unheld.ts"), { kind: "wait", holder: null });
});

Deno.test("readLeaseFile: garbage, cut off and wrong shapes are not lease files", () => {
  for (
    const text of ["", "{", "null", "[]", '{"version":2,"leases":[],"refused":[]}', '{"version":1}']
  ) {
    assertEquals(readLeaseFile(text), null, text);
  }
  const huge = { version: 1, leases: [], refused: [{ thread: "a", key: "k", reason: "other" }] };
  assertEquals(readLeaseFile(JSON.stringify(huge)), null);
  assert(leaseFileSchema !== undefined);
});

Deno.test("awaitLease: allowed once held, blocked when refused, blocked when the wait runs out", async () => {
  const table = new LeaseTable();
  table.request("a", "x.ts");
  table.request("b", "x.ts");
  let clock = 0;
  const options = {
    timeoutMs: 1_000,
    pollMs: 100,
    now: () => clock,
    sleep: (ms: number) => {
      clock += ms;
      return Promise.resolve();
    },
  };
  // The holder passes at once.
  const held = JSON.stringify(table.toFile());
  assertEquals(
    await awaitLease("p", "a", "x.ts", { ...options, read: () => Promise.resolve(held) }),
    {
      kind: "allow",
    },
  );
  // The waiter waits, then is granted after the holder lets go.
  let reads = 0;
  const handedOn = await awaitLease("p", "b", "x.ts", {
    ...options,
    read: () => {
      reads++;
      if (reads === 4) table.releaseAll("a");
      return Promise.resolve(JSON.stringify(table.toFile()));
    },
  });
  assertEquals(handedOn, { kind: "allow" });
  assertEquals(reads, 4);
  // A thread that never gets it is blocked, honestly, with a reason.
  clock = 0;
  const stuck = await awaitLease("p", "c", "y.ts", {
    ...options,
    read: () => Promise.resolve(JSON.stringify(table.toFile())),
  });
  assertEquals(stuck.kind, "block");
});

Deno.test("awaitLease: a missing or garbage file is a wait and then a block, never a pass", async () => {
  // A clock the test moves by the sleeps, so the whole wait takes no real time.
  let clock = 0;
  const options = {
    timeoutMs: 500,
    now: () => clock,
    sleep: (ms: number) => {
      clock += ms;
      return Promise.resolve();
    },
  };
  const missing = await awaitLease("nowhere.json", "a", "x.ts", {
    ...options,
    read: () => Promise.reject(new Deno.errors.NotFound("gone")),
  });
  assertEquals(missing.kind, "block");
  // A file that is not JSON waits the same way.
  clock = 0;
  const garbage = await awaitLease("p", "a", "x.ts", {
    ...options,
    read: () => Promise.resolve("{"),
  });
  assertEquals(garbage.kind, "block");
  // A refused request is answered at once, without waiting.
  clock = 0;
  const refusedTable = new LeaseTable();
  refusedTable.request("a", "1");
  refusedTable.request("b", "2");
  refusedTable.request("a", "2");
  refusedTable.request("b", "1");
  const refused = await awaitLease("p", "b", "1", {
    ...options,
    read: () => Promise.resolve(JSON.stringify(refusedTable.toFile())),
  });
  assertEquals(refused.kind, "block");
  assertEquals(clock, 0);
});

Deno.test("LeaseMirror: writes whole files in order, and a write that fails does not stop the next", async () => {
  const folder = await Deno.makeTempDir({ prefix: "lease-mirror-" });
  try {
    const path = join(folder, "leases.json");
    const table = new LeaseTable();
    const mirror = new LeaseMirror(path);
    table.request("a", "x.ts");
    const first = mirror.write(table);
    table.request("b", "y.ts");
    await Promise.all([first, mirror.write(table)]);
    assertEquals(readLeaseFile(await Deno.readTextFile(path))?.leases.length, 2);
    // Fault injection: the folder is gone, the write is logged, and the next one works.
    const broken = new LeaseMirror(join(folder, "missing", "leases.json"));
    await broken.write(table);
    await mirror.write(table);
    assertEquals(readLeaseFile(await Deno.readTextFile(path))?.leases.length, 2);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("writtenFile and guardSettings: the hook names the thread and the lease file", () => {
  assertEquals(writtenFile({ tool_name: "Edit", tool_input: { file_path: "a.ts" } }), "a.ts");
  assertEquals(writtenFile({ tool_name: "Read", tool_input: { file_path: "a.ts" } }), null);
  assertEquals(writtenFile({ tool_name: "Edit", tool_input: {} }), null);
  assertEquals(writtenFile({ tool_name: "__proto__", tool_input: { file_path: "a" } }), null);
  assertEquals(writtenFile(null), null);
  const settings = JSON.parse(
    guardSettings("D:\\work\\repo", { thread: "t1", file: "D:\\s\\leases.json" }),
  );
  const hook = settings.hooks.PreToolUse[0].hooks[0];
  assert(hook.command.includes('"t1" "D:/s/leases.json"'), hook.command);
  assertEquals(hook.timeout, 600);
  assertEquals(
    JSON.parse(guardSettings("D:\\work\\repo")).hooks.PreToolUse[0].hooks[0].timeout,
    undefined,
  );
});

Deno.test("threadCap: a whole number from 1 to 8, else the default", () => {
  assertEquals(threadCap("1"), 1);
  assertEquals(threadCap(" 5 "), 5);
  assertEquals(threadCap("8"), 8);
  for (const bad of [undefined, "", "0", "9", "-1", "2.5", "many", "1e3", "999999", "0x2"]) {
    assertEquals(threadCap(bad), DEFAULT_THREAD_CAP, String(bad));
  }
});

Deno.test("scheduler: the cap holds, the rest queue in order, and one thread's runs stay in order", async () => {
  const queued: Array<[string, number]> = [];
  const scheduler = new ThreadScheduler({
    cap: 2,
    onQueued: (thread, ahead) => queued.push([thread, ahead]),
  });
  const gates = new Map<string, () => void>();
  const log: string[] = [];
  const run = (name: string) => () =>
    new Promise<void>((done) => {
      log.push(`start ${name}`);
      gates.set(name, () => {
        log.push(`end ${name}`);
        done();
      });
    });
  const tick = () => new Promise((done) => setTimeout(done, 10));
  void scheduler.submit("a", run("a1"));
  void scheduler.submit("b", run("b1"));
  void scheduler.submit("c", run("c1"));
  void scheduler.submit("d", run("d1"));
  void scheduler.submit("a", run("a2"));
  await tick();
  assertEquals(scheduler.running, 2);
  assert(scheduler.isRunning("a") && scheduler.isRunning("b"));
  assertEquals(queued, [["c", 0], ["d", 1]]);
  gates.get("a1")?.();
  await tick();
  // c took the freed slot, a2 waits behind a1 and then for a slot.
  assertEquals(log.filter((line) => line.startsWith("start")), [
    "start a1",
    "start b1",
    "start c1",
  ]);
  gates.get("b1")?.();
  await tick();
  assert(log.includes("start d1"));
  gates.get("c1")?.();
  gates.get("d1")?.();
  await tick();
  gates.get("a2")?.();
  await scheduler.idle();
  assertEquals(scheduler.running, 0);
  assertEquals(scheduler.queued, 0);
});

Deno.test("scheduler: a run that throws frees its slot and the others carry on", async () => {
  const scheduler = new ThreadScheduler({ cap: 1 });
  let ran = false;
  await Promise.all([
    scheduler.submit("a", () => Promise.reject(new Deno.errors.BadResource("boom"))),
    scheduler.submit("b", () => {
      ran = true;
      return Promise.resolve();
    }),
  ]);
  assert(ran);
  await scheduler.idle();
});

Deno.test("leases: a loop of waits that a release closes is refused at once, and the others go on", () => {
  // A holds X, C holds Z. B waits for X and for Z. C waits for X. When A lets go, X passes to B,
  // who waits for C's Z, while C waits for B's X: neither could ever go on.
  const table = new LeaseTable();
  table.request("a", "x");
  table.request("c", "z");
  assertEquals(table.request("b", "x"), "waiting");
  assertEquals(table.request("b", "z"), "waiting");
  assertEquals(table.request("c", "x"), "waiting");
  const released = table.releaseAll("a");
  assertEquals(released.granted, [{ thread: "b", key: "x" }]);
  assertEquals(released.refused, [{ thread: "c", key: "x" }]);
  assertEquals(table.toFile().refused, [{ thread: "c", key: "x", reason: "cycle" }]);
  // C is refused X, finishes with Z, and B gets Z at last.
  assertEquals(table.releaseAll("c").granted, [{ thread: "b", key: "z" }]);
  assertEquals(table.waiting(), []);
});

Deno.test("leases: waiting() names who waits for whom", () => {
  const table = new LeaseTable();
  table.request("a", "x");
  table.request("b", "x");
  assertEquals(table.waiting(), [{ thread: "b", key: "x", holder: "a" }]);
});

Deno.test("leaseKey: names are normalized as Windows reads them, and names it cannot trust are refused", () => {
  assertEquals(leaseKey("Src/A.ts. "), "src/a.ts");
  assertEquals(leaseKey("src/dir. /a.ts"), "src/dir/a.ts");
  for (
    const bad of [
      "a".repeat(1_001),
      "src/PROGRA~1/a.ts",
      "a.ts:stream",
      "https://x/a.ts",
      "src/.../a.ts",
      "src//a.ts",
    ]
  ) {
    assertEquals(leaseKey(bad), null, bad.slice(0, 40));
  }
  assertEquals(leaseKey("a".repeat(1_000))?.length, 1_000);
});

Deno.test("leases: the refused list stays below the lease file's own limit, and the file stays readable", () => {
  const table = new LeaseTable();
  for (let index = 0; index < LEASE_LIMITS.perThread; index++) table.request("t", `held${index}`);
  for (let index = 0; index < 3_000; index++) table.request("t", `over${index}`);
  const file = table.toFile();
  assert(file.refused.length <= LEASE_LIMITS.refused);
  assert(readLeaseFile(JSON.stringify(file)) !== null, "the file is still a lease file");
  // The newest refusals are the ones kept.
  assertEquals(file.refused.at(-1)?.key, "over2999");
});

Deno.test("LeaseMirror: a write that fails once is tried again, and one that keeps failing is only logged", async () => {
  const folder = await Deno.makeTempDir({ prefix: "lease-retry-" });
  try {
    const table = new LeaseTable();
    table.request("a", "x.ts");
    // A write that fails once is tried a second time, and the table still reaches the file.
    let calls = 0;
    const flaky = new LeaseMirror(join(folder, "flaky.json"), async (path, content) => {
      calls++;
      if (calls === 1) throw new Deno.errors.PermissionDenied("held for a moment");
      await Deno.writeTextFile(path, content);
    });
    await flaky.write(table);
    assertEquals(calls, 2);
    assertEquals(
      readLeaseFile(await Deno.readTextFile(join(folder, "flaky.json")))?.leases.length,
      1,
    );
    // A write that always fails is tried twice and then only logged, never thrown.
    let always = 0;
    const broken = new LeaseMirror(join(folder, "broken.json"), () => {
      always++;
      return Promise.reject(new Deno.errors.PermissionDenied("never"));
    });
    await broken.write(table);
    assertEquals(always, 2);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("awaitLease: a read that keeps failing is reported once, not on every poll", async () => {
  let clock = 0;
  const reported: unknown[] = [];
  const verdict = await awaitLease("p", "a", "x.ts", {
    timeoutMs: 5_000,
    pollMs: 100,
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    read: () => Promise.reject(new Deno.errors.PermissionDenied("locked")),
    report: (error) => reported.push(error),
  });
  assertEquals(verdict.kind, "block");
  assertEquals(reported.length, 1);
});

Deno.test("formatTargets and writtenFiles: the files a deno fmt command rewrites are written files", () => {
  assertEquals(formatTargets("deno fmt a.ts dir/b.ts"), ["a.ts", "dir/b.ts"]);
  assertEquals(formatTargets("deno fmt --check a.ts"), []);
  assertEquals(formatTargets("deno lint a.ts"), []);
  assertEquals(formatTargets("git diff a.ts"), []);
  assertEquals(formatTargets(""), []);
  const bash = (command: string) => ({ tool_name: "Bash", tool_input: { command } });
  assertEquals(writtenFiles(bash("deno fmt a.ts")), ["a.ts"]);
  assertEquals(writtenFiles({ tool_name: "Edit", tool_input: { file_path: "x.ts" } }), ["x.ts"]);
  assertEquals(writtenFiles(bash("deno check a.ts")), []);
  assertEquals(writtenFiles({ tool_name: "Bash", tool_input: { command: 5 } }), []);
  assertEquals(writtenFiles(null), []);
  const stream = JSON.stringify({
    type: "assistant",
    message: { content: [{ type: "tool_use", name: "Bash", input: { command: "deno fmt a.ts" } }] },
  });
  assertEquals(formattedFiles(stream), ["a.ts"]);
  assertEquals(formattedFiles("not json"), []);
});
