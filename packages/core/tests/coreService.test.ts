/**
 * The core worker's side of the conversation with the shell host (#260), driven directly
 * with a stand-in core, so the paths a real core rarely takes are reached: requests before
 * the core starts, a second start, a start that fails, and a dialog the host refuses.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { InvalidOperationError, isNotoriousError, toWire } from "@notorious/validation/errors";
import type { CoreStart, WorkerMessage } from "../src/coreMessages.ts";
import { agentThreads, type CoreParts, CoreService, HOST_EVENTS } from "../src/coreService.ts";
import { MAX_AGENT_ACTIVITY } from "@notorious/mcp-gateway";
import type { FolderDialogPort } from "../src/folderDialogPort.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import type { TurnReport } from "../src/turnSourcePort.ts";
import { type SecretPort, SECRETS_FAILED } from "../src/secretPort.ts";
import type { WindowPort } from "../src/windowPort.ts";
import type { AppEvent } from "../src/appCoreTypes.ts";
import { KvAppState } from "@notorious/vault";
import { fromWire, toLogEntry } from "@notorious/validation/errorReports";

const START: CoreStart = {
  type: "start",
  appFolder: "/app",
  person: "Sam",
  home: "/home",
  folderDialog: true,
  build: "b1",
  agentPort: 0,
};

/**
 * A stand-in core and bridge: they answer a fixed state, record what the service asked of
 * them, and let the test send an event.
 */
function standIns() {
  const calls: string[] = [];
  const listeners = new Set<(event: AppEvent) => void>();
  let dialog: FolderDialogPort | null = null;
  let models: ModelSource | null = null;
  let windows: WindowPort | null = null;
  let secrets: SecretPort | null = null;
  // The core answers fixed values and records the calls that change something; the bridge
  // echoes each page request back so the reply can be checked.
  const core = {
    listen: (listener: (event: AppEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reopenLast: () => Promise.resolve(true),
    snapshot: () => Promise.resolve({ working: [] }),
    closeCheck: () => Promise.resolve({ unsaved: false, agents: [] }),
    askToClose: () => calls.push("askToClose"),
    windowsChanged: (state: { canOpen: boolean; elsewhere: readonly string[] }) =>
      calls.push(`windows ${state.canOpen} ${state.elsewhere.join(",")}`),
    setPowerSaving: (saving: boolean) => calls.push(`power ${saving}`),
    refuseAgents: () => calls.push("refuseAgents"),
    close: () => {
      calls.push("core.close");
      return Promise.resolve();
    },
  };
  const bridge = {
    receive: (message: unknown) => Promise.resolve({ echoed: message }),
    next: () => Promise.resolve({ cursor: 0, events: [], restart: true }),
    announceBuild: (build: string) => calls.push(`build ${build}`),
    close: () => calls.push("bridge.close"),
  };
  const appState = { close: () => calls.push("appState.close") };
  const parts = (): CoreParts => ({ core, bridge, agents: null, appState });
  return {
    calls,
    emit: (event: AppEvent) => listeners.forEach((listener) => listener(event)),
    dialog: () => dialog,
    models: () => models,
    windows: () => windows,
    secrets: () => secrets,
    starter: (
      _start: CoreStart,
      given: FolderDialogPort,
      _rates?: unknown,
      askable?: ModelSource,
      _embeds?: unknown,
      asked?: WindowPort,
      _renders?: unknown,
      _releases?: unknown,
      kept?: SecretPort,
    ) => {
      dialog = given;
      models = askable ?? null;
      windows = asked ?? null;
      secrets = kept ?? null;
      calls.push("start");
      return Promise.resolve(parts());
    },
  };
}

/**
 * A service on stand-ins, with every message it posted.
 */
function service(starter = standIns().starter) {
  const posted: WorkerMessage[] = [];
  const core = new CoreService((message) => posted.push(message), starter);
  return { core, posted, settle: () => new Promise((resolve) => setTimeout(resolve, 0)) };
}

Deno.test("core service: requests before the core starts are answered with why", async () => {
  const { core, posted, settle } = service();
  core.receive({ type: "core.snapshot", id: 1 });
  core.receive({ type: "page.request", id: 2, message: {} });
  await settle();
  assertEquals(posted.map((message) => message.type === "reply" && message.ok), [false, false]);
  assert(JSON.stringify(posted).includes("has not started"));
});

Deno.test("core service: starts once, says ready, and forwards only the events the host hears", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive(START);
  core.receive(START);
  await settle();
  assertEquals(stand.calls.filter((call) => call === "start").length, 1);
  assertEquals(posted[0], { type: "ready", agentEndpoint: null });
  stand.emit({ type: "app.changed" });
  stand.emit({ type: "agent.approvals", approvals: [] });
  assertEquals(posted.filter((message) => message.type === "event").length, 1);
  assertEquals(HOST_EVENTS.has("boards.working"), true);
});

Deno.test("core service: a start that fails is told to the host by name", async () => {
  const { core, posted, settle } = service(() => Promise.reject(new Error("the disk is full")));
  core.receive(START);
  await settle();
  assertEquals(posted.length, 1);
  const [failed] = posted;
  assertEquals(failed?.type, "failed");
  // The words, and the typed error behind them, which the host reads back through its schema.
  if (failed?.type !== "failed") {
    throw new InvalidOperationError({ message: "the host was not told the start failed" });
  }
  assertEquals(failed.message, "the disk is full");
  const error = fromWire(failed.error);
  assertEquals(error.code, "unexpected");
  assertEquals(error.part, "core");
  assertEquals(error.recovery, "restart-core");
  assertEquals(error.message, "the disk is full");
});

Deno.test("core service: page requests, builds and closing reach the core", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive(START);
  await settle();
  core.receive({ type: "page.request", id: 3, message: { type: "request", id: 1 } });
  core.receive({ type: "page.build", build: "b2" });
  core.receive({ type: "core.askToClose" });
  core.receive({ type: "core.close", id: 4 });
  await settle();
  await settle();
  const replies = posted.filter((message) => message.type === "reply");
  assertEquals(replies[0], {
    type: "reply",
    id: 3,
    ok: true,
    value: { echoed: { type: "request", id: 1 } },
    message: "",
  });
  // The app state is let go last, after the core wrote its clean exit into it.
  assertEquals(stand.calls, [
    "start",
    "build b2",
    "askToClose",
    "bridge.close",
    "refuseAgents",
    "core.close",
    "appState.close",
  ]);
});

