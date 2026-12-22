/**
 * The windows of the app and the vault each holds (#246, ADR-0269), against the headless shell
 * and a session port of the test's own. Ordinary: a vault opens in a window of its own, a vault a
 * window holds is brought forward, a second start's folder is acted on. Boundary: the sixteenth
 * window and the seventeenth. The paths real people take: a window closed while its vault opens or
 * saves, a vault moved while open, two requests at once, the app quitting with windows open.
 * Hostile: folders that escape, look-alike letters, hidden characters, vaults nobody listed,
 * names like inherited properties, and sessions that fail.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { HeadlessShell, type HeadlessWindow } from "@notorious/shell";
import type { WindowsState } from "@notorious/core";
import {
  type KnownVault,
  MAX_WINDOWS,
  NO_SESSIONS,
  pathKey,
  type SessionAttach,
  type WindowEnd,
  WindowHost,
  type WindowSessions,
} from "../windowHost.ts";

const ALPHA = "00000000000000000000000001";
const BETA = "00000000000000000000000002";
const GAMMA = "00000000000000000000000003";

const VAULTS: KnownVault[] = [
  { id: ALPHA, path: "/vaults/alpha" },
  { id: BETA, path: "/vaults/Beta" },
  { id: GAMMA, path: "/vaults/gamma" },
];

/**
 * The item at `at`, which the test knows is there.
 */
function nth<Item>(items: readonly Item[], at: number): Item {
  const item = items[at];
  if (item === undefined) throw new Error(`no item ${at}`);
  return item;
}

/**
 * A page end that records what reaches it.
 */
function endOf(name: string): WindowEnd & { readonly received: unknown[] } {
  const received: unknown[] = [];
  return {
    received,
    receive: (message) => {
      received.push(message);
      return Promise.resolve(`${name} answered`);
    },
    next: () => Promise.resolve(`${name} events`),
    announceBuild: () => {},
  };
}

/**
 * A session port the test steers: each attach waits for the test unless told to answer at once.
 */
class FakeSessions implements WindowSessions {
  available = true;
  readonly attached: string[] = [];
  readonly detached: string[] = [];
  readonly ends = new Map<string, ReturnType<typeof endOf>>();
  /**
   * Answer every attach with this at once; null waits for `settle`.
   */
  answer: SessionAttach | "throw" | null = null;
  /**
   * Hold every detach until `finishSaving`.
   */
  holdSaving = false;
  #attaches: ((attached: SessionAttach) => void)[] = [];
  #savings: (() => void)[] = [];
  #savingFails = false;

