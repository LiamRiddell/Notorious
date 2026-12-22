/**
 * @module
 *
 * The core host's typed errors (ADR-0321), on a stand-in worker: a core that fails says why as a
 * typed error, which becomes the cause of the `CoreFailed` every waiting and later request is
 * refused with and is logged once; a forged error from the core is refused as unreadable; and a
 * core that stops with nothing typed still fails as `core.failed`, the crash screen's error.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { type HostMessage, NO_EXCHANGE_RATES_SOURCE, NO_FOLDER_DIALOG } from "@notorious/core";
import { isNotoriousError, toWire, UnexpectedError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CoreFailed, type CoreWorkerLike } from "../coreHostTypes.ts";
import { CoreHost } from "../coreHost.ts";
import { readyOnStart } from "./readyOnStart.ts";

/**
 * A stand-in worker the test drives.
 */
function fakeWorker() {
  const sent: HostMessage[] = [];
  const worker: CoreWorkerLike = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: (message) => sent.push(message),
    terminate: () => {},
  };
  const deliver = (data: unknown) => worker.onmessage?.(new MessageEvent("message", { data }));
  return { worker, sent, deliver };
}

/**
 * A host on a stand-in worker that has said it is ready, with its log lines kept.
 */
async function readyHost() {
  const fake = fakeWorker();
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "b",
    agentPort: null,
    dialog: NO_FOLDER_DIALOG,
    rates: NO_EXCHANGE_RATES_SOURCE,
    worker: () => fake.worker,
  });
  await readyOnStart(fake.sent, fake.deliver);
  return { host: await starting, ...fake };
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

Deno.test("a core that fails with a typed error refuses every request with it as the cause", async () => {
  const lines = await logged(async () => {
    const { host, deliver } = await readyHost();
    const waiting = host.snapshot();
    const cause = new UnexpectedError({
      code: "unexpected",
      message: "the core ran out of memory",
      part: "core",
      context: { heapMegabytes: 4_096 },
    });
    deliver({ type: "failed", message: cause.message, error: toWire(cause) });
    const refused = await assertRejects(() => waiting, CoreFailed);
    assertEquals(refused.code, "core.failed");
    assertEquals(refused.severity, "fatal");
    assert(isNotoriousError(refused.cause, "unexpected"));
    assertEquals(refused.cause.recovery, "restart-core");
    assertEquals(refused.cause.context, { heapMegabytes: 4_096 });
    // A later request is refused at once, with the same cause.
    const later = await assertRejects(() => host.closeCheck(), CoreFailed);
    assertEquals(later.cause, refused.cause);
    assertEquals(host.failure?.cause, refused.cause);
    await host.close();
  });
  assertEquals(lines.length, 1);
  assert(lines[0]?.includes("core.failed"));
  assert(lines[0]?.includes("heapMegabytes"));
});

Deno.test("a forged error from the core is refused as unreadable", async () => {
  await logged(async () => {
    const { host, deliver } = await readyHost();
    deliver({
      type: "failed",
      message: "forged",
      error: { kind: "notorious.error", code: "core.failed", recovery: "restart-app" },
    });
    assert(isNotoriousError(host.failure?.cause, "wire.unreadable"));
    await host.close();
  });
});

Deno.test("a core that stops with nothing typed still fails as core.failed", async () => {
  await logged(async () => {
    const { host, worker } = await readyHost();
    worker.onerror?.(new ErrorEvent("error", { message: "boom", cancelable: true }));
    assertEquals(host.failure?.code, "core.failed");
    assertEquals(host.failure?.cause, undefined);
    assertEquals(host.failed, "the core stopped: boom");
    await host.close();
  });
});

Deno.test("a closed core is not logged as a failure", async () => {
  const lines = await logged(async () => {
    const { host, deliver } = await readyHost();
    const closing = host.close();
    // The core answers its close.
    deliver({ type: "reply", id: 1, ok: true, value: null, message: "" });
    await closing;
  });
  assertEquals(lines, []);
});