Deno.test("core service: the folder dialog asks the host, and a refusal reaches the core as an error", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive(START);
  await settle();
  const dialog = stand.dialog();
  assert(dialog !== null && dialog.available);
  const choosing = dialog.choose({ title: "Pick", startIn: null });
  const asked = posted.find((message) => message.type === "dialog.choose");
  assert(asked !== undefined && asked.type === "dialog.choose");
  core.receive({ type: "reply", id: asked.id, ok: true, value: "D:/Vaults", message: "" });
  assertEquals(await choosing, "D:/Vaults");
  const showing = dialog.show("D:/Vaults");
  const show = posted.find((message) => message.type === "dialog.show");
  assert(show !== undefined && show.type === "dialog.show");
  core.receive({ type: "reply", id: show.id, ok: false, value: null, message: "no Explorer" });
  await assertRejects(() => showing, Error, "no Explorer");
});

Deno.test("core service: a link asks the host to open it, and only a plain yes is opened (ADR-0676)", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, links: true });
  await settle();
  const dialog = stand.dialog();
  assert(dialog !== null && dialog.open !== undefined && dialog.linksAvailable === true);
  const answers: unknown[] = [true, false, null, 1, "true", { shown: true }, undefined];
  const expected = [true, false, false, false, false, false, false];
  for (const [index, answer] of answers.entries()) {
    const opening = dialog.open("https://example.com/");
    const asked = posted.filter((message) => message.type === "dialog.open").at(-1);
    assert(asked !== undefined && asked.type === "dialog.open");
    assertEquals(asked.url, "https://example.com/");
    core.receive({ type: "reply", id: asked.id, ok: true, value: answer, message: "" });
    assertEquals(await opening, expected[index], `answer ${index}`);
  }
  // A host that could not open it says why, and the core hears an error.
  const failing = dialog.open("mailto:sam@example.com");
  const asked = posted.filter((message) => message.type === "dialog.open").at(-1);
  assert(asked !== undefined && asked.type === "dialog.open");
  core.receive({ type: "reply", id: asked.id, ok: false, value: null, message: "no browser" });
  await assertRejects(() => failing, Error, "no browser");
});