  attach(window: string, vault: { id: string }): Promise<SessionAttach> {
    this.attached.push(`${window}:${vault.id}`);
    if (this.answer === "throw") return Promise.reject(new Error("worker would not start"));
    if (this.answer !== null) return Promise.resolve(this.answer);
    const end = endOf(window);
    this.ends.set(window, end);
    return new Promise((done) => this.#attaches.push(done));
  }

  /**
   * Lets the oldest waiting attach succeed with its window's end.
   */
  settle(window: string): void {
    const done = this.#attaches.shift();
    const end = this.ends.get(window);
    if (done !== undefined && end !== undefined) done({ ok: true, end });
  }

  detach(window: string): Promise<void> {
    this.detached.push(window);
    if (!this.holdSaving) {
      return this.#savingFails ? Promise.reject(new Error("disk full")) : Promise.resolve();
    }
    return new Promise((done, fail) =>
      this.#savings.push(() => (this.#savingFails ? fail(new Error("disk full")) : done()))
    );
  }

  finishSaving(fails = false): void {
    this.#savingFails = fails;
    for (const finish of this.#savings.splice(0)) finish();
  }
}

/**
 * A host over a headless shell, with the recent list and sessions the test sets.
 */
function setUp(
  options: { sessions?: WindowSessions; known?: () => KnownVault[]; saveWaitMs?: number } = {},
) {
  const shell = new HeadlessShell();
  const sessions = options.sessions ?? new FakeSessions();
  const states: WindowsState[] = [];
  const log: string[] = [];
  const counts = { focusMain: 0, quit: 0, empty: 0 };
  let known = options.known ?? (() => VAULTS);
  const host = new WindowHost({
    openWindow: (handlers, end) =>
      shell.openWindow({
        ...handlers,
        title: "Notorious",
        width: 1280,
        height: 820,
        html: "<!doctype html><title>Notorious</title>",
        bindings: {
          notoriousRequest: (message) => end.receive(message),
          notoriousEvents: (cursor) => end.next(cursor),
        },
      }),
    sessions,
    focusMain: () => void counts.focusMain++,
    known: () => Promise.resolve(known()),
    quit: () => void counts.quit++,
    announce: (state) => states.push(state),
    onEmpty: () => void counts.empty++,
    caseInsensitive: true,
    log: (line) => log.push(line),
    ...(options.saveWaitMs === undefined ? {} : { saveWaitMs: options.saveWaitMs }),
  });
  const windows = (): HeadlessWindow[] => shell.windows;
  return {
    host,
    shell,
    // A test that gives its own port never steers the fake one.
    sessions: sessions instanceof FakeSessions ? sessions : new FakeSessions(),
    states,
    log,
    counts,
    windows,
    setKnown: (next: () => KnownVault[]) => (known = next),
  };
}

/**
 * Opens `vault` in a window and settles its session at once, answering the outcome.
 */
async function openSettled(kit: ReturnType<typeof setUp>, vault: KnownVault, window: string) {
  const opening = kit.host.open({ vault: vault.id, path: vault.path });
  await Promise.resolve();
  await Promise.resolve();
  kit.sessions.settle(window);
  return await opening;
}

Deno.test("window host: a known vault opens in a window of its own and another request brings it forward", async () => {
  const kit = setUp();
  kit.host.adopt(ALPHA);
  assertEquals(await openSettled(kit, nth(VAULTS, 1), "window-1"), { kind: "opened" });
  assertEquals(kit.windows().length, 1);
  assertEquals(kit.sessions.attached, [`window-1:${BETA}`]);
  assertEquals(kit.host.elsewhere, [BETA]);
  assertEquals(kit.states.at(-1), { canOpen: true, elsewhere: [BETA] });
  // The same vault again is the same window, brought forward; no second writer.
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), { kind: "focused" });
  assertEquals(kit.windows().length, 1);
  assertEquals(nth(kit.windows(), 0).forwards, 1);
  // The first window's vault brings the first window forward.
  assertEquals(await kit.host.open({ vault: ALPHA, path: "/vaults/alpha" }), { kind: "focused" });
  assertEquals(kit.counts.focusMain, 1);
  assertEquals(kit.windows().length, 1);
});

Deno.test("window host: adopting a vault follows the first window and tells the core what it holds", () => {
  const kit = setUp();
  kit.host.adopt(ALPHA);
  assertEquals(
    kit.states.at(-1),
    { canOpen: true, elsewhere: [] },
    "the first window is not elsewhere",
  );
  kit.host.adopt(BETA);
  kit.host.adopt(null);
  assertEquals(kit.host.elsewhere, []);
  assertEquals(kit.log, []);
});

Deno.test("window host: a vault another window holds cannot be given to the first, and the line says so", async () => {
  const kit = setUp();
  await openSettled(kit, nth(VAULTS, 1), "window-1");
  kit.host.adopt(BETA);
  assertEquals(kit.log.length, 1);
  assert(nth(kit.log, 0).includes("registry"));
  assertEquals(kit.host.elsewhere, [BETA], "the window that holds it still does");
});

