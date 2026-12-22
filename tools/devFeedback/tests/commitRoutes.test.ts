import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { TOKEN_HEADER } from "../access.ts";
import { assertRejects } from "@std/assert";
import { ChangeStore } from "../changeStore.ts";
import { HttpTransport } from "../overlay/client.ts";
import { startFeedbackServer } from "../server.ts";
import { FeedbackStore } from "../store.ts";
import { runAgentLoop } from "../../devLoop/agent.ts";
import { ThreadHub } from "../../devLoop/threadHub.ts";
import type { ClaudeRunner } from "../../devLoop/agent.ts";
import { git, snapshotTree } from "../../devLoop/snapshot.ts";
import { ChangeActions, type CheckRunner } from "../commit.ts";

const ORIGIN = "http://127.0.0.1:47400";

const PASSING: CheckRunner = () => Promise.resolve([{ name: "format", passed: true, output: "" }]);

async function repository(): Promise<string> {
  const root = await Deno.makeTempDir({ prefix: "devfeedback-routes-" });
  await git(root, ["init", "-q", "-b", "main"]);
  await git(root, ["config", "user.email", "owner@example.com"]);
  await git(root, ["config", "user.name", "Owner"]);
  await git(root, ["config", "commit.gpgsign", "false"]);
  await git(root, ["config", "core.autocrlf", "false"]);
  await Deno.writeTextFile(join(root, ".gitignore"), ".feedback/\n");
  await Deno.writeTextFile(join(root, "a.ts"), "export const a = 1;\n");
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "-q", "-m", "base"]);
  return root;
}

async function withServer(
  checks: CheckRunner,
  run: (call: Call, store: FeedbackStore, root: string) => Promise<void>,
): Promise<void> {
  const root = await repository();
  const server = await startFeedbackServer({
    root: join(root, ".feedback"),
    repository: { repositoryRoot: root, checks },
  });
  const call: Call = (path, method = "GET", headers = {}) =>
    fetch(`${server.url}${path}`, {
      method,
      headers: { origin: ORIGIN, [TOKEN_HEADER]: server.token, ...headers },
    });
  try {
    await run(call, server.handler.store, root);
  } finally {
    await server.close();
    await Deno.remove(root, { recursive: true });
  }
}

type Call = (
  path: string,
  method?: string,
  headers?: Record<string, string>,
) => Promise<Response>;

async function agentRun(root: string, store: FeedbackStore, id: string): Promise<void> {
  const before = await snapshotTree(root);
  await Deno.writeTextFile(join(root, "a.ts"), "export const a = 2;\n");
  const after = await snapshotTree(root);
  await new ChangeStore(store.root).record(id, {
    before,
    after,
    files: ["a.ts"],
    checks: "Checks: format passed",
    checksPassed: true,
  });
}

Deno.test("routes: change, done and revert answer through the server with plain refusals", async () => {
  await withServer(PASSING, async (call, store, root) => {
    const first = (await store.addMessage("Make a two")).id;
    // Before any run there is no change, and Done says so with a 404.
    assertEquals(await (await call(`/items/${first}/change`)).json(), {
      state: "none",
      files: [],
      checks: "",
      running: false,
    });
    const none = await call(`/items/${first}/done`, "POST");
    assertEquals(none.status, 404);
    assertStringIncludes((await none.json()).error, "no change");
    await agentRun(root, store, first);
    const ready = await (await call(`/items/${first}/change`)).json();
    assertEquals(ready.state, "ready");
    assertEquals(ready.files, ["a.ts"]);
    const done = await call(`/items/${first}/done`, "POST");
    assertEquals(done.status, 200);
    const body = await done.json();
    assertEquals(body.title, "Make a two");
    assertEquals(
      (await git(root, ["log", "-1", "--format=%H"])).trim(),
      body.commit,
    );
    // The thread's history holds the note, and a second Done is a 409 in plain words.
    const again = await call(`/items/${first}/done`, "POST");
    assertEquals(again.status, 409);
    assertStringIncludes((await again.json()).error, "committed already");
    // A revert of a fresh change works and a changed-since file is a 409 naming it.
    const second = (await store.addMessage("Try three")).id;
    await agentRun(root, store, second);
    await Deno.writeTextFile(join(root, "a.ts"), "export const a = 'owner';\n");
    const refused = await call(`/items/${second}/revert`, "POST");
    assertEquals(refused.status, 409);
    assertStringIncludes((await refused.json()).error, "a.ts");
  });
});

