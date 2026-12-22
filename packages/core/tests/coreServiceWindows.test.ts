/**
 * The core worker's side of a window beyond the first (#246, ADR-0271), driven with a stand-in
 * core: attaching gives a window its session and its own page bridge, a request carrying the
 * window's name is answered by that bridge alone, the core's refusals reach the host as fixed
 * reasons, a detach ends the bridge before the session, and a window that was never attached or has
 * detached is refused by name. Hostile: window names that are not names, a second attach of one
 * name, an attach while closing, and a session whose save fails.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type CoreStart,
  readHostMessage,
  type Reply,
  type WorkerMessage,
} from "../src/coreMessages.ts";
import { type CoreParts, CoreService, type ServiceBridge } from "../src/coreService.ts";
import { SessionRefusal, WINDOW_GONE } from "../src/windowSession.ts";

const START: CoreStart = {
  type: "start",
  appFolder: "/app",
  person: "Sam",
  home: "/home",
  folderDialog: false,
  build: "b1",
  agentPort: 0,
};

const VAULT = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

/**
 * A page bridge that answers with its own name and records what it was told.
 */
function bridgeNamed(name: string, calls: string[]): ServiceBridge {
  return {
    receive: (message) => Promise.resolve({ from: name, message }),
    // An events answer naming the bridge in its one event, so a test tells which answered.
    next: (cursor) =>
      Promise.resolve({
        cursor: typeof cursor === "number" ? cursor : 0,
        events: [{ type: "event", topic: name, seq: 1, name: "window.named", data: null }],
        restart: false,
      }),
    announceBuild: (build) => void calls.push(`${name} build ${build}`),
    close: () => void calls.push(`${name} bridge.close`),
  };
}

/**
 * A service on a stand-in core that gives windows sessions as the test says.
 */
function windowed(
  options: { open?: (window: string) => Promise<void>; close?: () => Promise<void> } = {},
) {
  // The stand-in core records what the service asks of it; the test steers open and close.
  const calls: string[] = [];
  const posted: WorkerMessage[] = [];
  const parts: CoreParts = {
    core: {
      listen: () => () => {},
      reopenLast: () => Promise.resolve(true),
      snapshot: () => Promise.resolve({}),
      closeCheck: () => Promise.resolve({ unsaved: false, agents: [] }),
      askToClose: () => {},
      windowsChanged: () => {},
      refuseAgents: () => {},
      openWindow: async (window, vault, folder) => {
        calls.push(`open ${window} ${vault} ${folder}`);
        await options.open?.(window);
      },
      closeWindow: async (window) => {
        calls.push(`session end ${window}`);
        await options.close?.();
      },
      close: () => {
        calls.push("core.close");
        return Promise.resolve();
      },
    },
    bridge: bridgeNamed("main", calls),
    bridgeFor: (window) => bridgeNamed(window, calls),
    agents: null,
  };
  const service = new CoreService((message) => posted.push(message), () => Promise.resolve(parts));
  const settle = () => new Promise((done) => setTimeout(done, 0));
  const reply = (id: number): Reply | undefined =>
    posted.find((one): one is Reply => one.type === "reply" && one.id === id);
  return { service, posted, calls, settle, reply };
}

/**
 * A started service.
 */
async function started(options?: Parameters<typeof windowed>[0]) {
  const kit = windowed(options);
  kit.service.receive(START);
  await kit.settle();
  return kit;
}

Deno.test("core service windows: attaching gives a window its session and its own bridge", async () => {
  const { service, calls, settle, reply } = await started();
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  assertEquals(reply(1), { type: "reply", id: 1, ok: true, value: { ok: true }, message: "" });
  assertEquals(calls.includes(`open window-1 ${VAULT} /v`), true);
  // A request with the window's name is answered by its bridge, one without by the first's.
  service.receive({ type: "page.request", id: 2, message: "a", window: "window-1" });
  service.receive({ type: "page.request", id: 3, message: "b" });
  service.receive({ type: "page.request", id: 4, message: "c", window: "main" });
  service.receive({ type: "page.next", id: 5, cursor: 7, window: "window-1" });
  await settle();
  assertEquals(reply(2), {
    type: "reply",
    id: 2,
    ok: true,
    value: { from: "window-1", message: "a" },
    message: "",
  });
  assertEquals(reply(3), {
    type: "reply",
    id: 3,
    ok: true,
    value: { from: "main", message: "b" },
    message: "",
  });
  assertEquals(reply(4), {
    type: "reply",
    id: 4,
    ok: true,
    value: { from: "main", message: "c" },
    message: "",
  });
  // The events answer goes to the host as JSON text (#1443).
  assertEquals(reply(5), {
    type: "reply",
    id: 5,
    ok: true,
    value: JSON.stringify({
      cursor: 7,
      events: [{ type: "event", topic: "window-1", seq: 1, name: "window.named", data: null }],
      restart: false,
    }),
    message: "",
  });
  // A new page build is told to every window's bridge.
  service.receive({ type: "page.build", build: "b2" });
  await settle();
  assertEquals(calls.filter((call) => call.endsWith("build b2")).sort(), [
    "main build b2",
    "window-1 build b2",
  ]);
});

