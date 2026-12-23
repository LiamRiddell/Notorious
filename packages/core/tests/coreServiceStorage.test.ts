/**
 * @module
 * The core started the default way, as the core worker starts it (#1582): the storage prober and
 * the syncs the core service makes reach the core, so testing a backend asks the host to probe it
 * and an open vault's backend asks the host to start its sync. The host is stood in for by a
 * function that answers the core's requests the way `apps/desktop/coreHost.ts` does, and can be
 * made to refuse every probe, as a probe worker that cannot start would.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, present, removeWithRetry } from "#test-kit";
import { APP_SNAPSHOT, type AppSnapshotView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import type { CoreStart, WorkerMessage } from "../src/coreMessages.ts";
import { CoreService } from "../src/coreService.ts";
import { PROBE_UNREACHABLE } from "../src/storageProbePort.ts";
import { SYNC_STAND_INS } from "./syncStandIns.ts";

const S3 = {
  kind: "s3",
  endpoint: "https://s3.eu-west-1.amazonaws.com",
  region: "eu-west-1",
  bucket: "team-notes",
  user: "AKIAEXAMPLE",
  secret: "wJalrXUtnFEMI-SECRETKEY",
} as const;

/**
 * How the stood-in host answers a probe: the outcome its probe worker gave, or a refusal of the
 * request itself.
 */
type ProbeAnswer = { readonly outcome: unknown } | { readonly refused: string };

/**
 * A core service on the real parts, with a stood-in host that keeps secrets in a map, answers
 * each probe with `probe` and starts and stops every sync it is asked to, recording each message.
 */
function hostedService(probe: ProbeAnswer) {
  const posted: WorkerMessage[] = [];
  const kept = new Map<string, string>();
  let service: CoreService | null = null;
  const answer = (id: number, ok: boolean, value: unknown, message = "") =>
    queueMicrotask(() => service?.receive({ type: "reply", id, ok, value, message }));
  service = new CoreService(
    (message) => {
      posted.push(message);
      // The host answers each of the core's requests on a later turn, as a thread would.
      if (message.type === "secret.get") answer(message.id, true, kept.get(message.target) ?? null);
      if (message.type === "secret.put") kept.set(message.target, message.secret);
      if (message.type === "secret.remove") kept.delete(message.target);
      if (message.type === "secret.put" || message.type === "secret.remove") {
        answer(message.id, true, null);
      }
      if (message.type === "storage.sync.start" || message.type === "storage.sync.stop") {
        answer(message.id, true, null);
      }
      if (message.type === "storage.probe") {
        if ("refused" in probe) answer(message.id, false, null, probe.refused);
        else answer(message.id, true, probe.outcome);
      }
      // The sync plugin's commands, as the app composes the core with them (ADR-0383).
    },
    undefined,
    { commands: [SYNC_STAND_INS] },
  );
  return { service, posted };
}

/**
 * The value of a page reply that succeeded, or undefined for any other.
 */
function readPageValue(reply: unknown): unknown {
  if (typeof reply !== "object" || reply === null || !("ok" in reply) || reply.ok !== true) {
    return undefined;
  }
  return "value" in reply ? reply.value : undefined;
}

/**
 * Sends one Core API request through the service and answers the app the page's reply holds.
 */
async function request(
  hosted: ReturnType<typeof hostedService>,
  id: number,
  method: string,
  params: unknown,
): Promise<AppSnapshotView> {
  hosted.service.receive({
    type: "page.request",
    id,
    message: { type: "request", id, method, params },
  });
  const reply = await eventually(
    () => hosted.posted.find((message) => message.type === "reply" && message.id === id),
    `the reply to ${method}`,
  );
  assert(reply.type === "reply" && reply.ok, `${method} reached the core`);
  const page = check(APP_SNAPSHOT, readPageValue(reply.value));
  assert(page.ok, `${method} answered the app`);
  return page.value;
}

/**
 * Starts the service in a scratch folder with the host offering credentials, probes and syncs,
 * makes a vault, adds an S3 backend to it, tests the backend and closes the core. Answers every
 * message the core posted and the app as the page saw it after the test.
 */
async function addAndTest(
  probe: ProbeAnswer,
): Promise<{ posted: WorkerMessage[]; tested: AppSnapshotView }> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-core-storage-" }));
  const hosted = hostedService(probe);
  const start: CoreStart = {
    type: "start",
    appFolder: `${folder}/app`,
    person: "Sam",
    home: folder,
    folderDialog: false,
    build: "b1",
    agentPort: null,
    credentials: true,
    storageProbes: true,
    storageSyncs: true,
    // Storage sync is held in the alpha (ADR-0424), so it is turned on as a developer would: asked
    // for by name, in a development run with the developer switch.
    plugins: "sync",
    development: true,
    unreleasedPlugins: true,
  };
  try {
    hosted.service.receive(start);
    await eventually(() => hosted.posted.some((message) => message.type === "ready"), "ready");
    const create = { name: "Plans", location: folder };
    await request(hosted, 1, "command.run", { command: "app.vault.create", input: create });
    const added = await request(hosted, 2, "command.run", {
      command: "app.storage.add",
      input: S3,
    });
    const input = { backend: present(added.storage?.backends[0]).id };
    const tested = await request(hosted, 3, "command.run", { command: "app.storage.test", input });
    return { posted: hosted.posted, tested };
  } finally {
    hosted.service.receive({ type: "core.close", id: 99 });
    await eventually(
      () => hosted.posted.some((message) => message.type === "reply" && message.id === 99),
      "the core closed",
    );
    await removeWithRetry(folder);
  }
}

Deno.test("core service: the default starter hands the core the host's prober and syncs", async () => {
  const { posted, tested } = await addAndTest({
    outcome: { ok: true, state: null, reason: null },
  });
  const probes = posted.filter((message) => message.type === "storage.probe");
  assertEquals(probes.length, 1, "the backend's test went to the host");
  const probe = present(probes[0]);
  assert(probe.type === "storage.probe");
  assertEquals([probe.backend.endpoint, probe.backend.bucket], [S3.endpoint, S3.bucket]);
  const starts = posted.filter((message) => message.type === "storage.sync.start");
  assertEquals(starts.length, 1, "the open vault's backend syncs through the host");
  assert(posted.some((message) => message.type === "storage.sync.stop"), "closing stops it");
  assertEquals(present(tested.storage?.backends[0]).status.reason, null);
});

Deno.test("core service: fault: a host that refuses every probe leaves the core running, and the backend says so calmly", async () => {
  const { posted, tested } = await addAndTest({ refused: "the probe worker could not start" });
  assert(posted.some((message) => message.type === "ready"), "the core started");
  assertEquals(posted.filter((message) => message.type === "failed"), []);
  const status = present(tested.storage?.backends[0]).status;
  assertEquals([status.state, status.reason], ["offline", PROBE_UNREACHABLE]);
  const shown = JSON.stringify(tested);
  assert(!shown.includes("probe worker"), "the host's own words stay out");
  assert(!shown.includes(S3.secret), "the secret never shows");
  assert(posted.some((message) => message.type === "storage.sync.start"), "the sync still runs");
});