Deno.test("routes: the token, the origin, the method and the id are all checked", async () => {
  await withServer(PASSING, async (call, store) => {
    const id = (await store.addMessage("Hello")).id;
    assertEquals((await call(`/items/${id}/done`, "POST", { [TOKEN_HEADER]: "" })).status, 403);
    assertEquals(
      (await call(`/items/${id}/revert`, "POST", { origin: "https://evil.example" })).status,
      403,
    );
    // GET cannot commit; POST cannot read the state.
    assertEquals((await call(`/items/${id}/done`, "GET")).status, 404);
    assertEquals((await call(`/items/${id}/change`, "POST")).status, 404);
    // An id that is not an id never reaches a path.
    assertEquals((await call("/items/..%2F..%2Fetc/done", "POST")).status, 400);
    assertEquals((await call("/items/fb-zzzzzzzz-aaaaaa/revert", "POST")).status, 404);
  });
});

Deno.test("routes: a check runner that crashes is a calm 500 and the next press still works", async () => {
  let crash = true;
  const flaky: CheckRunner = () => {
    if (crash) return Promise.reject(new TypeError("the runner broke"));
    return PASSING("", []);
  };
  await withServer(flaky, async (call, store, root) => {
    const id = (await store.addMessage("Flaky")).id;
    await agentRun(root, store, id);
    const failed = await call(`/items/${id}/done`, "POST");
    assertEquals(failed.status, 500);
    assertEquals((await failed.json()).error, "the server failed on this request");
    assertEquals((await git(root, ["rev-list", "--count", "HEAD"])).trim(), "1");
    crash = false;
    assertEquals((await call(`/items/${id}/done`, "POST")).status, 200);
  });
});

Deno.test("the agent loop records each run's files so Done and Revert can find them, and Undo closes the record", async () => {
  const root = await repository();
  try {
    const store = new FeedbackStore(join(root, ".feedback"));
    await store.open();
    const runner: ClaudeRunner = async (_prompt, directory, onLine) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "a.ts" } }] },
      }));
      await Deno.writeTextFile(join(directory, "a.ts"), "export const a = 2;\n");
      // A file the agent did not edit through its tools is not the thread's.
      await Deno.writeTextFile(join(directory, "stray.txt"), "stray\n");
      onLine(JSON.stringify({ type: "result", subtype: "success", result: "Changed a." }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root,
      signal: stop.signal,
      run: runner,
      statusPath: join(root, ".feedback", "missing.json"),
      buildWaitMs: 10,
      gates: () => Promise.resolve([{ name: "format", passed: true, output: "" }]),
    });
    const asked = await store.addMessage("make a say two");
    const fixed = await waitFor(async () => (await store.get(asked.id)).status === "fixed");
    assert(fixed);
    const view = await new ChangeStore(store.root).view(asked.id);
    assertEquals(view.state, "ready");
    assertEquals(view.record?.files, ["a.ts"]);
    assertEquals(view.record?.checks, "Checks: format passed");
    assertEquals(view.record?.checksPassed, true);
    // The panel's Undo puts the file back and closes the record, so Done is not offered again.
    const undo = await store.addMessage("Undo the last change");
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    assertEquals((await new ChangeStore(store.root).view(asked.id)).state, "reverted");
    stop.abort();
    await running;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

async function waitFor(condition: () => Promise<boolean>, ms = 20_000): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await condition()) return true;
    await new Promise((done) => setTimeout(done, 100));
  }
  return false;
}

