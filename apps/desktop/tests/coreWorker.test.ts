/**
 * The core in its own worker (#260): the real worker started with the app's permissions holds
 * no native libraries, answers the page through the host, asks the host for the folder dialog,
 * and a core that fails is reported at once rather than waited on.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { CoreFailed, type CoreWorkerLike } from "../coreHostTypes.ts";
import { CoreHost } from "../coreHost.ts";
import { corePermissions } from "../corePermissions.ts";
import type {
  EmbedPreviewSource,
  ExchangeRatesSource,
  FolderChoice,
  FolderDialogPort,
  HostMessage,
  ModelCall,
  ModelSource,
  SaveChoice,
  TurnCall,
  TurnReport,
} from "@notorious/core";
import {
  NO_EMBED_PREVIEW_SOURCE,
  NO_MODEL_SOURCE,
  NO_RELEASE_SOURCE,
  NO_SECRETS,
  type ReleaseSource,
  type SecretPort,
  SECRETS_FAILED,
} from "@notorious/core";
import { recordOf } from "@notorious/core/testing";
import { readPageEvents } from "@notorious/protocol";
import { waitingRequests } from "../appLifetime.ts";
import { deliverOnStart, readyOnStart } from "./readyOnStart.ts";

/**
 * A folder dialog that answers `folder` and records what it was asked.
 */
function fakeDialog(folder: string | null) {
  const asked: (FolderChoice | SaveChoice | string)[] = [];
  const dialog: FolderDialogPort = {
    available: true,
    choose: (request) => {
      asked.push(request);
      return Promise.resolve(folder);
    },
    show: (path) => {
      asked.push(path);
      return Promise.resolve(true);
    },
    save: (request) => {
      asked.push(request);
      return Promise.resolve(folder === null ? null : `${folder}/Trip budget.canvas`);
    },
    freeSpace: (path) => {
      asked.push(path);
      return Promise.resolve(6 * 1024 ** 3);
    },
  };
  return { dialog, asked };
}

/**
 * Removes a test folder, trying again for a short while: on Windows a file the worker thread
 * just let go of can stay held until the thread is gone (os error 32), and the folder is
 * removable a moment later.
 */