Deno.test("core service: a host with no link library is never asked to open a link", async () => {
  for (const start of [START, { ...START, links: false }, { ...START, folderDialog: false }]) {
    const stand = standIns();
    const { core, posted, settle } = service(stand.starter);
    core.receive(start);
    await settle();
    const dialog = stand.dialog();
    assert(dialog !== null && dialog.open !== undefined);
    assertEquals(dialog.linksAvailable, false);
    await assertRejects(
      () => dialog.open?.("https://example.com/") ?? Promise.resolve(true),
      Error,
    );
    assertEquals(posted.some((message) => message.type === "dialog.open"), false);
  }
});

Deno.test("core service: macOS and Linux open links with no folder dialog (ADR-0676)", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, folderDialog: false, links: true });
  await settle();
  const dialog = stand.dialog();
  assert(dialog !== null && dialog.open !== undefined);
  assertEquals([dialog.available, dialog.linksAvailable], [false, true]);
  const opening = dialog.open("https://example.com/");
  const asked = posted.find((message) => message.type === "dialog.open");
  assert(asked !== undefined && asked.type === "dialog.open");
  core.receive({ type: "reply", id: asked.id, ok: true, value: true, message: "" });
  assertEquals(await opening, true);
});

Deno.test("core service: the free space of an export folder's drive asks the host; an odd answer is not known (#1381)", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive(START);
  await settle();
  const dialog = stand.dialog();
  assert(dialog !== null && dialog.freeSpace !== undefined);
  const answers: unknown[] = [6 * 1024 ** 3, null, -1, 0.5, "100", Number.NaN, { free: 1 }];
  const expected = [6 * 1024 ** 3, null, null, null, null, null, null];
  for (const [index, answer] of answers.entries()) {
    const asking = dialog.freeSpace("D:/Exports");
    const asked = posted.filter((message) => message.type === "dialog.space").at(-1);
    assert(asked !== undefined && asked.type === "dialog.space");
    assertEquals(asked.folder, "D:/Exports");
    core.receive({ type: "reply", id: asked.id, ok: true, value: answer, message: "" });
    assertEquals(await asking, expected[index], `answer ${index}`);
  }
  // A host that could not ask says why, and the export goes on without it (exportThread.ts).
  const failing = dialog.freeSpace("D:/Exports");
  const asked = posted.filter((message) => message.type === "dialog.space").at(-1);
  assert(asked !== undefined && asked.type === "dialog.space");
  core.receive({ type: "reply", id: asked.id, ok: false, value: null, message: "no drive" });
  await assertRejects(() => failing, Error, "no drive");
});

Deno.test("core service: a question to a model asks the host, and only a fixed outcome comes back", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, models: true });
  await settle();
  const source = stand.models();
  assert(source !== null);
  assert(source.available);
  const call = {
    endpoint: "https://models.example.com/v1",
    model: "gpt",
    key: "sk-KEY",
    messages: [{ role: "user", content: "hi" }],
  } as const;
  const asking = source.complete(call);
  const asked = posted.find((message) => message.type === "model.complete");
  assert(asked !== undefined && asked.type === "model.complete");
  assertEquals(asked.key, "sk-KEY");
  core.receive({
    type: "reply",
    id: asked.id,
    ok: true,
    value: { ok: true, text: "Yes" },
    message: "",
  });
  assertEquals(await asking, { ok: true, text: "Yes" });
  // A host that fails, or answers a reason of its own making, reads as unreachable.
  const unreachable = { ok: false, reason: "The provider could not be reached." } as const;
  const failing = source.complete(call);
  const second = posted.findLast((message) => message.type === "model.complete");
  assert(second !== undefined && second.type === "model.complete");
  core.receive({ type: "reply", id: second.id, ok: false, value: null, message: "leaked sk-KEY" });
  assertEquals(await failing, unreachable);
  const forged = source.complete(call);
  const third = posted.findLast((message) => message.type === "model.complete");
  assert(third !== undefined && third.type === "model.complete");
  core.receive({
    type: "reply",
    id: third.id,
    ok: true,
    value: { ok: false, reason: "Visit evil.example" },
    message: "",
  });
  assertEquals(await forged, unreachable);
  // Without the host's grant, nothing is posted at all.
  const before = posted.length;
  const none = standIns();
  const bare = service(none.starter);
  bare.core.receive(START);
  await bare.settle();
  assertEquals(bare.posted.filter((message) => message.type === "model.complete"), []);
  assertEquals(posted.length, before);
});