Deno.test("the overlay's transport reads the change, commits and reports a refusal in the server's words", async () => {
  const root = await repository();
  const failing: CheckRunner = () =>
    Promise.resolve([{ name: "lint", passed: false, output: "no-unused-vars" }]);
  let checks: CheckRunner = failing;
  // A page always sends its own origin; Deno's fetch sends none, so the test adds the page's.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, options) => {
    const headers = new Headers(options?.headers);
    headers.set("origin", ORIGIN);
    return realFetch(input, { ...options, headers });
  };
  const server = await startFeedbackServer({
    root: join(root, ".feedback"),
    repository: { repositoryRoot: root, checks: (...args) => checks(...args) },
  });
  try {
    const transport = new HttpTransport({ origin: server.url, token: server.token });
    const store = server.handler.store;
    const id = (await store.addMessage("Tidy a")).id;
    const none = await transport.change(id);
    assertEquals(none.ok && none.value.state, "none");
    await agentRun(root, store, id);
    const ready = await transport.change(id);
    assertEquals(ready.ok && ready.value.files, ["a.ts"]);
    // A refused Done comes back as the server's plain words.
    const refused = await transport.conclude(id, "done");
    assert(!refused.ok);
    assertStringIncludes(refused.reason, "Not committed: lint failed");
    checks = PASSING;
    assertEquals((await transport.conclude(id, "done")).ok, true);
    const committed = await transport.change(id);
    assert(committed.ok && committed.value.state === "committed");
    assert(/^[0-9a-f]{40}$/.test(committed.value.commit ?? ""));
    // An id the server does not know is a refusal, not a crash.
    assertEquals((await transport.change("fb-zzzzzzzz-aaaaaa")).ok, false);
  } finally {
    globalThis.fetch = realFetch;
    await server.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("the loop marks a thread running during a run, and Undo of a later run leaves Revert able to reach the first", async () => {
  const root = await repository();
  try {
    const store = new FeedbackStore(join(root, ".feedback"));
    await store.open();
    const records = new ChangeStore(store.root);
    let calls = 0;
    let runningDuringRun = false;
    const runner: ClaudeRunner = async (_prompt, directory, onLine) => {
      calls++;
      const [thread] = await store.list();
      runningDuringRun = thread !== undefined && await records.isRunning(thread.id);
      const file = calls === 1 ? "a.ts" : "b.ts";
      onLine(JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: file } }] },
      }));
      await Deno.writeTextFile(join(directory, file), `export const run${calls} = ${calls};\n`);
      onLine(JSON.stringify({ type: "result", subtype: "success", result: `Changed ${file}.` }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root,
      signal: stop.signal,
      run: runner,
      statusPath: join(root, ".feedback", "missing.json"),
      buildWaitMs: 10,
      gates: () => Promise.resolve([{ name: "format", passed: true, output: "" }]),
    });
    const asked = await store.addMessage("change a");
    assert(await waitFor(async () => (await store.get(asked.id)).status === "fixed"));
    assertEquals(runningDuringRun, true);
    // The mark is gone before the thread's last word, so a panel redrawing on it sees the buttons.
    assertEquals(await records.isRunning(asked.id), false);
    await store.addToThread(asked.id, "replied", "owner", "and now b");
    assert(await waitFor(async () => (await records.view(asked.id)).record?.runs.length === 2));
    assert(await waitFor(async () => !(await records.isRunning(asked.id))));
    assertEquals((await records.view(asked.id)).record?.files, ["a.ts", "b.ts"]);
    // Undo takes back the second run only; the first is still the thread's to Done or Revert.
    const undo = await store.addMessage("Undo the last change");
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    const after = await records.view(asked.id);
    assertEquals(after.state, "ready");
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const run1 = 1;\n");
    await assertRejects(() => Deno.stat(join(root, "b.ts")), Deno.errors.NotFound);
    stop.abort();
    await running;
    const actions = new ChangeActions({
      repositoryRoot: root,
      changes: records,
      threads: store,
      checks: PASSING,
    });
    const reverted = await actions.revert(asked.id);
    assertEquals(reverted.restored, ["a.ts"]);
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 1;\n");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

/**
 * A hub whose release of a thread's leases, the last of a run's closing work, takes a while, so a
 * thread can be said to be fixed and still hold its slot in the scheduler.
 */
class SlowReleaseHub extends ThreadHub {
  override async release(thread: string): Promise<void> {
    await new Promise((done) => setTimeout(done, 2_000));
    await super.release(thread);
  }
}

Deno.test("Undo pressed the moment a thread is fixed undoes it, though the run is still closing", async () => {
  // A run says "fixed" after its files are settled and its running mark is cleared, but holds its
  // scheduler slot until its closing work ends. The scheduler's slot alone once made Undo answer
  // "still working; press Stop first" to an Undo sent in that window, which a slow runner hit.
  const root = await repository();
  try {
    const store = new FeedbackStore(join(root, ".feedback"));
    await store.open();
    const hub = new SlowReleaseHub({
      folder: store.root,
      root,
      tell: () => Promise.resolve(),
      nameOf: (thread) => Promise.resolve(thread),
    });
    const runner: ClaudeRunner = async (_prompt, directory, onLine) => {
      onLine(JSON.stringify({
        type: "assistant",
        message: { content: [{ type: "tool_use", name: "Edit", input: { file_path: "a.ts" } }] },
      }));
      await Deno.writeTextFile(join(directory, "a.ts"), "export const a = 2;\n");
      onLine(JSON.stringify({ type: "result", subtype: "success", result: "Changed a." }));
      return true;
    };
    const stop = new AbortController();
    const running = runAgentLoop({
      store,
      root,
      signal: stop.signal,
      run: runner,
      hub,
      statusPath: join(root, ".feedback", "missing.json"),
      buildWaitMs: 10,
      gates: () => Promise.resolve([{ name: "format", passed: true, output: "" }]),
    });
    const asked = await store.addMessage("make a say two");
    assert(await waitFor(async () => (await store.get(asked.id)).status === "fixed"));
    assertEquals(hub.scheduler.isRunning(asked.id), true);
    const undo = await store.addMessage("Undo the last change");
    assert(await waitFor(async () => (await store.get(undo.id)).status === "fixed"));
    const note = (await store.get(undo.id)).history.map((entry) => entry.text).join("\n");
    assertStringIncludes(note, "Undone: restored 1 file(s).");
    assertEquals(await Deno.readTextFile(join(root, "a.ts")), "export const a = 1;\n");
    assertEquals((await new ChangeStore(store.root).view(asked.id)).state, "reverted");
    stop.abort();
    await running;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