async function removeFolder(path: string): Promise<void> {
  for (let tries = 1;; tries++) {
    try {
      await removeWithRetry(path);
      return;
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return;
      if (tries >= 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

/**
 * Starts the real core worker on a fresh app data folder; agents get any free port.
 */
async function startHost(dialog: FolderDialogPort) {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-core-worker-" });
  const host = await CoreHost.start({
    appFolder,
    person: "Sam",
    home: appFolder,
    build: "build-1",
    agentPort: 0,
    dialog,
  });
  const close = async () => {
    await host.close();
    await removeFolder(appFolder);
  };
  return { host, appFolder, close };
}

/**
 * A Core API request from the page.
 */
function request(id: number, method: string, params: unknown = {}) {
  return { type: "request", id, method, params };
}

Deno.test("core worker: the page reaches the core through the host and back", async () => {
  const { host, close } = await startHost(fakeDialog(null).dialog);
  try {
    assert(host.agentEndpoint?.startsWith("http://127.0.0.1:"), String(host.agentEndpoint));
    const reply = recordOf(await host.receive(request(1, "app.state")));
    assertEquals(reply["ok"], true);
    assertEquals(recordOf(reply["value"])["person"], "Sam");
    // A page starting out is told where events stand, in JSON text (#1443).
    const answer = await host.next(null);
    assertEquals(typeof answer, "string");
    const first = readPageEvents(answer);
    assert(first.ok);
    assertEquals(first.value.restart, true);
    const snapshot = await host.snapshot();
    assertEquals(snapshot.working, []);
    assertEquals(await host.closeCheck(), { unsaved: false, agents: [] });
  } finally {
    await close();
  }
});

Deno.test("core worker: security: it holds no native libraries, no programs and no network beyond this computer", async () => {
  const { host, close } = await startHost(fakeDialog(null).dialog);
  try {
    const fence = await host.fence();
    assertNotEquals(fence.ffi, "granted");
    assertNotEquals(fence.run, "granted");
    assertNotEquals(fence.sys, "granted");
    assertNotEquals(fence.netElsewhere, "granted");
    assertNotEquals(fence.envOther, "granted");
    assertEquals(fence.netLocal, "granted");
    // It may run one program, the executable it was started from, by path (ADR-0490).
    const permissions = corePermissions();
    assertEquals([permissions.ffi, permissions.sys], [false, false]);
    assertEquals(permissions.run, [Deno.execPath()]);
    assertEquals(corePermissions(null).run, false);
  } finally {
    await close();
  }
});

Deno.test("core worker: the folder dialog runs on the host and its answer reaches the page", async () => {
  const { dialog, asked } = fakeDialog("C:/Users/Sam/Notes");
  const { host, close } = await startHost(dialog);
  try {
    const params = { title: "Choose where the vault goes", startIn: null };
    const reply = recordOf(await host.receive(request(7, "app.folder.choose", params)));
    assertEquals(reply["value"], "C:/Users/Sam/Notes");
    assertEquals(asked, [params]);
  } finally {
    await close();
  }
});

Deno.test("core worker: the save dialog runs on the host and its file reaches the page", async () => {
  const { dialog, asked } = fakeDialog("C:/Users/Sam/Exports");
  const { host, close } = await startHost(dialog);
  try {
    const params = {
      title: "Export Trip budget",
      startIn: null,
      fileName: "Trip budget.canvas",
      extension: "canvas",
      typeName: "JSON Canvas",
    };
    const reply = recordOf(await host.receive(request(8, "app.file.save", params)));
    assertEquals(reply["value"], "C:/Users/Sam/Exports/Trip budget.canvas");
    assertEquals(asked, [params]);
  } finally {
    await close();
  }
});

Deno.test("core worker: quitting in the middle of a write still saves it", async () => {
  const appFolder = await Deno.makeTempDir({ prefix: "notorious-core-worker-" });
  const vaults = await Deno.makeTempDir({ prefix: "notorious-core-vaults-" });
  const options = {
    appFolder,
    person: "Sam",
    home: appFolder,
    build: "b",
    agentPort: 0,
    // The person chooses the vaults folder in the dialog the core opens for it (ADR-0170).
    dialog: fakeDialog(vaults).dialog,
  };
  try {
    const first = await CoreHost.start(options);
    const run = async (id: number, method: string, params: unknown) =>
      recordOf(recordOf(await first.receive(request(id, method, params)))["value"]);
    await run(1, "command.run", {
      command: "app.vault.create",
      input: { name: "Trip", location: vaults },
    });
    const project = await run(2, "command.run", {
      command: "vault.project.create",
      input: { name: "Trip plans" },
    });
    const made = await run(3, "command.run", {
      command: "vault.board.create",
      input: { name: "Plan", parent: String(project["created"]) },
    });
    const board = String(made["board"]);
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 };
    // The write is sent and the app quits without waiting for its answer.
    const writing = first.receive(request(4, "board.run", {
      board,
      commands: [{ command: "board.block.add", input: { block } }],
      note: null,
    }));
    await first.close();
    assertEquals(recordOf(await writing)["ok"], true, "the write finished before the core closed");
    // The next start reopens the vault, and the note is there.
    const second = await CoreHost.start(options);
    try {
      // The last vault reopens behind the launch screen; wait for it as the page does.
      for (let tries = 0; tries < 100; tries++) {
        const state = recordOf(await second.receive(request(100 + tries, "app.state")));
        if (recordOf(state["value"])["vault"] !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      const opened = recordOf(await second.receive(request(1, "board.open", { board })));
      assert(String(JSON.stringify(opened)).includes('"n1"'), JSON.stringify(opened));
    } finally {
      await second.close();
    }
  } finally {
    await removeFolder(appFolder);
    await removeFolder(vaults);
  }
});

Deno.test("core worker: a page request after the core closed is answered unavailable at once", async () => {
  const { host, close } = await startHost(fakeDialog(null).dialog);
  await close();
  const reply = recordOf(await host.receive(request(3, "app.state")));
  assertEquals([reply["id"], reply["ok"], recordOf(reply["error"])["code"]], [
    3,
    false,
    "unavailable",
  ]);
  await assertRejects(() => host.next(0), CoreFailed);
});

/**
 * A stand-in worker the test drives: it records what the host sent, and can answer, fail or
 * send anything.
 */
function fakeWorker() {
  const sent: HostMessage[] = [];
  let terminated = 0;
  const worker: CoreWorkerLike = {
    onmessage: null,
    onmessageerror: null,
    onerror: null,
    postMessage: (message) => sent.push(message),
    terminate: () => terminated++,
  };
  const deliver = (data: unknown) => worker.onmessage?.(new MessageEvent("message", { data }));
  const crash = (message: string) => {
    const event = new ErrorEvent("error", { message, cancelable: true });
    worker.onerror?.(event);
    return event;
  };
  return { worker, sent, deliver, crash, terminated: () => terminated };
}

/**
 * Exchange rates that cannot be fetched, as on a host without the rates host's grant.
 */
const NO_RATES_HERE: ExchangeRatesSource = {
  available: false,
  latest: () => Promise.reject(new Error("exchange rates can't be fetched here")),
};

/**
 * A host on a stand-in worker that has said it is ready, fetching rates from `rates`.
 */
async function readyHost(
  rates: ExchangeRatesSource = NO_RATES_HERE,
  models: ModelSource = NO_MODEL_SOURCE,
  embedPreviews: EmbedPreviewSource = NO_EMBED_PREVIEW_SOURCE,
  releases: ReleaseSource = NO_RELEASE_SOURCE,
  credentials: SecretPort = NO_SECRETS,
  dialog: FolderDialogPort = fakeDialog("/chosen").dialog,
) {
  const fake = fakeWorker();
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "b",
    agentPort: null,
    dialog,
    rates,
    models,
    embedPreviews,
    releases,
    credentials,
    worker: () => fake.worker,
  });
  await readyOnStart(fake.sent, fake.deliver);
  return { host: await starting, ...fake };
}

Deno.test("core host: a core that fails answers every waiting request at once, and every later one", async () => {
  const { host, crash, sent } = await readyHost();
  const why: string[] = [];
  host.onFailure((reason) => why.push(reason));
  const waiting = host.receive(request(5, "app.state"));
  const events = host.next(0);
  assertEquals(sent.map((message) => message.type), ["start", "page.request", "page.next"]);
  const event = crash("out of memory");
  assert(event.defaultPrevented, "the error does not end the app");
  const reply = recordOf(await waiting);
  assertEquals(recordOf(reply["error"])["code"], "unavailable");
  assert(String(recordOf(reply["error"])["message"]).includes("out of memory"));
  await assertRejects(() => events, CoreFailed, "out of memory");
  await assertRejects(() => host.snapshot(), CoreFailed);
  assertEquals(why, ["the core stopped: out of memory"]);
  // A listener added after the failure hears it at once.
  host.onFailure((reason) => why.push(reason));
  assertEquals(why.length, 2);
});

Deno.test("core host: a core that fails to start is refused by name", async () => {
  const fake = fakeWorker();
  const starting = CoreHost.start({
    appFolder: "/app",
    person: "Sam",
    home: "/home",
    build: "b",
    agentPort: null,
    worker: () => fake.worker,
    dialog: fakeDialog(null).dialog,
  });
  await deliverOnStart(fake.sent, fake.deliver, {
    type: "failed",
    message: "the app data folder is read only",
  });
  await assertRejects(() => starting, CoreFailed, "read only");
});

Deno.test("core host: the core's dialog requests run on the host and are answered", async () => {
  const { host, deliver, sent, terminated } = await readyHost();
  deliver({ type: "dialog.choose", id: 4, title: "Pick", startIn: null });
  deliver({ type: "dialog.show", id: 5, path: "C:/Vault" });
  // The free space of an export folder's drive, asked before the export writes (#1381).
  deliver({ type: "dialog.space", id: 6, folder: "D:/Exports" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const replies = sent.filter((message) => message.type === "reply");
  assertEquals(replies, [
    { type: "reply", id: 4, ok: true, value: "/chosen", message: "" },
    { type: "reply", id: 5, ok: true, value: true, message: "" },
    { type: "reply", id: 6, ok: true, value: 6 * 1024 ** 3, message: "" },
  ]);
  // Closing waits for the core to save; this stand-in answers at once.
  const closing = host.close();
  const close = sent.find((message) => message.type === "core.close");
  assert(close !== undefined && "id" in close);
  deliver({ type: "reply", id: close.id, ok: true, value: null, message: "" });
  await closing;
  assertEquals(terminated(), 1);
  await assertRejects(() => host.snapshot(), CoreFailed, "closed");
});

Deno.test("core host: the core's request for exchange rates is fetched on the host and answered", async () => {
  const rates = { format: 1, base: "EUR", day: "2026-10-06", fetchedAt: 1, rates: { USD: 1.1 } };
  let fetched = 0;
  const source: ExchangeRatesSource = {
    available: true,
    latest: () => {
      fetched++;
      return fetched === 1 ? Promise.resolve(rates) : Promise.reject(new Error("offline"));
    },
  };
  const { deliver, sent } = await readyHost(source);
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.exchangeRates : null, true);
  deliver({ type: "rates.fetch", id: 7 });
  deliver({ type: "rates.fetch", id: 8 });
  // A fetch request of the wrong shape runs nothing.
  deliver({ type: "rates.fetch", id: -1 });
  deliver({ type: "rates.fetch", id: 9, url: "https://example.com/" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 7, ok: true, value: rates, message: "" },
    { type: "reply", id: 8, ok: false, value: null, message: "offline" },
  ]);
  assertEquals(fetched, 2);
});

Deno.test("core host: the core's question to a model is asked on the host and answered with its outcome", async () => {
  const asked: ModelCall[] = [];
  const source: ModelSource = {
    available: true,
    complete: (call) => {
      asked.push(call);
      return Promise.resolve({ ok: true, text: "Yes" });
    },
  };
  const { deliver, sent } = await readyHost(NO_RATES_HERE, source);
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.models : null, true);
  const call: ModelCall = {
    endpoint: "https://models.example.com/v1",
    model: "gpt",
    key: "sk-KEY",
    messages: [{ role: "user", content: "hi" }],
  };
  deliver({ type: "model.complete", id: 11, ...call });
  // A call of the wrong shape runs nothing and is never answered with its contents.
  deliver({ type: "model.complete", id: 12, ...call, messages: "hi" });
  deliver({ type: "model.complete", id: -1, ...call });
  deliver({ type: "model.complete", id: 13, ...call, endpoint: "" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 11, ok: true, value: { ok: true, text: "Yes" }, message: "" },
  ]);
  assertEquals(asked, [call]);
});

Deno.test("core host: the core's request for a video's preview is fetched on the host and answered", async () => {
  const asked: Array<[string, string]> = [];
  const source: EmbedPreviewSource = {
    available: true,
    fetch: (provider, video) => {
      asked.push([provider, video]);
      return video === "dQw4w9WgXcQ"
        ? Promise.resolve({ title: "A video", picture: null })
        : Promise.reject(new Error("offline"));
    },
  };
  const { deliver, sent } = await readyHost(NO_RATES_HERE, NO_MODEL_SOURCE, source);
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.embedPreviews : null, true);
  deliver({ type: "embed.preview", id: 21, provider: "youtube", video: "dQw4w9WgXcQ" });
  deliver({ type: "embed.preview", id: 22, provider: "youtube", video: "aaaaaaaaaaa" });
  // A request of the wrong shape runs nothing: another provider, no id, an address, an id past
  // its length, a negative request number, an extra field.
  deliver({ type: "embed.preview", id: 23, provider: "evil", video: "dQw4w9WgXcQ" });
  deliver({ type: "embed.preview", id: 24, provider: "youtube" });
  deliver({ type: "embed.preview", id: 25, provider: "youtube", video: "x".repeat(80) });
  deliver({ type: "embed.preview", id: -1, provider: "youtube", video: "dQw4w9WgXcQ" });
  deliver({
    type: "embed.preview",
    id: 26,
    provider: "youtube",
    video: "dQw4w9WgXcQ",
    url: "https://evil.example/",
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(sent.filter((message) => message.type === "reply"), [
    {
      type: "reply",
      id: 21,
      ok: true,
      value: { title: "A video", picture: null },
      message: "",
    },
    { type: "reply", id: 22, ok: false, value: null, message: "offline" },
  ]);
  assertEquals(asked, [["youtube", "dQw4w9WgXcQ"], ["youtube", "aaaaaaaaaaa"]]);
});

Deno.test("core host: the core's check for the latest release is asked on the host and answered", async () => {
  let asked = 0;
  const source: ReleaseSource = {
    available: true,
    latest: () => {
      asked++;
      return asked === 1
        ? Promise.resolve({ version: "0.7.0" })
        : Promise.reject(new Error("GitHub could not be reached"));
    },
  };
  const { deliver, sent } = await readyHost(
    NO_RATES_HERE,
    NO_MODEL_SOURCE,
    NO_EMBED_PREVIEW_SOURCE,
    source,
  );
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.releases : null, true);
  deliver({ type: "release.fetch", id: 31 });
  deliver({ type: "release.fetch", id: 32 });
  // A request of the wrong shape asks nothing: a negative number, an address, another repository.
  deliver({ type: "release.fetch", id: -1 });
  deliver({ type: "release.fetch", id: 33, url: "https://evil.example/" });
  deliver({ type: "release.fetch", id: 34, repository: "someone/else" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 31, ok: true, value: { version: "0.7.0" }, message: "" },
    { type: "reply", id: 32, ok: false, value: null, message: "GitHub could not be reached" },
  ]);
  assertEquals(asked, 2);
});