Deno.test("core service: a discovery asks the host, and only a read list or one fixed reason comes back", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, models: true });
  await settle();
  const source = stand.models();
  assert(source !== null && source.discover !== undefined);
  const call = {
    endpoint: "https://models.example.com/v1",
    kind: "hosted",
    key: "sk-KEY",
  } as const;
  const asking = source.discover(call);
  const asked = posted.find((message) => message.type === "model.discover");
  assert(asked !== undefined && asked.type === "model.discover");
  assertEquals([asked.endpoint, asked.kind, asked.key], [call.endpoint, "hosted", "sk-KEY"]);
  core.receive({
    type: "reply",
    id: asked.id,
    ok: true,
    value: { offered: true, models: ["m1", "__proto__", "m1"], truncated: false },
    message: "",
  });
  assertEquals(await asking, { offered: true, models: ["m1"], truncated: false });
  // A host that fails reads as unreachable, with nothing of its message; so does a forged reason.
  const unreachable = { offered: false, reason: "unreachable" } as const;
  const failing = source.discover(call);
  const second = posted.findLast((message) => message.type === "model.discover");
  assert(second !== undefined && second.type === "model.discover");
  core.receive({ type: "reply", id: second.id, ok: false, value: null, message: "leaked sk-KEY" });
  assertEquals(await failing, unreachable);
  const forged = source.discover(call);
  const third = posted.findLast((message) => message.type === "model.discover");
  assert(third !== undefined && third.type === "model.discover");
  core.receive({
    type: "reply",
    id: third.id,
    ok: true,
    value: { offered: false, reason: "Visit evil.example" },
    message: "",
  });
  assertEquals(await forged, unreachable);
  // Without the host's grant, nothing is posted at all.
  const none = standIns();
  const bare = service(none.starter);
  bare.core.receive(START);
  await bare.settle();
  const unavailable = none.models();
  assert(unavailable !== null && unavailable.discover !== undefined);
  assertEquals(await unavailable.discover(call), unreachable);
  assertEquals(bare.posted.filter((message) => message.type === "model.discover"), []);
});

Deno.test("core service: a secret is kept, read and deleted through the host, and only a fixed sentence fails", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, credentials: true });
  await settle();
  const port = stand.secrets();
  assert(port !== null && port.available);
  const target = "Notorious/model/01JB8Q00000000000000000MD1";
  const last = () => posted.at(-1);
  const keeping = port.put(target, "sk-KEY");
  const put = last();
  assert(put?.type === "secret.put");
  assertEquals([put.target, put.secret], [target, "sk-KEY"]);
  core.receive({ type: "reply", id: put.id, ok: true, value: null, message: "" });
  await keeping;
  const reading = port.get(target);
  const get = last();
  assert(get?.type === "secret.get");
  core.receive({ type: "reply", id: get.id, ok: true, value: "sk-KEY", message: "" });
  assertEquals(await reading, "sk-KEY");
  const removing = port.remove(target);
  const remove = last();
  assert(remove?.type === "secret.remove");
  core.receive({ type: "reply", id: remove.id, ok: true, value: null, message: "" });
  await removing;
  // A refusal in the host's words, or an answer that is not a secret, is the one fixed sentence.
  const refused = port.put(target, "sk-KEY");
  const second = last();
  assert(second?.type === "secret.put");
  core.receive({ type: "reply", id: second.id, ok: false, value: null, message: "leaked sk-KEY" });
  const failure = await assertRejects(() => refused);
  assertEquals(failure instanceof Error ? failure.message : "", SECRETS_FAILED);
  // The host's words are not kept as the cause either (#1646): only safe facts are.
  assert(isNotoriousError(failure, "key.store-failed"));
  assertEquals(failure.cause, undefined);
  assertEquals(failure.context["store"], "credentialStore");
  assertEquals(failure.context["request"], "put");
  assertFalse(JSON.stringify(toWire(failure)).includes("sk-KEY"));
  assertFalse(JSON.stringify(toLogEntry(failure)).includes("sk-KEY"));
  for (const answer of [3, { secret: "x" }, "x".repeat(1_281), "a\uD800"]) {
    const asking = port.get(target);
    const asked = last();
    assert(asked?.type === "secret.get");
    core.receive({ type: "reply", id: asked.id, ok: true, value: answer, message: "" });
    await assertRejects(() => asking, Error, SECRETS_FAILED);
  }
});