Deno.test("core service windows: the core's refusal reaches the host as one fixed reason", async () => {
  const reasons = ["vault_elsewhere", "too_many_windows", "vault_moved", "unknown_vault"] as const;
  for (const reason of reasons) {
    const { service, settle, reply } = await started({
      open: () => Promise.reject(new SessionRefusal(reason)),
    });
    service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
    await settle();
    assertEquals(reply(1), {
      type: "reply",
      id: 1,
      ok: true,
      value: { ok: false, reason },
      message: "",
    });
    // A refused window has no bridge: its requests are refused by name.
    service.receive({ type: "page.request", id: 2, message: "a", window: "window-1" });
    await settle();
    const refused = reply(2);
    assert(refused !== undefined && !refused.ok);
    assertEquals(refused.message, WINDOW_GONE);
  }
  // Anything else the core threw is a failed open, and its words stay in the core.
  const { service, posted, settle } = await started({
    open: () => Promise.reject(new Error("EPERM: D:\\secret\\vault")),
  });
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  assertEquals(JSON.stringify(posted).includes("secret"), false);
  assertEquals(JSON.stringify(posted).includes("open_failed"), true);
});

Deno.test("core service windows: detaching ends the bridge, then the session, and a gone window is refused", async () => {
  const { service, calls, settle, reply } = await started();
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  service.receive({ type: "window.detach", id: 2, window: "window-1" });
  await settle();
  assertEquals(reply(2), { type: "reply", id: 2, ok: true, value: null, message: "" });
  const at = (call: string) => calls.indexOf(call);
  assert(
    at("window-1 bridge.close") >= 0 && at("window-1 bridge.close") < at("session end window-1"),
  );
  service.receive({ type: "page.request", id: 3, message: "a", window: "window-1" });
  service.receive({ type: "page.next", id: 4, cursor: 1, window: "window-1" });
  await settle();
  for (const id of [3, 4]) {
    const refused = reply(id);
    assert(refused !== undefined && !refused.ok, `request ${id}`);
    assertEquals(refused.message, WINDOW_GONE);
  }
  // The same name may attach again once it has detached.
  service.receive({ type: "window.attach", id: 5, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  assertEquals(reply(5)?.ok, true);
});

Deno.test("core service windows: a save that fails is reported after the bridge and session have ended", async () => {
  const { service, calls, settle, reply } = await started({
    close: () => Promise.reject(new Error("the window's vault could not be saved")),
  });
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  service.receive({ type: "window.detach", id: 2, window: "window-1" });
  await settle();
  const failed = reply(2);
  assert(failed !== undefined && !failed.ok);
  assertEquals(failed.message, "the window's vault could not be saved");
  assertEquals(calls.includes("window-1 bridge.close"), true);
  // The window is gone all the same: the failure is the save's, not a window left half open.
  service.receive({ type: "page.request", id: 3, message: "a", window: "window-1" });
  await settle();
  assertEquals(reply(3)?.message, WINDOW_GONE);
});

Deno.test("core service windows: a name already attached, and an attach while closing, are refused", async () => {
  const { service, settle, reply } = await started();
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  service.receive({ type: "window.attach", id: 2, window: "window-1", vault: VAULT, path: "/v" });
  await settle();
  assertEquals(reply(2)?.value, {
    ok: false,
    reason: "window_exists",
  });
  service.receive({ type: "core.close", id: 3 });
  service.receive({ type: "window.attach", id: 4, window: "window-2", vault: VAULT, path: "/v" });
  await settle();
  assertEquals(reply(4)?.value, { ok: false, reason: "open_failed" });
});

Deno.test("core service windows: a core that serves one window refuses a second by name", async () => {
  const posted: WorkerMessage[] = [];
  const service = new CoreService((message) => posted.push(message), () =>
    Promise.resolve({
      core: {
        listen: () => () => {},
        reopenLast: () => Promise.resolve(true),
        snapshot: () => Promise.resolve({}),
        closeCheck: () => Promise.resolve({}),
        askToClose: () => {},
        windowsChanged: () => {},
        refuseAgents: () => {},
        close: () => Promise.resolve(),
      },
      bridge: bridgeNamed("main", []),
      agents: null,
    }));
  service.receive(START);
  await new Promise((done) => setTimeout(done, 0));
  service.receive({ type: "window.attach", id: 1, window: "window-1", vault: VAULT, path: "/v" });
  await new Promise((done) => setTimeout(done, 0));
  const answered = posted.find((one) => one.type === "reply" && one.id === 1);
  assertEquals(answered?.type === "reply" && answered.value, { ok: false, reason: "open_failed" });
});

Deno.test("core service windows: hostile: window names that are not names are never read", async () => {
  const { service, posted, settle } = await started();
  const before = posted.length;
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Window-1", "a".repeat(41), "../x"]) {
      const messages = [
        { type: "page.request", id: 1, message: "x", window: name },
        { type: "page.next", id: 1, cursor: 1, window: name },
        { type: "window.attach", id: 1, window: name, vault: VAULT, path: "/v" },
        { type: "window.detach", id: 1, window: name },
      ];
      for (const message of messages) {
        // The host's reader refuses a name that is not a window's; the service drops it.
        const read = readHostMessage(message);
        if (name === "constructor" || name === "prototype") assert(read.ok, name);
        else assertEquals(read.ok, false, JSON.stringify(name).slice(0, 40));
        service.receive(message);
      }
    }
  });
  await settle();
  // Only the two valid prototype-like names were answered (each by name, as a gone window).
  assertEquals(posted.length - before, 2 * 4);
});
