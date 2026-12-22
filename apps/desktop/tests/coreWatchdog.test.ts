/**
 * @module
 *
 * The core host's watchdog (#1273, ADR-0323), on stand-in core workers and a clock the test moves:
 * a core that fails is started again with every window attached again and the host's state told
 * again, each page hears `restarting` then `recovered` and follows its topics again, a request made
 * meanwhile reaches the new core, and the crash log holds each restart. Three failures in a minute
 * leave it stopped and each page is told once; a fatal error that is not to be restarted stops it at
 * once; the person's Reload starts it once more. A core that says it is working through one long
 * task is left to finish it (#1436). Fault injection breaks the core many times over,
 * and the hostile paths (a replaced worker still talking, a core that fails while starting again,
 * closing mid-restart, a forged cursor) end right or in an honest refusal.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  type CrashFiles,
  CrashLog,
  type HostMessage,
  NO_EXCHANGE_RATES_SOURCE,
  NO_FOLDER_DIALOG,
  SUPERVISION,
  type SupervisorClock,
} from "@notorious/core";
import { check } from "@notorious/validation";
import { crashLogReadSchema } from "@notorious/protocol/crashLog";
import {
  ArgumentError,
  InvalidOperationError,
  isNotoriousError,
  LimitExceededError,
  NotoriousError,
  toWire,
  UnauthorizedError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CoreFailed, type CoreWorkerLike } from "../coreHostTypes.ts";
import { CoreHost } from "../coreHost.ts";
import {
  heldEventsAnswer,
  watchdogAction,
  WindowRecoveries,
  withRecovery,
} from "../coreWatchdog.ts";

/**
 * A clock the test moves by hand, letting promises settle after each task.
 */
class FakeClock implements SupervisorClock {
  time = 0;
  readonly #tasks: { at: number; run: () => void; live: boolean }[] = [];

  now(): number {
    return this.time;
  }

  schedule(run: () => void, ms: number): () => void {
    const task = { at: this.time + ms, run, live: true };
    this.#tasks.push(task);
    return () => (task.live = false);
  }

  /**
   * Moves the clock on by `ms` with every task moved with it, as a quiet stretch of time in
   * which each ping was answered: only how long ago a failure was changes.
   */
  jump(ms: number): void {
    this.time += ms;
    for (const task of this.#tasks) task.at += ms;
  }

  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      const next = this.#tasks.filter((task) => task.live && task.at <= end)
        .sort((first, second) => first.at - second.at)[0];
      if (next === undefined) break;
      next.live = false;
      this.time = next.at;
      next.run();
      await settle(2);
    }
    this.time = end;
    await settle();
  }
}

/**
 * Lets every promise and timer of zero that is due run.
 */
async function settle(turns = 20): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    for (let micro = 0; micro < 10; micro++) await Promise.resolve();
    await new Promise((done) => setTimeout(done, 0));
  }
}

/**
 * How each stand-in core behaves: whether it answers at all, and how it answers a start.
 */
interface CoreBehavior {
  silent: boolean;
  start: "ready" | "failed" | "fatal" | "nothing";
  opening: string | null;
}

/**
 * One stand-in core worker: it answers the start, pings, snapshots, attaches and events as the
 * real core does, records what it was sent, and fails when the test says.
 */
function standInCore(behavior: CoreBehavior, endpoint: string) {
  const sent: HostMessage[] = [];
  let terminated = false;
  let cursor = 0;
  const worker: CoreWorkerLike = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: (message) => {
      sent.push(message);
      if (!terminated && !behavior.silent) queueMicrotask(() => answer(message));
    },
    terminate: () => terminated = true,
  };
  const deliver = (data: unknown) => worker.onmessage?.(new MessageEvent("message", { data }));
  const reply = (id: number, value: unknown) =>
    deliver({ type: "reply", id, ok: true, value, message: "" });
  const answer = (message: HostMessage) => {
    if (message.type === "start") return started();
    if (!("id" in message)) return;
    if (message.type === "page.next") {
      // Like the real core, a page that has heard everything waits for the next event.
      if (message.cursor === cursor) return;
      const restart = typeof message.cursor !== "number" || message.cursor > cursor;
      return reply(message.id, { cursor, events: [], restart });
    }
    if (message.type === "core.snapshot") return reply(message.id, { opening: behavior.opening });
    if (message.type === "window.attach") return reply(message.id, { ok: true });
    if (message.type === "page.request") return reply(message.id, { echo: message.message });
    reply(message.id, message.type === "core.ping" ? "pong" : null);
  };
  const started = () => {
    if (behavior.start === "ready") return deliver({ type: "ready", agentEndpoint: endpoint });
    if (behavior.start === "nothing") return;
    const error = behavior.start === "fatal"
      ? new UnauthorizedError({ code: "worker.fenced", message: "the fence broke" })
      : new UnexpectedError({ code: "unexpected", message: "could not start", part: "core" });
    deliver({ type: "failed", message: error.message, error: toWire(error) });
  };
  const crash = (message = "boom") =>
    worker.onerror?.(new ErrorEvent("error", { message, cancelable: true }));
  return {
    worker,
    sent,
    deliver,
    crash,
    terminated: () => terminated,
    event: () => cursor++,
  };
}