Deno.test("core service: hostile: a name that is not one of Notorious's, or a secret too long, never reaches the host", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, credentials: true });
  await settle();
  const port = stand.secrets();
  assert(port !== null);
  const before = posted.length;
  const target = "Notorious/model/01JB8Q00000000000000000MD1";
  for (
    const word of [...PROTOTYPE_WORDS, "Other/model/x", `${target}/..`, "Notorious/model/\u0430"]
  ) {
    await assertRejects(() => port.get(word), Error, SECRETS_FAILED);
    await assertRejects(() => port.remove(word), Error, SECRETS_FAILED);
    await assertRejects(() => port.put(word, "sk-KEY"), Error, SECRETS_FAILED);
  }
  await assertRejects(() => port.put(target, "x".repeat(1_281)), Error, SECRETS_FAILED);
  await assertRejects(() => port.put(target, ""), Error, SECRETS_FAILED);
  assertEquals(posted.length, before, "nothing was posted");
  // Without the host's grant, nothing is posted at all, and every request is refused.
  const none = standIns();
  const bare = service(none.starter);
  bare.core.receive(START);
  await bare.settle();
  const unavailable = none.secrets();
  assert(unavailable !== null && !unavailable.available);
  await assertRejects(() => unavailable.get(target));
  assertEquals(bare.posted.filter((message) => message.type.startsWith("secret.")), []);
});

Deno.test("core service: hostile: unreadable messages from the host are dropped and change nothing", async () => {
  const { core, posted, settle } = service();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      core.receive({ type: word, id: 1 });
      core.receive(JSON.parse(`{"type":"core.snapshot","id":1,"${word}":true}`));
    }
    core.receive(null);
    core.receive({ type: "core.snapshot", id: -1 });
    core.receive({ type: "core.snapshot", id: 2 ** 53 });
    core.receive({ type: "page.build", build: "x".repeat(300) });
    core.receive({ type: "start", appFolder: "", person: "a", home: "b" });
  });
  await settle();
  assertEquals(posted, []);
});

Deno.test("core service: closing lets a page request still running finish first", async () => {
  // A bridge whose page request waits on `slow`, so the close arrives while it runs.
  const stand = standIns();
  let finish = () => {};
  const slow = new Promise<void>((resolve) => (finish = resolve));
  const { core, posted, settle } = service(async (start, dialog) => {
    const parts = await stand.starter(start, dialog);
    const receive = async (message: unknown) => {
      await slow;
      stand.calls.push("write done");
      return { echoed: message };
    };
    return { ...parts, bridge: { ...parts.bridge, receive } };
  });
  core.receive(START);
  await settle();
  core.receive({ type: "page.request", id: 1, message: "write" });
  core.receive({ type: "core.close", id: 2 });
  await settle();
  assertEquals(stand.calls.includes("core.close"), false, "the close waits for the write");
  finish();
  await settle();
  await settle();
  assertEquals(stand.calls.slice(-5), [
    "write done",
    "bridge.close",
    "refuseAgents",
    "core.close",
    "appState.close",
  ]);
  assertEquals(posted.filter((message) => message.type === "reply").length, 2);
});

Deno.test("core service: quitting refuses agents waiting for the person before the agent endpoint closes", async () => {
  // An agent endpoint whose close records when it ran (#844).
  const stand = standIns();
  const agents = {
    url: "http://127.0.0.1:1/mcp",
    close: () => {
      stand.calls.push("agents.close");
      return Promise.resolve();
    },
  };
  const { core, settle } = service(async (start, dialog) => ({
    ...(await stand.starter(start, dialog)),
    agents,
  }));
  core.receive(START);
  await settle();
  core.receive({ type: "core.close", id: 1 });
  core.receive({ type: "core.close", id: 2 });
  await settle();
  await settle();
  assertEquals(stand.calls.slice(1), [
    "bridge.close",
    "refuseAgents",
    "agents.close",
    "core.close",
    "appState.close",
  ]);
});