Deno.test("core host: the core's secrets are kept, read and deleted on the host, and a failure is one sentence", async () => {
  const kept = new Map<string, string>();
  const asked: string[] = [];
  const target = "Notorious/model/01JB8Q00000000000000000MD1";
  const credentials: SecretPort = {
    available: true,
    put: (name, secret) => {
      asked.push(`put ${name}`);
      if (secret === "refused") {
        return Promise.reject(new Error(`Windows refused ${name} holding ${secret} sk-LEAK`));
      }
      kept.set(name, secret);
      return Promise.resolve();
    },
    get: (name) => {
      asked.push(`get ${name}`);
      return Promise.resolve(kept.get(name) ?? null);
    },
    remove: (name) => {
      asked.push(`remove ${name}`);
      kept.delete(name);
      return Promise.resolve();
    },
  };
  const { deliver, sent } = await readyHost(
    NO_RATES_HERE,
    NO_MODEL_SOURCE,
    NO_EMBED_PREVIEW_SOURCE,
    NO_RELEASE_SOURCE,
    credentials,
  );
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.credentials : null, true);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  deliver({ type: "secret.put", id: 41, target, secret: "sk-KEY" });
  await settle();
  deliver({ type: "secret.get", id: 42, target });
  await settle();
  deliver({ type: "secret.remove", id: 43, target });
  await settle();
  deliver({ type: "secret.get", id: 44, target });
  await settle();
  deliver({ type: "secret.put", id: 45, target, secret: "refused" });
  await settle();
  // A request of the wrong shape asks nothing: another program's name, a name climbing out, a
  // secret too long or empty, no id, an extra field.
  deliver({ type: "secret.get", id: 46, target: "Other/model/01JB8Q00000000000000000MD1" });
  deliver({ type: "secret.get", id: 47, target: `${target}/..` });
  deliver({ type: "secret.put", id: 48, target, secret: "x".repeat(1_281) });
  deliver({ type: "secret.put", id: 49, target, secret: "" });
  deliver({ type: "secret.remove", target });
  deliver({ type: "secret.get", id: 50, target, path: "C:/Windows" });
  for (const word of PROTOTYPE_WORDS) deliver({ type: "secret.get", id: 51, target: word });
  await settle();
  const replies = sent.filter((message) => message.type === "reply");
  assertEquals(replies.slice(0, 4), [
    { type: "reply", id: 41, ok: true, value: null, message: "" },
    { type: "reply", id: 42, ok: true, value: "sk-KEY", message: "" },
    { type: "reply", id: 43, ok: true, value: null, message: "" },
    { type: "reply", id: 44, ok: true, value: null, message: "" },
  ]);
  assertEquals(replies[4], {
    type: "reply",
    id: 45,
    ok: false,
    value: null,
    message: SECRETS_FAILED,
  });
  assertEquals(replies.length, 5, "no request of the wrong shape was answered");
  assert(!JSON.stringify(sent).includes("sk-LEAK"), "the store's words never reach the core");
  assertEquals(asked, [
    `put ${target}`,
    `get ${target}`,
    `remove ${target}`,
    `get ${target}`,
    `put ${target}`,
  ]);
});