Deno.test("window host: a second start's folder opens its vault, or brings the window forward", async () => {
  const kit = setUp();
  kit.host.adopt(ALPHA);
  const opening = kit.host.launch("/vaults/beta");
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  kit.sessions.settle("window-1");
  assertEquals(await opening, { kind: "opened" }, "case does not matter on this file system");
  // Other spellings of the same folder are the same vault.
  for (
    const spelling of ["/vaults/./Beta/", "/vaults//beta", "/vaults/x/../Beta", "/VAULTS/BETA/"]
  ) {
    assertEquals(await kit.host.launch(spelling), { kind: "focused" }, spelling);
  }
  assertEquals(await kit.host.launch("/vaults/alpha/"), { kind: "focused" });
  assertEquals(kit.windows().length, 1);
  assertEquals(kit.counts.focusMain, 1);
});

Deno.test("window host: hostile: a start never opens a folder the person has not opened before", async () => {
  const kit = setUp();
  kit.host.adopt(ALPHA);
  const unknown = [
    "/vaults/delta",
    "/vaults/alpha/../../etc",
    "/vaults/alpha/..",
    "/",
    "/vaults/alpha/nested",
    "/vaults/\u0430lpha", // Cyrillic a
    "/vaults/\uFF41lpha", // full width a
    "/vaults/alpha\u00A0",
    "//vaults/alpha",
  ];
  for (const path of unknown) {
    const outcome = await kit.host.launch(path);
    assert(outcome.kind === "refused", `${path} opened`);
  }
  // Not folders at all, or folders that read as something else.
  for (
    const path of [
      "alpha",
      "",
      "\u202E/vaults/alpha",
      "/vaults/al\u200Bpha",
      "/vaults/\u0000",
      "x".repeat(5_000),
    ]
  ) {
    assertEquals(await kit.host.launch(path), { kind: "refused", reason: "bad_request" });
  }
  for (const path of TEXT_EDGES) {
    assert((await kit.host.launch(path)).kind === "refused");
  }
  assertEquals(kit.windows().length, 0);
  assertEquals(kit.sessions.attached, []);
});

Deno.test("window host: hostile: a request names a vault the list does not, with another folder, or no vault", async () => {
  const kit = setUp();
  assertEquals(
    await kit.host.open({ vault: "00000000000000000000000009", path: "/vaults/alpha" }),
    {
      kind: "refused",
      reason: "unknown_vault",
    },
  );
  // A listed vault with another folder: the core and the host disagree, so nothing opens.
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/alpha" }), {
    kind: "refused",
    reason: "unknown_vault",
  });
  for (const word of PROTOTYPE_WORDS) {
    const requests = [
      { vault: word, path: "/vaults/alpha" },
      { vault: BETA, path: word },
      { vault: word, path: word },
    ];
    for (const request of requests) {
      assertEquals(await kit.host.open(request), {
        kind: "refused",
        reason: "bad_request",
      });
    }
  }
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) await kit.host.launch(`/${word}`);
  });
  assertEquals(kit.windows().length, 0);
});

Deno.test("window host: without sessions only the first window's vault is acted on", async () => {
  const kit = setUp({ sessions: NO_SESSIONS });
  kit.host.adopt(ALPHA);
  assertEquals(kit.host.canOpen, false);
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "sessions_unavailable",
  });
  assertEquals(await kit.host.launch("/vaults/gamma"), {
    kind: "refused",
    reason: "sessions_unavailable",
  });
  assertEquals(await kit.host.launch("/vaults/alpha"), { kind: "focused" });
  assertEquals(kit.windows().length, 0, "no window opened to be closed again");
  assertEquals(kit.counts.focusMain, 1);
});