Deno.test("core service: the thread tools post as the agent and read activity in short pages", async () => {
  // A stand-in core that records what the runner asks of it.
  const asked: unknown[] = [];
  const runner = agentThreads({
    threadPost: (post, vault) => {
      asked.push(["post", post, vault]);
      return Promise.resolve({
        id: "m",
        author: post.author,
        at: 1,
        kind: post.kind,
        text: post.text,
      });
    },
    threadRead: (thread, before, limit, vault) => {
      asked.push(["read", thread, before, limit, vault]);
      return Promise.resolve({ messages: [], more: false });
    },
    agentActivity: (filter, vault) => {
      asked.push(["activity", filter, vault]);
      return Promise.resolve({ entries: [], threads: [], states: [] });
    },
    agentMessage: () => Promise.resolve("refused"),
  });
  await runner.post("t1", "hello", "message", "Scout", "v1");
  await runner.read("t1", null, 20, null);
  await runner.activity({ board: "b", thread: null, before: null, limit: 10_000 }, null);
  assertEquals(asked, [
    ["post", {
      thread: "t1",
      text: "hello",
      kind: "message",
      author: { kind: "agent", name: "Scout" },
    }, "v1"],
    ["read", "t1", null, 20, null],
    [
      "activity",
      {
        board: "b",
        thread: null,
        writer: null,
        name: null,
        before: null,
        limit: MAX_AGENT_ACTIVITY,
      },
      null,
    ],
  ]);
});

Deno.test("core service: the real parts let the app state file go on close, and once only", async () => {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-core-service-" });
  try {
    const posted: WorkerMessage[] = [];
    const core = new CoreService((message) => posted.push(message));
    core.receive({ ...START, appFolder, home: appFolder });
    // The close must reach a started core: one sent while it starts is refused, and the core
    // goes on starting with the state file open (#1260). A start that fails says so by name.
    await eventually(() => {
      const failed = posted.find((message) => message.type === "failed");
      if (failed !== undefined && failed.type === "failed") {
        throw new InvalidOperationError({ message: `the core failed to start: ${failed.message}` });
      }
      return posted.some((message) => message.type === "ready");
    }, "the core starting");
    core.receive({ type: "core.close", id: 9 });
    core.receive({ type: "core.close", id: 10 });
    const replies = await eventually(() => {
      const found = posted.filter((message) => message.type === "reply");
      return found.length >= 2 && found;
    }, "both closes answered");
    assertEquals(
      replies.map((reply) => reply.type === "reply" && [reply.id, reply.ok]),
      [[9, true], [10, true]],
    );
    // The state file is closed: opening it again here would fail while another handle held it
    // on Windows, and the folder removes cleanly everywhere.
    const again = await KvAppState.open(appFolder);
    again.close();
    again.close();
  } finally {
    await Deno.remove(appFolder, { recursive: true });
  }
});

Deno.test("core service: a close while the core still starts is refused by name and closes nothing, and the close after ready closes it once", async () => {
  // A start held as a slow, busy machine holds it (#1260): the close comes before the parts do.
  const stand = standIns();
  const started = Promise.withResolvers<void>();
  const { core, posted, settle } = service(async (start, dialog) => {
    await started.promise;
    return await stand.starter(start, dialog);
  });
  core.receive(START);
  core.receive({ type: "core.close", id: 1 });
  const early = await eventually(
    () => posted.find((message) => message.type === "reply" && message.id === 1),
    "the early close answered",
  );
  assert(early.type === "reply");
  assertEquals([early.ok, early.message], [false, "the core has not started"]);
  assertEquals(stand.calls, [], "nothing was closed, and the start goes on");
  started.resolve();
  await eventually(() => posted.some((message) => message.type === "ready"), "the core starting");
  core.receive({ type: "core.close", id: 2 });
  core.receive({ type: "core.close", id: 3 });
  const replies = await eventually(() => {
    const found = posted.filter((message) => message.type === "reply" && message.id !== 1);
    return found.length >= 2 && found;
  }, "both later closes answered");
  assertEquals(replies.map((reply) => reply.type === "reply" && reply.ok), [true, true]);
  await settle();
  assertEquals(stand.calls.filter((call) => call === "appState.close").length, 1);
});