Deno.test("core host: a host that cannot reach Credential Manager tells the core so at start", async () => {
  const { sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.credentials : null, false);
});

Deno.test("core host: a host that cannot check for updates tells the core so at start", async () => {
  const { sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.releases : null, false);
});

Deno.test("core host: a host that cannot fetch video previews tells the core so at start", async () => {
  const { sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.embedPreviews : null, false);
});

Deno.test("core host: a host that cannot reach models tells the core so at start", async () => {
  const { sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.models : null, false);
});

Deno.test("core host: a host that cannot fetch rates tells the core so at start", async () => {
  const { sent } = await readyHost();
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? start.exchangeRates : null, false);
});

Deno.test("core host: hostile: what the core sends is read before anything acts on it", async () => {
  const { host, deliver, sent } = await readyHost();
  const heard: string[] = [];
  host.listen((event) => heard.push(event.type));
  const waiting = host.snapshot();
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      deliver({ type: word, id: 2 });
      deliver(
        JSON.parse(`{"type":"reply","id":2,"ok":true,"value":null,"message":"","${word}":1}`),
      );
      deliver({ type: "event", event: { type: word } });
    }
    deliver(null);
    deliver("reply");
    deliver({ type: "reply", id: 999, ok: true, value: {}, message: "" });
    deliver({ type: "dialog.show", id: 6, path: "" });
    deliver({ type: "dialog.space", id: 7, folder: "" });
    deliver({ type: "dialog.space", id: 8, folder: "x".repeat(5_000) });
    deliver({ type: "event", event: { type: "x".repeat(100) } });
  });
  // Only the well-formed events reached the tray, and no dialog ran for an empty path.
  assertEquals(heard, PROTOTYPE_WORDS.map((word) => word).filter((word) => word.length <= 64));
  assertEquals(sent.filter((message) => message.type === "reply"), []);
  // The snapshot request is still waiting for a real answer, which a fake core never sends.
  deliver({ type: "reply", id: 1, ok: true, value: { working: ["b1"] }, message: "" });
  assertEquals((await waiting).working, ["b1"]);
});