Deno.test("window host: boundary: sixteen windows hold a vault and the seventeenth is refused", async () => {
  const ids = Array.from(
    { length: MAX_WINDOWS + 1 },
    (_, at) => `0000000000000000000000${String(at + 10).padStart(4, "0")}`,
  );
  const vaults = ids.map((id, at) => ({ id, path: `/many/v${at}` }));
  const kit = setUp({ known: () => vaults });
  kit.host.adopt(nth(ids, 0));
  for (let at = 1; at < MAX_WINDOWS; at++) {
    const opened = await openSettled(kit, nth(vaults, at), `window-${at}`);
    assertEquals(opened, { kind: "opened" }, `window ${at}`);
  }
  assertEquals(kit.windows().length, MAX_WINDOWS - 1);
  assertEquals(kit.host.canOpen, false);
  assertEquals(kit.states.at(-1)?.canOpen, false);
  const before = kit.sessions.attached.length;
  assertEquals(
    await kit.host.open({ vault: nth(ids, MAX_WINDOWS), path: nth(vaults, MAX_WINDOWS).path }),
    {
      kind: "refused",
      reason: "too_many_windows",
    },
  );
  assertEquals(kit.windows().length, MAX_WINDOWS - 1, "no seventeenth window flashed up");
  assertEquals(kit.sessions.attached.length, before, "and no session was started for it");
  // A window closing frees the place (the refused request used up a name, window-16).
  nth(kit.windows(), 0).close();
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(kit.host.canOpen, true);
  assertEquals(
    (await openSettled(kit, nth(vaults, MAX_WINDOWS), `window-${MAX_WINDOWS + 1}`)).kind,
    "opened",
  );
});

Deno.test("window host: a window closed while its vault is still opening keeps the claim until it has saved", async () => {
  // Open a window and close it before its session has attached.
  const kit = setUp();
  kit.host.adopt(ALPHA);
  const opening = kit.host.open({ vault: BETA, path: "/vaults/Beta" });
  await Promise.resolve();
  await Promise.resolve();
  nth(kit.windows(), 0).close();
  await Promise.resolve();
  // Mid-open and closing: nobody else may open the vault, and nothing is brought forward.
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "vault_closing",
  });
  assertEquals(kit.windows().length, 1);
  assertEquals(nth(kit.windows(), 0).forwards, 0, "a closed window is not brought forward");
  kit.sessions.settle("window-1");
  assertEquals(await opening, { kind: "refused", reason: "window_closed" });
  // The session that attached after the close is saved and ended, once.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(kit.sessions.detached, ["window-1"]);
  assertEquals(kit.host.elsewhere, []);
  assertEquals((await openSettled(kit, nth(VAULTS, 1), "window-2")).kind, "opened");
});

Deno.test("window host: a window closed while its vault saves keeps it until the save settles", async () => {
  const kit = setUp();
  kit.sessions.holdSaving = true;
  assertEquals((await openSettled(kit, nth(VAULTS, 1), "window-1")).kind, "opened");
  nth(kit.windows(), 0).close();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(kit.sessions.detached, ["window-1"]);
  assertEquals(kit.host.elsewhere, [BETA], "still held while it saves");
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "vault_closing",
  });
  assertEquals(kit.sessions.attached.length, 1, "no second writer was started");
  kit.sessions.finishSaving();
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(kit.host.elsewhere, []);
  assertEquals(kit.states.at(-1)?.elsewhere, []);
});

Deno.test("window host: a save that fails or never ends gives the vault up", async () => {
  const failing = setUp();
  failing.sessions.holdSaving = true;
  await openSettled(failing, nth(VAULTS, 1), "window-1");
  nth(failing.windows(), 0).close();
  await new Promise((done) => setTimeout(done, 0));
  failing.sessions.finishSaving(true);
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(failing.host.elsewhere, []);

  const stuck = setUp({ saveWaitMs: 20 });
  stuck.sessions.holdSaving = true;
  await openSettled(stuck, nth(VAULTS, 1), "window-1");
  nth(stuck.windows(), 0).close();
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(stuck.host.elsewhere, [BETA]);
  await new Promise((done) => setTimeout(done, 60));
  assertEquals(stuck.host.elsewhere, [], "a stuck save does not keep the vault shut for good");
});

