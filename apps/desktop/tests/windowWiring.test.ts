/**
 * The window host joined to the core host and the app's lifetime (#246, ADR-0269): the vault the
 * core shows is the vault the first window holds, the core's requests reach the host, what other
 * windows hold is told to the core, and a second start's folder is acted on. The core is a
 * stand-in; the shell is headless.
 */
import { assert, assertEquals } from "@std/assert";
import { HeadlessShell } from "@notorious/shell";
import { NO_LAUNCH } from "../launchRequest.ts";
import { NO_SESSIONS, type SessionAttach, type WindowSessions } from "../windowHost.ts";
import { actOnLaunch, LateWindowRequests, wireWindows, type WiringCore } from "../windowWiring.ts";

const ALPHA = "00000000000000000000000001";
const BETA = "00000000000000000000000002";

/**
 * A core whose state the test sets, and that records what the wiring tells it.
 */
class FakeCore implements WiringCore {
  vault: string | null = null;
  recent = [
    { id: ALPHA, path: "/vaults/alpha" },
    { id: BETA, path: "/vaults/beta" },
  ];
  readonly told: { canOpen: boolean; elsewhere: readonly string[] }[] = [];
  readonly #listeners = new Set<(event: { type: string; id?: string }) => void>();
  failSnapshot = false;
  listen(listener: (event: { type: string; id?: string }) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  snapshot() {
    return this.failSnapshot ? Promise.reject(new Error("core stopped")) : Promise.resolve({
      vault: this.vault === null ? null : { id: this.vault },
      recent: this.recent,
    });
  }
  announceWindows(state: { canOpen: boolean; elsewhere: readonly string[] }): void {
    this.told.push(state);
  }
  tell(event: { type: string; id?: string }): void {
    for (const listener of this.#listeners) listener(event);
  }
}

/**
 * Sessions that attach at once, with an end that answers.
 */
const SESSIONS: WindowSessions = {
  available: true,
  attach: (): Promise<SessionAttach> =>
    Promise.resolve({
      ok: true,
      end: {
        receive: () => Promise.resolve("ok"),
        next: () => Promise.resolve("ok"),
        announceBuild: () => {},
      },
    }),
  detach: () => Promise.resolve(),
};

function wired(core: FakeCore, sessions: WindowSessions = SESSIONS) {
  const shell = new HeadlessShell();
  const requests = new LateWindowRequests(sessions.available);
  let focused = 0;
  const host = wireWindows(core, requests, {
    openWindow: (handlers, end) =>
      shell.openWindow({
        ...handlers,
        title: "Notorious",
        width: 800,
        height: 600,
        html: "<!doctype html><title>x</title>",
        bindings: { notoriousRequest: (message) => end.receive(message) },
      }),
    sessions,
    focusMain: () => void focused++,
    quit: () => {},
    caseInsensitive: false,
  });
  return { host, requests, shell, focused: () => focused };
}

const settle = () => new Promise((done) => setTimeout(done, 0));

Deno.test("window wiring: the vault the core shows is the vault the first window holds", async () => {
  const core = new FakeCore();
  const { host, requests, focused } = wired(core);
  await settle();
  core.tell({ type: "vault.shown", id: ALPHA });
  assertEquals(await requests.open({ vault: ALPHA, path: "/vaults/alpha" }), { kind: "focused" });
  assertEquals(focused(), 1);
  assertEquals(host.elsewhere, []);
});

Deno.test("window wiring: a vault the core already shows when the app wires up is found by asking once", async () => {
  const core = new FakeCore();
  core.vault = ALPHA;
  const { requests, focused } = wired(core);
  await settle();
  assertEquals(await requests.open({ vault: ALPHA, path: "/vaults/alpha" }), { kind: "focused" });
  assertEquals(focused(), 1);
});

Deno.test("window wiring: an event that came before the answer stands over the older answer", async () => {
  const core = new FakeCore();
  core.vault = ALPHA;
  const { requests, focused } = wired(core);
  core.tell({ type: "vault.shown", id: BETA });
  await settle();
  assertEquals(await requests.open({ vault: BETA, path: "/vaults/beta" }), { kind: "focused" });
  assertEquals(focused(), 1, "the first window holds the vault the event named");
});

Deno.test("window wiring: other events and badly formed ones change nothing", async () => {
  const core = new FakeCore();
  const { requests, shell } = wired(core);
  await settle();
  core.tell({ type: "app.changed" });
  core.tell({ type: "vault.shown" });
  core.tell({ type: "vault.shown", id: "constructor" });
  // Nothing was claimed, so beta opens in a window of its own.
  const opening = requests.open({ vault: BETA, path: "/vaults/beta" });
  assertEquals((await opening).kind, "opened");
  assertEquals(shell.windows.length, 1);
});

Deno.test("window wiring: the core is told which vaults other windows hold, and that a window can open", async () => {
  const core = new FakeCore();
  core.vault = ALPHA;
  const { requests } = wired(core);
  await settle();
  assertEquals(core.told.at(-1), { canOpen: true, elsewhere: [] });
  await requests.open({ vault: BETA, path: "/vaults/beta" });
  assertEquals(core.told.at(-1), { canOpen: true, elsewhere: [BETA] });
});

Deno.test("window wiring: a core that cannot be asked still tells the core what the windows are", async () => {
  const core = new FakeCore();
  core.failSnapshot = true;
  const { requests } = wired(core);
  await settle();
  assertEquals(core.told.at(-1), { canOpen: true, elsewhere: [] });
  // And a request cannot read the recent list, so it opens nothing.
  assertEquals(
    await requests.open({ vault: BETA, path: "/vaults/beta" }).catch(() => "failed"),
    "failed",
  );
});

Deno.test("window wiring: before the host exists a request is refused by name", async () => {
  const requests = new LateWindowRequests(true);
  assertEquals(await requests.open({ vault: ALPHA, path: "/vaults/alpha" }), {
    kind: "refused",
    reason: "sessions_unavailable",
  });
  assertEquals(requests.available, true);
  assertEquals(new LateWindowRequests(false).available, false);
});

Deno.test("window wiring: a second start's folder is acted on and said", async () => {
  const core = new FakeCore();
  core.vault = ALPHA;
  const { host, shell } = wired(core);
  await settle();
  const said: string[] = [];
  await actOnLaunch(host, NO_LAUNCH, (line) => said.push(line));
  assertEquals(said, [], "a start with no folder says nothing");
  await actOnLaunch(host, { vault: "/vaults/alpha" }, (line) => said.push(line));
  await actOnLaunch(host, { vault: "/vaults/beta" }, (line) => said.push(line));
  await actOnLaunch(host, { vault: "/somewhere/else" }, (line) => said.push(line));
  assertEquals(said, [
    "launch: the vault at /vaults/alpha is focused",
    "launch: the vault at /vaults/beta is opened",
    "launch: the vault at /somewhere/else was not opened in a window (unknown_vault)",
  ]);
  assertEquals(shell.windows.length, 1);
});

Deno.test("window wiring: in the app as it is, a second start's other vault is refused by name and no window opens", async () => {
  const core = new FakeCore();
  core.vault = ALPHA;
  const { host, shell } = wired(core, NO_SESSIONS);
  await settle();
  const said: string[] = [];
  await actOnLaunch(host, { vault: "/vaults/beta" }, (line) => said.push(line));
  await actOnLaunch(host, { vault: "/vaults/alpha" }, (line) => said.push(line));
  assertEquals(said, [
    "launch: the vault at /vaults/beta was not opened in a window (sessions_unavailable)",
    "launch: the vault at /vaults/alpha is focused",
  ]);
  assertEquals(shell.windows.length, 0);
  assertEquals(core.told.at(-1)?.canOpen, false);
  assert(core.told.every((state) => state.elsewhere.length === 0));
});