Deno.test("core service: a vault opens in a window by asking the host, and only a fixed outcome comes back", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, windows: true });
  await settle();
  const windows = stand.windows();
  assert(windows !== null && windows.available);
  const vault = "01JB8Q0000000000000000VMT1";
  const opening = windows.openVault(vault, "/vaults/one");
  const asked = posted.find((message) => message.type === "window.open_vault");
  assert(asked !== undefined && asked.type === "window.open_vault");
  assertEquals([asked.vault, asked.path], [vault, "/vaults/one"]);
  core.receive({ type: "reply", id: asked.id, ok: true, value: { kind: "opened" }, message: "" });
  assertEquals(await opening, { kind: "opened" });
  // A host that fails, answers nonsense, or answers a reason of its own making is a refusal by name.
  const nonsense = [
    { kind: "refused", reason: "because I said so" },
    { kind: "constructor" },
    "opened",
    null,
    JSON.parse('{"__proto__":{"kind":"opened"}}'),
  ];
  for (const value of nonsense) {
    const attempt = windows.openVault(vault, "/vaults/one");
    const sent = posted.findLast((message) => message.type === "window.open_vault");
    assert(sent !== undefined && sent.type === "window.open_vault");
    core.receive({ type: "reply", id: sent.id, ok: true, value, message: "" });
    const outcome = await attempt;
    assertEquals(outcome, { kind: "refused", reason: "window_closed" }, JSON.stringify(value));
  }
  const failing = windows.openVault(vault, "/vaults/one");
  const last = posted.findLast((message) => message.type === "window.open_vault");
  assert(last !== undefined && last.type === "window.open_vault");
  core.receive({ type: "reply", id: last.id, ok: false, value: null, message: "C:\\secret\\path" });
  assertEquals(await failing, { kind: "refused", reason: "window_closed" });
});

Deno.test("core service: a host without windows leaves the core none to offer", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive(START);
  await settle();
  const windows = stand.windows();
  assert(windows !== null && !windows.available);
  assertEquals(await windows.openVault("01JB8Q0000000000000000VMT1", "/v"), {
    kind: "refused",
    reason: "sessions_unavailable",
  });
  assertEquals(posted.filter((message) => message.type === "window.open_vault"), []);
});

Deno.test("core service: the host's word on its windows reaches the core, and an unreadable one is dropped", async () => {
  const stand = standIns();
  const { core, settle } = service(stand.starter);
  core.receive({ ...START, windows: true });
  await settle();
  core.receive({
    type: "windows.changed",
    canOpen: true,
    elsewhere: ["01JB8Q0000000000000000VMT1"],
  });
  core.receive({ type: "windows.changed", canOpen: "yes", elsewhere: [] });
  core.receive({ type: "windows.changed", canOpen: true, elsewhere: new Array(17).fill("a") });
  core.receive({ type: "windows.changed", canOpen: true, elsewhere: [7] });
  await settle();
  assertEquals(stand.calls.filter((call) => call.startsWith("windows ")), [
    "windows true 01JB8Q0000000000000000VMT1",
  ]);
});

Deno.test("core service: the vault on screen is one of the events the host hears", () => {
  assertEquals(HOST_EVENTS.has("vault.shown"), true);
});

Deno.test("core service: the host's word on saving power reaches the core, and an unreadable one is dropped (#160)", async () => {
  const stand = standIns();
  const { core, settle } = service(stand.starter);
  core.receive(START);
  await settle();
  core.receive({ type: "power.saving", saving: true });
  core.receive({ type: "power.saving", saving: false });
  core.receive({ type: "power.saving", saving: "yes" });
  core.receive({ type: "power.saving" });
  core.receive({ type: "power.saving", saving: 1 });
  await settle();
  assertEquals(stand.calls.filter((call) => call.startsWith("power ")), [
    "power true",
    "power false",
  ]);
});