Deno.test("window host: a vault moved before its window opens is refused, the window closed and the claim let go", async () => {
  const kit = setUp();
  kit.sessions.answer = { ok: false, reason: "vault_moved" };
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "vault_moved",
  });
  assertEquals(kit.windows().length, 1);
  assertEquals(nth(kit.windows(), 0).isClosed, true);
  assertEquals(kit.host.elsewhere, []);
  assertEquals(kit.host.canOpen, true);
  // Found again, it opens.
  kit.sessions.answer = null;
  assertEquals((await openSettled(kit, nth(VAULTS, 1), "window-2")).kind, "opened");
});

Deno.test("window host: a session that cannot start refuses by name, and one that throws does too", async () => {
  const kit = setUp();
  kit.sessions.answer = { ok: false, reason: "open_failed" };
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "open_failed",
  });
  kit.sessions.answer = "throw";
  assertEquals(await kit.host.open({ vault: BETA, path: "/vaults/Beta" }), {
    kind: "refused",
    reason: "open_failed",
  });
  assert(kit.windows().every((window) => window.isClosed));
  assertEquals(kit.host.elsewhere, []);
  assertEquals(kit.sessions.detached, [], "a session that never attached is not saved");
});

Deno.test("window host: a vault moved while open is found at its new folder only once the list says so", async () => {
  let vaults = [...VAULTS];
  const kit = setUp({ known: () => vaults });
  await openSettled(kit, nth(VAULTS, 1), "window-1");
  // The folder moved: the list still has the old place until Locate finds the vault.
  assertEquals(await kit.host.launch("/moved/beta"), { kind: "refused", reason: "unknown_vault" });
  assertEquals(
    await kit.host.launch("/vaults/beta"),
    { kind: "focused" },
    "the window still holds it",
  );
  vaults = [nth(VAULTS, 0), { id: BETA, path: "/moved/beta" }, nth(VAULTS, 2)];
  assertEquals(await kit.host.launch("/moved/beta"), { kind: "focused" });
  assertEquals(await kit.host.launch("/vaults/beta"), { kind: "refused", reason: "unknown_vault" });
  assertEquals(kit.windows().length, 1);
});

Deno.test("window host: two requests for one vault at once open one window", async () => {
  const kit = setUp();
  const first = kit.host.open({ vault: BETA, path: "/vaults/Beta" });
  const second = kit.host.launch("/vaults/beta");
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  kit.sessions.settle("window-1");
  assertEquals(
    [(await first).kind, (await second).kind].sort(),
    ["focused", "opened"],
  );
  assertEquals(kit.windows().length, 1);
  assertEquals(kit.sessions.attached.length, 1);
});

Deno.test("window host: a window's page reaches its own session once attached, and waits until then", async () => {
  const kit = setUp();
  const opening = kit.host.open({ vault: BETA, path: "/vaults/Beta" });
  await Promise.resolve();
  await Promise.resolve();
  const bindings = nth(kit.windows(), 0).specification.bindings;
  assert(bindings !== undefined);
  let answered: unknown = null;
  const asking = Promise.resolve(bindings["notoriousRequest"]?.({ id: 1 })).then((
    value,
  ) => (answered = value));
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(answered, null, "waits for the session");
  kit.sessions.settle("window-1");
  await opening;
  await asking;
  assertEquals(answered, "window-1 answered");
  assertEquals(kit.sessions.ends.get("window-1")?.received, [{ id: 1 }]);
});

Deno.test("window host: a window whose session never attached answers its page with why", async () => {
  const kit = setUp();
  kit.sessions.answer = { ok: false, reason: "vault_moved" };
  const opening = kit.host.open({ vault: BETA, path: "/vaults/Beta" });
  await opening;
  const bindings = nth(kit.windows(), 0).specification.bindings;
  assert(bindings !== undefined);
  let failure: unknown = null;
  await Promise.resolve(bindings["notoriousRequest"]?.({ id: 1 })).catch((
    error,
  ) => (failure = error));
  assert(failure instanceof Error);
});