/**
 * The crash log's files in memory.
 */
function memoryFiles(): CrashFiles {
  const files = new Map<string, string>();
  return {
    names: () => Promise.resolve([...files.keys()]),
    read: (name) => Promise.resolve(files.get(name) ?? null),
    write: (name, text) => Promise.resolve(void files.set(name, text)),
    remove: (name) => Promise.resolve(void files.delete(name)),
  };
}

/**
 * A host on stand-in cores with the watchdog on a fake clock. Each new core behaves as
 * `behavior` says at the moment it starts.
 */
async function watchedHost(restartApp?: () => boolean) {
  // The watchdog's clock, how the next core behaves, every core started, and a log in memory.
  const clock = new FakeClock();
  const behavior: CoreBehavior = { silent: false, start: "ready", opening: null };
  const cores: ReturnType<typeof standInCore>[] = [];
  const crashLog = new CrashLog({
    files: memoryFiles(),
    writer: "host",
    version: "0.8.0",
    report: () => {},
    now: () => 1_700_000_000_000 + clock.time,
  });
  // A host on the stand-ins, each new core numbered for its agent endpoint.
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "build-1",
    agentPort: null,
    dialog: NO_FOLDER_DIALOG,
    rates: NO_EXCHANGE_RATES_SOURCE,
    crashLog,
    watchdog: { clock },
    ...(restartApp === undefined ? {} : { restartApp }),
    worker: () => {
      const core = standInCore({ ...behavior }, `http://127.0.0.1:${4000 + cores.length}/mcp`);
      cores.push(core);
      return core.worker;
    },
  });
  const host = await starting;
  const states: string[] = [];
  host.onRecovery((state) => states.push(state));
  const latest = () => cores[cores.length - 1] ?? standInCore(behavior, "none");
  return { host, clock, behavior, cores, latest, crashLog, states };
}

/**
 * Runs `body` with the error log kept, and answers its lines.
 */
async function logged(body: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    await body();
  } finally {
    restore();
  }
  return lines;
}

/**
 * The crash log as the crash screen reads it.
 */
async function logEntries(crashLog: CrashLog) {
  const read = check(crashLogReadSchema(), await crashLog.readSinceSeen());
  if (!read.ok) throw new Error(read.problem.message);
  return read.value.entries;
}

/**
 * A field of an answer, read without trusting its shape.
 */
