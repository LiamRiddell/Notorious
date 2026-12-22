/**
 * The core host's side of opening a vault in a window (#246, ADR-0269), on a stand-in worker:
 * the core's request reaches the window host and its outcome comes back, the host tells the core
 * which vaults other windows hold, the vault on screen reaches the listeners, and what the core
 * sends is read before anything acts on it.
 */
import { assert, assertEquals } from "@std/assert";
import { type HostMessage, NO_EXCHANGE_RATES_SOURCE, NO_FOLDER_DIALOG } from "@notorious/core";
import { CoreHost } from "../coreHost.ts";
import { type CoreWorkerLike, type WindowRequests } from "../coreHostTypes.ts";
import { readyOnStart } from "./readyOnStart.ts";

const ONE = "01JB8Q0000000000000000VMT1";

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
 * A host on a stand-in worker that has said it is ready, with `windows` to open vaults in.
 */
async function readyHost(windows?: WindowRequests) {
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
    ...(windows === undefined ? {} : { windows }),
  });
  await readyOnStart(fake.sent, fake.deliver);
  return { host: await starting, ...fake };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

Deno.test("core host windows: the core's request to open a vault in a window reaches the window host and its outcome comes back", async () => {
  // A window host that opens every vault but the one in a full folder, which is refused.
  const asked: { vault: string; path: string }[] = [];
  const { deliver, sent } = await readyHost({
    available: true,
    open: (request) => {
      asked.push(request);
      return Promise.resolve(
        request.path === "/vaults/full"
          ? { kind: "refused", reason: "too_many_windows" }
          : { kind: "opened" },
      );
    },
  });
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.windows : null, true);
  deliver({ type: "window.open_vault", id: 31, vault: ONE, path: "/vaults/one" });
  deliver({ type: "window.open_vault", id: 32, vault: ONE, path: "/vaults/full" });
  await settle();
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 31, ok: true, value: { kind: "opened" }, message: "" },
    {
      type: "reply",
      id: 32,
      ok: true,
      value: { kind: "refused", reason: "too_many_windows" },
      message: "",
    },
  ]);
  assertEquals(asked.length, 2);
});

Deno.test("core host windows: a host with only its first window tells the core so, and refuses a request", async () => {
  const { deliver, sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.windows : null, false);
  deliver({ type: "window.open_vault", id: 33, vault: ONE, path: "/vaults/one" });
  await settle();
  assertEquals(sent.filter((message) => message.type === "reply"), [
    {
      type: "reply",
      id: 33,
      ok: true,
      value: { kind: "refused", reason: "sessions_unavailable" },
      message: "",
    },
  ]);
});

Deno.test("core host windows: a window host that throws is answered as a failure, never left waiting", async () => {
  const { deliver, sent } = await readyHost({
    available: true,
    open: () => Promise.reject(new Error("no more windows")),
  });
  deliver({ type: "window.open_vault", id: 34, vault: ONE, path: "/vaults/one" });
  await settle();
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 34, ok: false, value: null, message: "no more windows" },
  ]);
});

Deno.test("core host windows: hostile: a request of the wrong shape runs nothing", async () => {
  // The window host counts how often it is asked; it must stay at zero.
  let ran = 0;
  const { deliver, sent } = await readyHost({
    available: true,
    open: () => {
      ran++;
      return Promise.resolve({ kind: "opened" });
    },
  });
  deliver({ type: "window.open_vault", id: 35, vault: "", path: "/v" });
  deliver({ type: "window.open_vault", id: 36, vault: "x".repeat(27), path: "/v" });
  deliver({ type: "window.open_vault", id: 37, vault: ONE, path: "" });
  deliver({ type: "window.open_vault", id: 38, vault: ONE, path: "x".repeat(5_000) });
  deliver({ type: "window.open_vault", id: 39, vault: ONE });
  deliver({ type: "window.open_vault", id: -1, vault: ONE, path: "/v" });
  deliver({ type: "window.open_vault", id: 40, vault: 7, path: "/v" });
  deliver({ type: "window.open_vault", id: 41, vault: ONE, path: "/v", extra: true });
  await settle();
  assertEquals(ran, 0);
  assertEquals(sent.filter((message) => message.type === "reply"), []);
});

Deno.test("core host windows: the host tells the core which vaults other windows hold", async () => {
  const { host, sent } = await readyHost({
    available: true,
    open: () => Promise.resolve({ kind: "opened" }),
  });
  host.announceWindows({ canOpen: true, elsewhere: [ONE] });
  assertEquals(sent.at(-1), { type: "windows.changed", canOpen: true, elsewhere: [ONE] });
});

Deno.test("core host windows: the vault on screen reaches the listeners with its id", async () => {
  const { host, deliver } = await readyHost();
  const heard: { type: string; id?: string }[] = [];
  host.listen((event) => heard.push(event));
  deliver({ type: "event", event: { type: "vault.shown", id: ONE } });
  deliver({ type: "event", event: { type: "vault.shown", id: "x".repeat(40) } });
  deliver({ type: "event", event: { type: "vault.shown", id: 7 } });
  assertEquals(heard, [{ type: "vault.shown", id: ONE }]);
  assert(heard.every((event) => event.type === "vault.shown"));
});