Deno.test("window host: a window's own buttons close it, and Exit quits the app", async () => {
  const kit = setUp();
  await openSettled(kit, nth(VAULTS, 1), "window-1");
  const window = nth(kit.windows(), 0);
  window.specification.onQuitRequest?.();
  assertEquals(kit.counts.quit, 1);
  window.specification.onSystemClose?.();
  assertEquals(window.isClosed, false, "Windows closing a window ends nothing else");
  window.pressClose();
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(window.isClosed, true);
  assertEquals(kit.sessions.detached, ["window-1"]);
});

Deno.test("window host: quitting closes every window and saves each vault once", async () => {
  const kit = setUp();
  await openSettled(kit, nth(VAULTS, 1), "window-1");
  await openSettled(kit, nth(VAULTS, 2), "window-2");
  await kit.host.closeAll();
  assert(kit.windows().every((window) => window.isClosed));
  assertEquals(kit.sessions.detached.sort(), ["window-1", "window-2"]);
  await kit.host.closeAll();
  assertEquals(kit.sessions.detached.length, 2, "a second quit saves nothing twice");
});

Deno.test("window host: openCount counts windows still open, and the last one closing says so once (#246)", async () => {
  const kit = setUp();
  assertEquals(kit.host.openCount, 0);
  await openSettled(kit, nth(VAULTS, 1), "window-1");
  await openSettled(kit, nth(VAULTS, 2), "window-2");
  assertEquals([kit.host.openCount, kit.counts.empty], [2, 0]);
  const tick = () => new Promise((done) => setTimeout(done, 0));
  nth(kit.windows(), 0).pressClose();
  await tick();
  assertEquals([kit.host.openCount, kit.counts.empty], [1, 0], "one window is still open");
  kit.sessions.holdSaving = true;
  nth(kit.windows(), 1).pressClose();
  await tick();
  // A window that has closed is not open, even while its vault saves.
  assertEquals([kit.host.openCount, kit.counts.empty], [0, 1]);
  kit.sessions.finishSaving();
  await tick();
  assertEquals(kit.counts.empty, 1, "told once, not again when the saves settle");
});

Deno.test("window host: a window that fails to attach never counts as open and never says the last closed", async () => {
  const kit = setUp();
  kit.sessions.answer = { ok: false, reason: "vault_moved" };
  await kit.host.open({ vault: BETA, path: nth(VAULTS, 1).path });
  assertEquals([kit.host.openCount, kit.counts.empty], [0, 0]);
});

Deno.test("window host: path keys: one folder, one key; look-alikes stay apart", () => {
  assertEquals(pathKey("/vaults/alpha", false), "/vaults/alpha");
  assertEquals(pathKey("/vaults//alpha/./", false), "/vaults/alpha");
  assertEquals(pathKey("/vaults/x/../alpha", false), "/vaults/alpha");
  assertEquals(pathKey("/..", false), "/", "a path cannot climb above the root");
  assertEquals(pathKey("/vaults/Alpha", false) === pathKey("/vaults/alpha", false), false);
  assertEquals(pathKey("/vaults/Alpha", true), pathKey("/vaults/alpha", true));
  // Composed and decomposed spellings of one name are one folder.
  assertEquals(pathKey("/v/caf\u00E9", false), pathKey("/v/cafe\u0301", false));
  // Different letters that look the same, and the full width forms, are different folders.
  assertEquals(pathKey("/v/a", false) === pathKey("/v/\u0430", false), false);
  assertEquals(pathKey("/v/a", false) === pathKey("/v/\uFF41", false), false);
  assertEquals(pathKey("//server/share/v", false), "//server/share/v");
  for (
    const bad of ["", "relative", "/v/\u202Ex", "/v/\u200Bx", "/v/\u0000", "/" + "x".repeat(1_100)]
  ) {
    assertEquals(pathKey(bad, false), null, bad.slice(0, 20));
  }
  if (Deno.build.os === "windows") {
    assertEquals(pathKey("C:\\Vaults\\Alpha\\", true), "c:/vaults/alpha");
    assertEquals(pathKey("C:\\Vaults\\Alpha", true), pathKey("c:/vaults/alpha/", true));
  }
});
