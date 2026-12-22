/**
 * @module
 *
 * The host's side of the crash log (#1272, ADR-0322), on a stand-in worker: a core that fails
 * is written to the log with the core's own error as its cause, and the crash screen's
 * `app.crash.read` is answered from the log while the core cannot answer; any other request is
 * still refused, a request that only looks like a read is never answered from the log, and a
 * closed core is no crash. The platform name reported in each entry is checked here too.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { crashLogReadSchema } from "@notorious/protocol/crashLog";
import {
  type CrashFiles,
  CrashLog,
  type HostMessage,
  NO_EXCHANGE_RATES_SOURCE,
  NO_FOLDER_DIALOG,
} from "@notorious/core";
import { toWire, UnexpectedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CoreHost } from "../coreHost.ts";
import { type CoreWorkerLike } from "../coreHostTypes.ts";
import { platformName } from "../window.ts";
import { readyOnStart } from "./readyOnStart.ts";

/**
 * The crash log's files in memory.
 */
function memoryFiles(): CrashFiles & { readonly files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    names: () => Promise.resolve([...files.keys()]),
    read: (name) => Promise.resolve(files.get(name) ?? null),
    write: (name, text) => {
      files.set(name, text);
      return Promise.resolve();
    },
    remove: (name) => {
      files.delete(name);
      return Promise.resolve();
    },
  };
}

/**
 * A host on a stand-in worker that has said it is ready, writing to a crash log in memory.
 */
async function readyHost() {
  // A worker that keeps what the host sends it.
  const sent: HostMessage[] = [];
  const worker: CoreWorkerLike = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: (message) => sent.push(message),
    terminate: () => {},
  };
  // The host's own log, in memory.
  const files = memoryFiles();
  const crashLog = new CrashLog({ files, writer: "host", version: "0.8.0", report: () => {} });
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "b",
    agentPort: null,
    dialog: NO_FOLDER_DIALOG,
    rates: NO_EXCHANGE_RATES_SOURCE,
    worker: () => worker,
    crashLog,
    platform: "Windows 11 (26200)",
  });
  const deliver = (data: unknown) => worker.onmessage?.(new MessageEvent("message", { data }));
  await readyOnStart(sent, deliver);
  return { host: await starting, deliver, sent, files, crashLog };
}

/**
 * The page's request for the crash log.
 */
function crashRead(id: number): unknown {
  return {
    type: "request",
    id,
    method: "command.run",
    params: { command: "app.crash.read", input: {} },
  };
}

Deno.test("crash log host: a failed core is logged, and the crash screen reads it from the host", async () => {
  const restore = routeErrorLog(() => {});
  try {
    const { host, deliver, sent, crashLog } = await readyHost();
    const start = sent.find((message) => message.type === "start");
    assertEquals(Reflect.get(Object(start), "platform"), "Windows 11 (26200)");
    const cause = new UnexpectedError({
      code: "unexpected",
      message: "out of memory",
      part: "core",
    });
    deliver({ type: "failed", message: cause.message, error: toWire(cause) });
    const reply = await host.receive(crashRead(7));
    assertEquals(Reflect.get(Object(reply), "id"), 7);
    assertEquals(Reflect.get(Object(reply), "ok"), true);
    const read = check(crashLogReadSchema(), Reflect.get(Object(reply), "value"));
    assert(read.ok);
    assertEquals(read.value.unseen, 1);
    assertEquals(read.value.entries[0]?.code, "core.failed");
    assertEquals(read.value.entries[0]?.did, "none");
    assert(read.value.entries[0]?.technical.includes("out of memory"), "the core's own error");
    // Any other request is refused as before.
    const refused = await host.receive({ type: "request", id: 8, method: "app.state", params: {} });
    assertEquals(Reflect.get(Object(refused), "ok"), false);
    await host.close();
    await crashLog.settled();
  } finally {
    restore();
  }
});

Deno.test("crash log host: requests that only look like a read are refused, never answered from the log", async () => {
  const restore = routeErrorLog(() => {});
  try {
    const { host, deliver } = await readyHost();
    deliver({ type: "failed", message: "gone" });
    // Each is not the page's read: wrong shape, another command, another method, a bad id.
    for (
      const odd of [
        null,
        "app.crash.read",
        { id: 1, method: "command.run", params: { command: "app.crash.clear" } },
        { id: 2, method: "command.runs", params: { command: "app.crash.read" } },
        { id: -1, method: "command.run", params: { command: "app.crash.read" } },
        { id: 3, method: "command.run", params: "app.crash.read" },
        JSON.parse(
          '{"id":4,"method":"command.run","params":{"__proto__":{"command":"app.crash.read"}}}',
        ),
      ]
    ) {
      const reply = await host.receive(odd);
      assertEquals(Reflect.get(Object(reply), "ok"), false, JSON.stringify(odd));
    }
    await host.close();
  } finally {
    restore();
  }
});

Deno.test("crash log host: a running core answers the read itself, and a closed core is no crash", async () => {
  const { host, sent, deliver, files, crashLog } = await readyHost();
  // While the core runs, the read is the core's to answer.
  const reading = host.receive(crashRead(3));
  const forwarded = sent.find((message) => message.type === "page.request");
  assert(forwarded !== undefined, "the read went to the core");
  const answer = { type: "reply", id: 3, ok: true, value: "from the core" };
  deliver({
    type: "reply",
    id: Reflect.get(forwarded, "id"),
    ok: true,
    value: answer,
    message: "",
  });
  assertEquals(await reading, answer);
  const closing = host.close();
  const close = sent.find((message) => message.type === "core.close");
  deliver({
    type: "reply",
    id: Reflect.get(Object(close), "id"),
    ok: true,
    value: null,
    message: "",
  });
  await closing;
  await crashLog.settled();
  assertEquals([...files.files.keys()], [], "closing is no crash");
});

Deno.test("platform: Windows 11 is told by its build, and an odd release is said safely or not at all", () => {
  assertEquals(platformName("windows", "10.0.26200"), "Windows 11 (26200)");
  assertEquals(platformName("windows", "10.0.19045"), "Windows 10 (19045)");
  assertEquals(platformName("windows", "odd"), "Windows (odd)");
  assertEquals(platformName("darwin", "24.1.0"), "macOS 24.1.0");
  assertEquals(platformName("linux", "6.8.0-45-generic"), "Linux 6.8.0-45-generic");
  assertEquals(platformName("freebsd", "14.0"), undefined);
  assertEquals(platformName("windows", ""), "Windows", "without the release, the name alone");
  assertEquals(platformName("darwin", ""), "macOS");
  assertEquals(platformName("linux", "<script>‮"), "Linux script");
  assert((platformName("linux", "9".repeat(500)) ?? "").length <= 60);
});