function field(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

Deno.test("watchdog: a core that fails is started again and every window carries across", async () => {
  await logged(async () => {
    const { host, clock, cores, crashLog, states } = await watchedHost();
    // The first window waits for events; a second window holds its own vault.
    const attaching = host.attachWindow("window-2", "01J0VAULTSECOND00000000000", "/vaults/b");
    await settle();
    assertEquals((await attaching).ok, true);
    host.announcePower(true);
    host.announceWindows({ canOpen: false, elsewhere: ["01J0VAULTSECOND00000000000"] });
    host.announceBuild("build-2");
    const waiting = host.next(0);
    await settle();
    cores[0]?.crash("out of memory");
    // The waiting call is answered at once: the core restarts.
    assertEquals(await waiting, heldEventsAnswer(0, "restarting"));
    assertEquals(cores[0]?.terminated(), true, "the failed core is ended");
    // A request made meanwhile waits for the new core and reaches it.
    const held = host.receive({ type: "request", id: 9, method: "app.state", params: {} });
    await clock.advance(SUPERVISION.firstBackoffMs);
    assertEquals(cores.length, 2, "a new core was started");
    const start = cores[1]?.sent.find((message) => message.type === "start");
    assertEquals(field(start, "restarted"), true);
    assertEquals(field(start, "build"), "build-2", "with the page's latest build");
    const types = cores[1]?.sent.map((message) => message.type) ?? [];
    assert(types.includes("power.saving") && types.includes("windows.changed"), types.join());
    const attach = cores[1]?.sent.find((message) => message.type === "window.attach");
    assertEquals(field(attach, "window"), "window-2");
    assertEquals(field(attach, "path"), "/vaults/b");
    assertEquals(field(await held, "echo"), {
      type: "request",
      id: 9,
      method: "app.state",
      params: {},
    });
    // Each window hears once that the core is back, and follows its topics again.
    const back = await host.next(1);
    assertEquals(field(back, "core"), "recovered");
    assertEquals(field(back, "restart"), true);
    const forwarded = cores[1]?.sent.filter((message) => message.type === "page.next") ?? [];
    assertEquals(field(forwarded[0], "cursor"), null, "the new core is told the page starts over");
    assertEquals(field(await host.next(0, "window-2"), "core"), "recovered");
    assertEquals(field(await host.next(7), "core"), undefined, "told once");
    assertEquals(host.agentEndpoint, "http://127.0.0.1:4001/mcp");
    assertEquals(states, ["restarting", "recovered"]);
    await crashLog.settled();
    const entries = await logEntries(crashLog);
    assertEquals(entries.map((entry) => [entry.code, entry.did]), [[
      "core.crashed",
      "restart-core",
    ]]);
    assert(entries[0]?.technical.includes("out of memory"));
    await host.close();
  });
});

Deno.test("watchdog: a request waiting on the failed core is refused honestly, never lost silently", async () => {
  await logged(async () => {
    const { host, clock, cores } = await watchedHost();
    // The core takes the request and fails before it answers.
    const first = cores[0];
    if (first === undefined) throw new Error("no core");
    const asking = host.receive({ type: "request", id: 4, method: "board.run", params: {} });
    // The stand-in answers on a microtask: crash before it does.
    first.crash("gone");
    const reply = await asking;
    assertEquals(field(reply, "ok"), false);
    assertEquals(field(field(reply, "error"), "code"), "unavailable");
    assert(
      String(field(field(reply, "error"), "message")).includes("restarted before it answered"),
    );
    await clock.advance(SUPERVISION.firstBackoffMs);
    await host.close();
  });
});

Deno.test("watchdog: three failures in a minute leave the core stopped, and each page is told once", async () => {
  const lines = await logged(async () => {
    const { host, clock, latest, crashLog, states } = await watchedHost();
    const failures: string[] = [];
    host.onFailure((why) => failures.push(why));
    host.attachWindow("window-2", "01J0VAULTSECOND00000000000", "/vaults/b");
    await settle();
    for (let crash = 0; crash < 3; crash++) {
      latest().crash(`crash ${crash}`);
      await clock.advance(SUPERVISION.maxBackoffMs);
    }
    assertEquals(failures, ["the core failed too often and was stopped"]);
    assertEquals(host.failure?.cause instanceof NotoriousError, true);
    assertEquals(field(host.failure?.cause, "code"), "core.stopped");
    assertEquals(await host.next(4), heldEventsAnswer(4, "stopped"));
    assertEquals(field(await host.next(0, "window-2"), "core"), "stopped");
    // After that, the page's waits are refused as before, at once.
    await assertRejects(() => host.next(4), CoreFailed);
    assertEquals(states.at(-1), "stopped");
    await crashLog.settled();
    const entries = await logEntries(crashLog);
    // The third failure is the stop's cause, so it is in the stop's entry, not one of its own.
    assertEquals(entries.map((entry) => entry.did), ["stopped", "restart-core", "restart-core"]);
    assertEquals(entries[0]?.code, "core.stopped");
    await host.close();
  });
  assert(lines.some((line) => line.includes("core.stopped")), "the stop is logged");
});

Deno.test("watchdog: fault injection, a core broken forty times a minute apart is always back", async () => {
  await logged(async () => {
    const { host, clock, latest, cores, states } = await watchedHost();
    for (let crash = 0; crash < 40; crash++) {
      latest().crash(`injected ${crash}`);
      await clock.advance(SUPERVISION.maxBackoffMs);
      const answer = await host.receive({
        type: "request",
        id: crash,
        method: "app.state",
        params: {},
      });
      assertEquals(field(field(answer, "echo"), "id"), crash, `answered after crash ${crash}`);
      clock.jump(SUPERVISION.failureWindowMs);
    }
    assertEquals(cores.length, 41);
    assertEquals(host.failed, null, "never left stopped");
    assertEquals(states.filter((state) => state === "recovered").length, 40);
    assert(cores.slice(0, 40).every((core) => core.terminated()), "every failed core was ended");
    await host.close();
  });
});

Deno.test("watchdog: a fatal error the core says is not to be restarted stops it at once", async () => {
  await logged(async () => {
    const { host, clock, cores, crashLog } = await watchedHost();
    const fenced = new UnauthorizedError({
      code: "worker.fenced",
      message: "a worker held more than its fence",
    });
    assertEquals(watchdogAction(fenced), "stop");
    cores[0]?.deliver({ type: "failed", message: fenced.message, error: toWire(fenced) });
    await clock.advance(SUPERVISION.maxBackoffMs);
    assertEquals(cores.length, 1, "nothing was started again");
    assertEquals(field(await host.next(0), "core"), "stopped");
    await crashLog.settled();
    const entries = await logEntries(crashLog);
    assertEquals(entries.map((entry) => [entry.code, entry.did]), [["core.crashed", "stopped"]]);
    assert(entries[0]?.technical.includes("more than its fence"), entries[0]?.technical);
    await host.close();
  });
});

/**
 * The error a core fails with when it holds more workers that would not stop than it tolerates.
 */
const RUNAWAYS = new LimitExceededError({
  code: "worker.runaways",
  message: "2 stopped workers are still running, so no board-worker worker is started",
  context: { runaways: 2, limit: 1 },
});

Deno.test("watchdog: runaways restart the app, kept in the crash log first (ADR-0451)", async () => {
  await logged(async () => {
    let restarts = 0;
    const { host, clock, cores, crashLog } = await watchedHost(() => {
      restarts++;
      return true;
    });
    assertEquals(watchdogAction(RUNAWAYS), "restart-app");
    cores[0]?.deliver({ type: "failed", message: RUNAWAYS.message, error: toWire(RUNAWAYS) });
    await crashLog.settled();
    await clock.advance(SUPERVISION.maxBackoffMs);
    assertEquals(restarts, 1, "the app is started again, once");
    assertEquals(cores.length, 1, "no second core is stacked on the runaways");
    const entries = await logEntries(crashLog);
    assertEquals(entries.map((entry) => [entry.code, entry.did]), [[
      "worker.runaways",
      "restart-app",
    ]]);
    await host.close();
  });
});

Deno.test("watchdog: runaways the app cannot restart from leave the core stopped, honestly", async () => {
  await logged(async () => {
    // A development run, or a process younger than Windows' minute: no restart is under way.
    const { host, clock, cores, crashLog } = await watchedHost(() => false);
    cores[0]?.deliver({ type: "failed", message: RUNAWAYS.message, error: toWire(RUNAWAYS) });
    await crashLog.settled();
    await clock.advance(SUPERVISION.maxBackoffMs);
    assertEquals(cores.length, 1, "nothing was started again");
    assertEquals(field(await host.next(0), "core"), "stopped");
    assert(isNotoriousError(host.failure?.cause, "worker.runaways"));
    await host.close();
  });
});

Deno.test("watchdog: the person's Reload starts a stopped core once more, watched afresh", async () => {
  await logged(async () => {
    const { host, clock, latest, cores, states } = await watchedHost();
    for (let crash = 0; crash < 3; crash++) {
      latest().crash();
      await clock.advance(SUPERVISION.maxBackoffMs);
    }
    assert(host.failed !== null);
    // A page starting out (Reload) asks from -1; two windows at once share the one start.
    const [first, second] = await Promise.all([host.next(-1), host.next(-1, "window-2")]);
    assertEquals(host.failed, null);
    assertEquals(cores.length, 4);
    assertEquals(field(first, "core"), "recovered", "the Reload brought it back");
    assertEquals(field(second, "restart"), true);
    // Watched afresh: two failures do not stop it.
    latest().crash();
    await clock.advance(SUPERVISION.maxBackoffMs);
    latest().crash();
    await clock.advance(SUPERVISION.maxBackoffMs);
    assertEquals(host.failed, null);
    assertEquals(states.slice(-4), ["restarting", "recovered", "restarting", "recovered"]);
    await host.close();
  });
});

Deno.test("watchdog: a Reload when the core still cannot start leaves it stopped again", async () => {
  await logged(async () => {
    const { host, clock, latest, behavior } = await watchedHost();
    for (let crash = 0; crash < 3; crash++) {
      latest().crash();
      await clock.advance(SUPERVISION.maxBackoffMs);
    }
    behavior.start = "failed";
    assertEquals(field(await host.next(-1), "core"), "stopped");
    assert(host.failed !== null);
    await host.close();
  });
});

Deno.test("watchdog: a core that fails while starting again counts as another failure", async () => {
  await logged(async () => {
    const { host, clock, latest, behavior, cores } = await watchedHost();
    behavior.start = "failed";
    latest().crash();
    await clock.advance(SUPERVISION.firstBackoffMs);
    assertEquals(cores.length, 2);
    assertEquals(host.failed, null, "one failed start is not the end");
    behavior.start = "ready";
    await clock.advance(SUPERVISION.maxBackoffMs);
    assertEquals(cores.length, 3);
    assertEquals(field(await host.next(0), "core"), "recovered");
    await host.close();
  });
});

Deno.test("watchdog: a silent core is ended after three seconds and started again", async () => {
  await logged(async () => {
    const { host, clock, cores, crashLog } = await watchedHost();
    const first = cores[0];
    if (first === undefined) throw new Error("no core");
    // The core hangs: it reads nothing more.
    first.worker.postMessage = (message) => first.sent.push(message);
    await clock.advance(SUPERVISION.pingMs);
    await new Promise((done) => setTimeout(done, SUPERVISION.silentMs + 200));
    assertEquals(first.terminated(), true, "the hung core is ended");
    await clock.advance(SUPERVISION.firstBackoffMs);
    assertEquals(cores.length, 2);
    assertEquals(field(await host.next(0), "core"), "recovered");
    await crashLog.settled();
    const entries = await logEntries(crashLog);
    assertEquals(entries[0]?.code, "core.silent");
    await host.close();
  });
});

Deno.test("watchdog: a core that says it is working through one long task is left to finish", async () => {
  await logged(async () => {
    const { host, clock, cores } = await watchedHost();
    const first = cores[0];
    if (first === undefined) throw new Error("no core");
    // The core is busy (#1436): it reads no ping, but its pulses say it is working.
    const answering = first.worker.postMessage;
    first.worker.postMessage = (message) => first.sent.push(message);
    const pulses = setInterval(() => first.deliver({ type: "working" }), 200);
    try {
      await clock.advance(SUPERVISION.pingMs);
      await new Promise((done) => setTimeout(done, SUPERVISION.silentMs + 200));
      assertEquals(first.terminated(), false, "the working core is not ended");
      // It is pinged again a second later, as any core that answered.
      await clock.advance(SUPERVISION.pingMs);
      const pings = first.sent.filter((message) => message.type === "core.ping").length;
      assertEquals([pings, cores.length], [2, 1]);
    } finally {
      clearInterval(pulses);
      // Done with its task, it reads again, so it closes as any core does.
      first.worker.postMessage = answering;
    }
    await host.close();
  });
});

Deno.test("watchdog: the pages are told the core is back only once its vault has reopened", async () => {
  await logged(async () => {
    const { host, clock, latest, behavior, cores } = await watchedHost();
    behavior.opening = "Research";
    latest().crash();
    const waiting = host.next(0);
    await clock.advance(SUPERVISION.firstBackoffMs);
    let answered = false;
    void waiting.then(() => answered = true);
    await new Promise((done) => setTimeout(done, 200));
    const snapshots = cores[1]?.sent.filter((message) => message.type === "core.snapshot") ?? [];
    assert(snapshots.length > 1, "the host asked again while the vault opened");
    // The vault is open: the next snapshot says so.
    const second = cores[1];
    if (second === undefined) throw new Error("no core");
    second.worker.postMessage = (message) => {
      second.sent.push(message);
      if (message.type === "core.snapshot") {
        queueMicrotask(() =>
          second.deliver({ type: "reply", id: message.id, ok: true, value: {}, message: "" })
        );
      } else if (message.type === "page.next") {
        queueMicrotask(() =>
          second.deliver({
            type: "reply",
            id: message.id,
            ok: true,
            value: { cursor: 0, events: [], restart: true },
            message: "",
          })
        );
      } else if ("id" in message) {
        const id = message.id;
        queueMicrotask(() =>
          second.deliver({ type: "reply", id, ok: true, value: null, message: "" })
        );
      }
    };
    await new Promise((done) => setTimeout(done, 200));
    assertEquals(field(await waiting, "core"), "recovered");
    assert(answered);
    await host.close();
  });
});

Deno.test("watchdog: hostile, a replaced core is no longer heard, and closing mid-restart ends it", async () => {
  await logged(async () => {
    const { host, clock, cores, behavior } = await watchedHost();
    const first = cores[0];
    if (first === undefined) throw new Error("no core");
    first.crash();
    behavior.start = "nothing";
    await clock.advance(SUPERVISION.firstBackoffMs);
    // The ended core speaks again: a ready, a failure, a reply; none is heard.
    first.deliver({ type: "ready", agentEndpoint: "http://evil.example/mcp" });
    first.deliver({ type: "failed", message: "forged" });
    first.crash("late");
    assertEquals(host.failed, null);
    assertEquals(cores.length, 2, "no extra restart");
    // Closing while the new core starts ends it and every held request.
    const held = host.receive({ type: "request", id: 1, method: "app.state", params: {} });
    await host.close();
    assertEquals(field(await held, "ok"), false);
    assertEquals(cores[1]?.terminated(), true);
    assert(host.agentEndpoint !== "http://evil.example/mcp");
  });
});

Deno.test("watchdog parts: what to do about each error, and the answers the host makes", () => {
  assertEquals(watchdogAction(null), "restart");
  assertEquals(
    watchdogAction(new UnexpectedError({ code: "core.failed", message: "x" })),
    "restart",
  );
  assertEquals(
    watchdogAction(new UnexpectedError({ code: "unexpected", message: "x", part: "core" })),
    "restart",
  );
  assertEquals(watchdogAction(new ArgumentError({ code: "worker.setup", message: "x" })), "stop");
  assertEquals(
    watchdogAction(new InvalidOperationError({ code: "core.stopped", message: "x" })),
    "stop",
  );
  assertEquals(
    watchdogAction(new InvalidOperationError({ code: "core.refused", message: "x" })),
    "restart",
  );
  // A cursor that is no count of events is answered as a page starting out.
  for (const odd of [-1, 1.5, "7", null, { valueOf: () => 3 }, Number.MAX_VALUE, Number.NaN]) {
    assertEquals(heldEventsAnswer(odd, "restarting").cursor, 0, String(odd));
  }
  assertEquals(heldEventsAnswer(12, "stopped"), {
    cursor: 12,
    events: [],
    restart: false,
    core: "stopped",
  });
  assertEquals(withRecovery({ cursor: 1, events: [], restart: true }, "recovered"), {
    cursor: 1,
    events: [],
    restart: true,
    core: "recovered",
  });
  for (const odd of [null, "x", 3, [1]]) assertEquals(withRecovery(odd, "recovered"), odd);
  // The core's answer as JSON text (#1443) stays text, the word added inside it.
  const text = withRecovery('{"cursor":4,"events":[],"restart":false}', "recovered");
  assertEquals(typeof text, "string");
  assertEquals(JSON.parse(String(text)), {
    cursor: 4,
    events: [],
    restart: false,
    core: "recovered",
  });
  for (const odd of ["", "{", "[1]", "null", '"text"', "4"]) {
    assertEquals(withRecovery(odd, "recovered"), odd, odd);
  }
  const hostile = withRecovery('{"__proto__":{"polluted":true},"cursor":1}', "stopped");
  assertEquals(Reflect.get({}, "polluted"), undefined, "nothing from text reaches the prototype");
  assertEquals(typeof hostile, "string");
  const proto = JSON.parse('{"__proto__":{"polluted":true},"cursor":1}');
  const added = withRecovery(proto, "recovered");
  assertEquals(field(added, "core"), "recovered");
  assertEquals(Reflect.get({}, "polluted"), undefined, "nothing reaches Object.prototype");
});

Deno.test("watchdog parts: each window is told once, and a new window nothing of the past", () => {
  const told = new WindowRecoveries();
  assertEquals(told.take("main"), null);
  told.recovered();
  assertEquals(told.take("main"), "recovered");
  assertEquals(told.take("main"), null);
  told.seen("window-3");
  assertEquals(told.take("window-3"), null, "attached after the restart");
  assertEquals(told.take("window-2"), "recovered");
  told.stopped();
  assertEquals(told.take("main"), "stopped");
  told.forget("window-2");
  assertEquals(told.take("window-2"), "stopped");
  for (const name of ["__proto__", "constructor", "toString"]) {
    assertEquals(told.take(name), "stopped", name);
  }
  assertEquals(Reflect.get({}, "main"), undefined);
});