Deno.test("core host: a reply that cannot be read is refused rather than trusted", async () => {
  const { host, deliver } = await readyHost();
  const checking = host.closeCheck();
  deliver({ type: "reply", id: 1, ok: true, value: { unsaved: "no", agents: [] }, message: "" });
  await assertRejects(() => checking, CoreFailed, "could not be read");
  const failing = host.snapshot();
  deliver({ type: "reply", id: 2, ok: false, value: null, message: "the vault is gone" });
  await assertRejects(() => failing, Error, "the vault is gone");
});

Deno.test("core host: an agent asking to connect reaches the tray whole, so the taskbar flashes", async () => {
  const { host, deliver } = await readyHost();
  const waiting: string[][] = [];
  host.listen((event) => waiting.push(waitingRequests(event)));
  const approval = { id: "a1", name: "Planner", status: "waiting" };
  deliver({ type: "event", event: { type: "agent.approvals", approvals: [approval] } });
  deliver({ type: "event", event: { type: "boards.working", vault: "v", boards: ["b"] } });
  assertEquals(waiting, [["a1"], []]);
});

Deno.test("core host: the core's chat turn runs on the host, its reports go back, and the core's answers to calls and Stop reach it (ADR-0536)", async () => {
  const started: TurnCall[] = [];
  const answered: Array<[string, boolean, string]> = [];
  let stops = 0;
  let report: (report: TurnReport) => void = () => {};
  const source: ModelSource = {
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    turns: {
      available: true,
      start: (call, onReport) => {
        started.push(call);
        report = onReport;
        return {
          answer: (callId, ok, text) => answered.push([callId, ok, text]),
          stop: () => stops += 1,
        };
      },
    },
  };
  const { deliver, sent } = await readyHost(NO_RATES_HERE, source);
  const call = {
    shape: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "llama3.2:3b",
    key: null,
    messages: [{ role: "user", text: "hi" }],
    tools: [],
  } as const;
  deliver({ type: "turn.start", id: 21, ...call });
  assertEquals(started, [call]);
  // What the turn does goes back to the core with the turn's id; its end forgets the turn.
  report({ kind: "event", event: { type: "text", text: "Hi" } });
  report({ kind: "tool", callId: "c1", name: "call_tool", input: { name: "x" } });
  deliver({ type: "turn.tool", turn: 21, callId: "c1", ok: true, text: "RESULT done" });
  deliver({ type: "turn.stop", turn: 21 });
  report({ kind: "ended", outcome: "stopped", code: null });
  deliver({ type: "turn.stop", turn: 21 });
  deliver({ type: "turn.tool", turn: 21, callId: "c1", ok: true, text: "late" });
  assertEquals(answered, [["c1", true, "RESULT done"]]);
  assertEquals(stops, 1);
  assertEquals(
    sent.filter((message) => message.type === "turn.report").map((message) => message.turn),
    [21, 21, 21],
  );
  // A start of the wrong shape runs nothing: a model address that is not text, a history of a
  // role nobody has, a turn id below zero, a key that is not text.
  deliver({ type: "turn.start", id: 22, ...call, endpoint: 5 });
  deliver({ type: "turn.start", id: 23, ...call, messages: [{ role: "root", text: "x" }] });
  deliver({ type: "turn.start", id: -1, ...call });
  deliver({ type: "turn.start", id: 24, ...call, key: 7 });
  assertEquals(started.length, 1);
});