Deno.test("core service: a chat turn is started on the host, its reports reach the turn, and the answer to a call and Stop go back (ADR-0536)", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, models: true });
  await settle();
  const turns = stand.models()?.turns;
  assert(turns !== undefined && turns.available);
  const heard: Array<{ kind: string }> = [];
  const handle = turns.start({
    shape: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "llama3.2:3b",
    key: null,
    messages: [{ role: "user", text: "Hi" }],
    tools: [],
  }, (report) => heard.push(report));
  const started = posted.find((message) => message.type === "turn.start");
  assert(started !== undefined && started.type === "turn.start");
  assertEquals(started.endpoint, "http://127.0.0.1:11434/v1");
  // The host reports a word, then a call; the core answers it and the host hears the answer.
  core.receive({
    type: "turn.report",
    turn: started.id,
    report: { kind: "event", event: { type: "text", text: "Hel" } },
  });
  core.receive({
    type: "turn.report",
    turn: started.id,
    report: { kind: "tool", callId: "c1", name: "call_tool", input: { name: "x" } },
  });
  handle.answer("c1", true, "RESULT done");
  assertEquals(posted.findLast((message) => message.type === "turn.tool"), {
    type: "turn.tool",
    turn: started.id,
    callId: "c1",
    ok: true,
    text: "RESULT done",
  });
  handle.stop();
  assertEquals(posted.findLast((message) => message.type === "turn.stop"), {
    type: "turn.stop",
    turn: started.id,
  });
  core.receive({
    type: "turn.report",
    turn: started.id,
    report: { kind: "ended", outcome: "stopped", code: null },
  });
  assertEquals(heard.map((report) => report.kind), ["event", "tool", "ended"]);
  // A turn that has ended hears nothing more, and is answered nothing.
  const posts = posted.length;
  core.receive({
    type: "turn.report",
    turn: started.id,
    report: { kind: "event", event: { type: "text", text: "late" } },
  });
  handle.answer("c1", true, "again");
  assertEquals(heard.length, 3);
  assertEquals(posted.length, posts);
});

Deno.test("core service: hostile: a turn report that does not read, or names no turn, never reaches a turn except as its failure", async () => {
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, models: true });
  await settle();
  const turns = stand.models()?.turns;
  assert(turns !== undefined);
  const start = () => {
    const heard: TurnReport[] = [];
    turns.start({
      shape: "openai-compatible",
      endpoint: "http://127.0.0.1:11434/v1",
      model: "m",
      key: null,
      messages: [],
      tools: [],
    }, (report) => heard.push(report));
    const started = posted.findLast((message) => message.type === "turn.start");
    assert(started !== undefined && started.type === "turn.start");
    return { heard, id: started.id };
  };
  // A turn the core never started is ignored.
  core.receive({
    type: "turn.report",
    turn: 999_999,
    report: { kind: "ended", outcome: "answered", code: null },
  });
  for (
    const report of [
      null,
      "ended",
      { kind: "constructor" },
      { kind: "event", event: { type: "text", text: 5 } },
      { kind: "ended", outcome: "exploded", code: null },
      { kind: "ended", outcome: "failed", code: "__proto__" },
      { kind: "tool", callId: "", name: "n", input: {} },
      { kind: "tool", callId: "c".repeat(200), name: "n", input: {} },
    ]
  ) {
    const { heard, id } = start();
    core.receive({ type: "turn.report", turn: id, report });
    // What does not read ends the turn as failed, once, and tells the host to stop it.
    assertEquals(heard, [{ kind: "ended", outcome: "failed", code: "model.unreachable" }]);
    assertEquals(posted.findLast((message) => message.type === "turn.stop")?.type, "turn.stop");
  }
});

Deno.test("core service: a host with no way to reach a model ends a turn at once as unreachable", async () => {
  const stand = standIns();
  const { core, settle } = service(stand.starter);
  core.receive({ ...START, models: false });
  await settle();
  const turns = stand.models()?.turns;
  assert(turns !== undefined);
  assertFalse(turns.available);
  const heard: TurnReport[] = [];
  turns.start({
    shape: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "m",
    key: null,
    messages: [],
    tools: [],
  }, (report) => heard.push(report));
  await settle();
  assertEquals(heard, [{ kind: "ended", outcome: "failed", code: "model.unreachable" }]);
});

Deno.test("core service: closing the window ends every chat turn that is still running, once", async () => {
  // Two turns start and neither is answered; closing the core must end both as failed.
  const stand = standIns();
  const { core, posted, settle } = service(stand.starter);
  core.receive({ ...START, models: true });
  await settle();
  const turns = stand.models()?.turns;
  assert(turns !== undefined);
  const heard: TurnReport[] = [];
  const idle = {
    shape: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "m",
    key: null,
    messages: [],
    tools: [],
  } as const;
  turns.start(idle, (report) => heard.push(report));
  turns.start(idle, (report) => heard.push(report));
  core.receive({ type: "core.close", id: 91 });
  await eventually(
    () => posted.some((message) => message.type === "reply" && message.id === 91),
    "the core closed",
  );
  assertEquals(heard, [
    { kind: "ended", outcome: "failed", code: "model.unreachable" },
    { kind: "ended", outcome: "failed", code: "model.unreachable" },
  ]);
});