Deno.test("core host: a host whose models cannot run a turn ends the core's turn as unreachable", async () => {
  const { deliver, sent } = await readyHost(NO_RATES_HERE, {
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
  });
  deliver({
    type: "turn.start",
    id: 5,
    shape: "openai-compatible",
    endpoint: "http://127.0.0.1:11434/v1",
    model: "m",
    key: null,
    messages: [],
    tools: [],
  });
  assertEquals(sent.filter((message) => message.type === "turn.report"), [{
    type: "turn.report",
    turn: 5,
    report: { kind: "ended", outcome: "failed", code: "model.unreachable" },
  }]);
});

/**
 * A dialog that opens links as `opens` says, with no folder dialog, recording each address.
 */
function linkDialog(opens: (url: string) => Promise<boolean>, linksAvailable = true) {
  const asked: string[] = [];
  const dialog: FolderDialogPort = {
    available: false,
    linksAvailable,
    choose: () => Promise.resolve(null),
    show: () => Promise.resolve(false),
    save: () => Promise.resolve(null),
    open: (url) => {
      asked.push(url);
      return opens(url);
    },
  };
  return { dialog, asked };
}

Deno.test("core host: the core's request to open a link runs on the host and is answered (ADR-0676)", async () => {
  const links = linkDialog((url) => Promise.resolve(url.startsWith("https:")));
  const { deliver, sent } = await readyHost(
    NO_RATES_HERE,
    NO_MODEL_SOURCE,
    NO_EMBED_PREVIEW_SOURCE,
    NO_RELEASE_SOURCE,
    NO_SECRETS,
    links.dialog,
  );
  // The core is told links open here although there is no folder dialog.
  const start = sent.find((message) => message.type === "start");
  assertEquals(start?.type === "start" ? [start.folderDialog, start.links] : null, [false, true]);
  deliver({ type: "dialog.open", id: 11, url: "https://example.com/" });
  deliver({ type: "dialog.open", id: 12, url: "mailto:sam@example.com" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(links.asked, ["https://example.com/", "mailto:sam@example.com"]);
  assertEquals(sent.filter((message) => message.type === "reply"), [
    { type: "reply", id: 11, ok: true, value: true, message: "" },
    { type: "reply", id: 12, ok: true, value: false, message: "" },
  ]);
});

Deno.test("core host: a link the system cannot open, or a host with no link library, is answered with why", async () => {
  const broken = linkDialog(() => Promise.reject(new Error("the library failed")));
  const first = await readyHost(
    NO_RATES_HERE,
    NO_MODEL_SOURCE,
    NO_EMBED_PREVIEW_SOURCE,
    NO_RELEASE_SOURCE,
    NO_SECRETS,
    broken.dialog,
  );
  first.deliver({ type: "dialog.open", id: 3, url: "https://example.com/" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  const failed = first.sent.filter((message) => message.type === "reply");
  assertEquals(failed.map((message) => message.type === "reply" && message.ok), [false]);
  // A host that says it cannot open links is never asked, even by a core that asks anyway.
  const none = linkDialog(() => Promise.resolve(true), false);
  const second = await readyHost(
    NO_RATES_HERE,
    NO_MODEL_SOURCE,
    NO_EMBED_PREVIEW_SOURCE,
    NO_RELEASE_SOURCE,
    NO_SECRETS,
    none.dialog,
  );
  second.deliver({ type: "dialog.open", id: 4, url: "https://example.com/" });
  second.deliver({ type: "dialog.open", id: 5, url: "javascript:alert(1)" });
  second.deliver({ type: "dialog.open", id: 6, url: "" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(none.asked, []);
  const replies = second.sent.filter((message) => message.type === "reply");
  assertEquals(replies.length, 1, "the unreadable requests got no reply, as for the other dialogs");
});
