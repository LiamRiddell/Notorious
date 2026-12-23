/**
 * How long Notorious runs (#265, ADR-0036): the close button hides the window into the tray, the
 * tray shows it again and quits, quitting with the window is a setting, Quit saves before any
 * window closes, a close by Windows is recorded so it is no crash, and quitting in the middle of
 * an agent's writing loses nothing.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry, VALUE_EDGES } from "#test-kit";
import {
  APPROVAL_REQUEST,
  type ApprovalRequest,
  MAX_ACCESS_REASON,
  MAX_NAME,
} from "@notorious/protocol";
import { HeadlessShell } from "@notorious/shell";
import { check, ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import type { LaunchRequest } from "../launchRequest.ts";
import {
  AppLifetime,
  type LifetimeCore,
  trayMenu,
  trayTooltip,
  waitingRequests,
} from "../appLifetime.ts";
import { AppCore, type ApprovalRequest as SentRequest } from "@notorious/core";

const ICON = new Uint8Array([137, 80, 78, 71]);

/**
 * A core double whose state the test sets, telling the lifetime when it changes.
 */
class FakeCore implements LifetimeCore {
  working: string[] = [];
  approvals: unknown[] = [];
  close: "tray" | "quit" = "tray";
  readonly #listeners = new Set<(event: { type: string }) => void>();
  listen(listener: (event: { type: string }) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  snapshot() {
    return Promise.resolve({
      working: this.working,
      approvals: this.approvals,
      preferences: { close: this.close },
    });
  }
  tell(type: string): void {
    for (const listener of this.#listeners) listener({ type });
  }
  tellWith(event: { type: string }): void {
    for (const listener of this.#listeners) listener(event);
  }
  /**
   * What closing would cost, as the test sets it; null makes the check fail.
   */
  cost: { unsaved: boolean; agents: string[] } | null = { unsaved: false, agents: [] };
  asked = 0;
  closeCheck() {
    return this.cost === null
      ? Promise.reject(new Error("core stopped"))
      : Promise.resolve(this.cost);
  }
  askToClose(): void {
    this.asked++;
  }
}

/**
 * A lifetime on the headless shell, counting quits and the closes Windows made.
 */
function lifetimeOf(core: FakeCore, icon: Uint8Array | null = ICON, others = { open: 0 }) {
  // The headless shell stands in for the window; each count and launch is told to the test.
  const shell = new HeadlessShell();
  let quits = 0;
  let marks = 0;
  const launches: LaunchRequest[] = [];
  const lifetime = new AppLifetime({
    shell,
    openWindow: (handlers, look) =>
      shell.openWindow({
        title: "Notorious",
        width: 800,
        height: 600,
        html: "<p>page</p>",
        ...handlers,
        ...look,
      }),
    trayIcon: icon,
    core,
    quit: () => {
      quits++;
      return Promise.resolve();
    },
    closedByWindows: () => void marks++,
    onLaunch: (launch) => void launches.push(launch),
    otherWindows: () => others.open,
  });
  return { shell, lifetime, quits: () => quits, marks: () => marks, launches };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

Deno.test("lifetime: the close button hides Notorious into the tray; the tray shows it again", async () => {
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore());
  lifetime.start();
  assertEquals(shell.windows.length, 1);
  shell.windows[0]?.pressClose();
  await settle();
  // Hidden, never closed: closing the last window would end the process.
  assertEquals([lifetime.windowOpen, quits(), shell.windows[0]?.isClosed], [false, 0, false]);
  assertEquals(shell.windows[0]?.hidden, true);
  shell.tray?.choose("open");
  assertEquals([shell.windows.length, shell.windows[0]?.hidden, lifetime.windowOpen], [
    1,
    false,
    true,
  ]);
  // A window already shown is brought forward, not opened twice.
  shell.tray?.click();
  lifetime.openWindow();
  assertEquals(shell.windows.length, 1);
});

Deno.test("lifetime: Quit in the tray quits once, saving before the window goes", async () => {
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore());
  lifetime.start();
  await settle();
  shell.tray?.choose("quit");
  shell.tray?.choose("quit");
  await lifetime.quit();
  assertEquals(quits(), 1);
  assertEquals([shell.windows[0]?.hidden, shell.windows[0]?.isClosed], [true, false]);
  assertEquals(shell.tray?.closed, true);
  lifetime.openWindow();
  assertEquals(shell.windows[0]?.hidden, true, "nothing shows once quitting has begun");
  shell.windows[0]?.pressClose();
  await settle();
  assertEquals(quits(), 1);
});

Deno.test("lifetime: with quit chosen, or no tray, the close button quits", async () => {
  const core = new FakeCore();
  core.close = "quit";
  const chosen = lifetimeOf(core);
  chosen.lifetime.start();
  chosen.shell.windows[0]?.pressClose();
  await settle();
  assertEquals(chosen.quits(), 1);
  const trayless = lifetimeOf(new FakeCore(), null);
  trayless.lifetime.start();
  assertEquals(trayless.shell.tray, null);
  trayless.shell.windows[0]?.pressClose();
  await settle();
  assertEquals(trayless.quits(), 1);
});

Deno.test("lifetime: the tray says how agents are getting on, and an agent asking opens the window", async () => {
  const core = new FakeCore();
  const { shell, lifetime } = lifetimeOf(core);
  lifetime.start();
  await settle();
  // Quiet at first; then two boards with agents on them and one agent asking.
  assertEquals(shell.tray?.tooltip, "Notorious");
  core.working = ["b1", "b2"];
  core.approvals = [{ id: "r1" }];
  core.tell("boards.working");
  await settle();
  assertEquals(shell.tray?.tooltip, "Notorious, an agent is asking to connect");
  shell.windows[0]?.pressClose();
  await settle();
  shell.tray?.choose("asking");
  assertEquals(lifetime.windowOpen, true);
  assertEquals(trayMenu(0, 0).filter((row) => row !== "separator").map((row) => row.label), [
    "Open Notorious",
    "No agents are working",
    "Quit Notorious",
  ]);
  assertEquals(
    trayMenu(1, 0).find((row) => row !== "separator" && row.id === "agents"),
    { id: "agents", label: "An agent is working on 1 board", enabled: false },
  );
  assertEquals(trayTooltip(2, 0), "Notorious, agents are working");
});

Deno.test("lifetime: quitting from the tray in the middle of an agent's writing loses nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-quit-" }));
  const appState = new MemoryAppState();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  try {
    const core = await AppCore.start(options, () => newId());
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const board = ownField(
      await runBoardCommand(core, { name: "Budget" }),
      "board",
    );
    assert(typeof board === "string");
    const shell = new HeadlessShell();
    const lifetime = new AppLifetime({
      shell,
      openWindow: (handlers) =>
        shell.openWindow({ title: "Notorious", width: 800, height: 600, html: "x", ...handlers }),
      trayIcon: ICON,
      core,
      quit: () => core.close(),
    });
    lifetime.start();
    shell.windows[0]?.pressClose();
    // An agent keeps writing with no window, and Quit comes between two of its notes.
    for (let index = 0; index < 10; index++) {
      const block = { id: `n${index}`, kind: "note", x: index * 10, y: 0, w: 320, h: 120 };
      assertEquals(
        (await core.run(board, [{ command: "board.block.add", input: { block } }], null)).ok,
        true,
      );
    }
    shell.tray?.choose("quit");
    await lifetime.quit();
    const again = await AppCore.start(options, () => newId());
    try {
      assert(await again.reopenLast());
      assertEquals((await again.openBoard(board)).blocks.length, 10);
    } finally {
      await again.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("lifetime: each agent request that starts waiting flashes the taskbar once", async () => {
  const core = new FakeCore();
  const { shell, lifetime } = lifetimeOf(core);
  lifetime.start();
  await settle();
  const window = shell.windows[0];
  assert(window !== undefined);
  const approvals = (requests: unknown[]) => {
    const event = { type: "agent.approvals", approvals: requests };
    core.tellWith(event);
  };
  approvals([{ id: "a", name: "Research", status: "waiting" }]);
  assertEquals(window.flashes, 1);
  // The same request again, or one that expired, flashes nothing new.
  approvals([{ id: "a", name: "Research", status: "waiting" }]);
  approvals([{ id: "a", name: "Research", status: "expired" }]);
  assertEquals(window.flashes, 1);
  approvals([
    { id: "a", name: "Research", status: "waiting" },
    { id: "b", name: "Writer", status: "waiting" },
  ]);
  assertEquals(window.flashes, 2);
  // Malformed events flash nothing and never throw.
  for (const bad of [null, "x", [null, 7, { id: 1, status: "waiting" }], { id: "c" }]) {
    approvals(Array.isArray(bad) ? bad : [bad]);
  }
  assertEquals(window.flashes, 2);
});

Deno.test("waitingRequests: only well formed requests that are still waiting", () => {
  assertEquals(waitingRequests({ type: "agent.approvals" }), []);
  const event = {
    type: "agent.approvals",
    approvals: [
      { id: "a", name: "Research", status: "waiting" },
      { id: "b", name: "Writer", status: "expired" },
      { id: "c", name: "Wider", status: "waiting", wider: { has: "read", reason: null } },
      { id: "d", name: "Reason", status: "waiting", wider: { has: "board", reason: "To edit" } },
      { id: 7, name: "Number id", status: "waiting" },
      { id: "e", status: "waiting" },
      null,
    ],
  };
  assertEquals(waitingRequests(event), ["a", "c", "d"]);
});

Deno.test("waitingRequests: an entry the core never sends hides only itself", async () => {
  const good = { id: "good", name: "Research", status: "waiting" };
  const hostile: unknown[] = [
    { id: "a".repeat(65), name: "Research", status: "waiting" },
    { id: "a", name: "x".repeat(MAX_NAME + 1), status: "waiting" },
    { id: "a", name: "Research", status: "Waiting" },
    { id: "a", name: "Research", status: "waiting", extra: true },
    { id: "a", name: "Research", status: "waiting", wider: { has: "everything", reason: null } },
    {
      id: "a",
      name: "Research",
      status: "waiting",
      wider: { has: "read", reason: "x".repeat(MAX_ACCESS_REASON + 1) },
    },
    Object.defineProperty({ name: "Research", status: "waiting" }, "id", {
      enumerable: true,
      get: () => {
        throw new Error("read");
      },
    }),
    Object.create({ id: "inherited", name: "Research", status: "waiting" }),
    new Proxy({}, {
      ownKeys: () => {
        throw new Error("read");
      },
    }),
    ...VALUE_EDGES,
  ];
  await expectPrototypeUntouched(() => {
    for (const [index, entry] of hostile.entries()) {
      const event = { type: "agent.approvals", approvals: [entry, good] };
      assertEquals(waitingRequests(event), ["good"], `entry ${index}`);
    }
    // A prototype name is only text: one the id pattern allows counts, "__proto__" does not.
    const named = PROTOTYPE_WORDS.map((word) => ({ id: word, name: word, status: "waiting" }));
    const waiting = waitingRequests({ type: "agent.approvals", approvals: named });
    assert(waiting.includes("constructor"));
    assert(!waiting.includes("__proto__"));
    assert(waiting.every((id) => PROTOTYPE_WORDS.includes(id)));
  });
});

Deno.test("waitingRequests: an event with no readable list waits on nothing", () => {
  const events: unknown[] = [
    { type: "agent.approvals" },
    { type: "agent.approvals", approvals: "a" },
    { type: "agent.approvals", approvals: { 0: "a", length: 1 } },
    { type: "agent.approvals", approvals: null },
    {
      ...{ type: "agent.approvals" },
      approvals: Array.from({ length: 1_001 }, (_, index) => ({
        id: `a${index}`,
        name: "Research",
        status: "waiting",
      })),
    },
  ];
  for (const event of events) assertEquals(waitingRequests(event), []);
  const full = Array.from({ length: 1_000 }, (_, index) => ({
    id: `a${index}`,
    name: "Research",
    status: "waiting",
  }));
  assertEquals(waitingRequests({ type: "agent.approvals", approvals: full }).length, 1_000);
});

Deno.test("lifetime: a second start brings the open window to the front instead of another", async () => {
  const core = new FakeCore();
  const { shell, lifetime } = lifetimeOf(core);
  lifetime.start();
  await settle();
  lifetime.openWindow();
  lifetime.openWindow();
  assertEquals(shell.windows.length, 1);
  assertEquals(shell.windows[0]?.forwards, 2);
});

Deno.test("lifetime: a second start's vault is told after its window comes forward, and never when quitting (#246)", async () => {
  const { shell, lifetime, launches } = lifetimeOf(new FakeCore());
  lifetime.start();
  await settle();
  lifetime.openWindow();
  lifetime.openWindow({ vault: "/vaults/trips" });
  assertEquals(shell.windows[0]?.forwards, 2, "the window comes forward either way");
  assertEquals(launches, [{ vault: "/vaults/trips" }]);
  void lifetime.quit();
  lifetime.openWindow({ vault: "/vaults/late" });
  assertEquals(launches.length, 1, "a launch after Quit is dropped");
});

Deno.test("lifetime: a second start shows the window hidden in the tray", async () => {
  const { shell, lifetime } = lifetimeOf(new FakeCore());
  lifetime.start();
  shell.windows[0]?.pressClose();
  await settle();
  lifetime.openWindow();
  assertEquals([shell.windows.length, shell.windows[0]?.hidden], [1, false]);
});

Deno.test("lifetime: Alt+F4 is recorded at once, whatever is chosen, and then quits", async () => {
  for (const close of ["tray", "quit"] as const) {
    const core = new FakeCore();
    core.close = close;
    const { shell, lifetime, quits, marks } = lifetimeOf(core);
    lifetime.start();
    await settle();
    shell.windows[0]?.closeBySystem();
    // Recorded in the same turn: the runtime ends the process right after.
    assertEquals(marks(), 1, close);
    await settle();
    assertEquals([quits(), lifetime.windowOpen], [1, false], close);
  }
});

Deno.test("lifetime: with other windows open, the first window's close button only hides it, whatever closing is set to (#246)", async () => {
  for (const close of ["tray", "quit"] as const) {
    const core = new FakeCore();
    core.close = close;
    const others = { open: 1 };
    const { shell, lifetime, quits } = lifetimeOf(core, ICON, others);
    lifetime.start();
    shell.windows[0]?.pressClose();
    await settle();
    assertEquals([quits(), shell.windows[0]?.hidden, lifetime.windowOpen], [0, true, false], close);
    // The last other window closing ends the app when closing is set to quit, and not otherwise.
    others.open = 0;
    await lifetime.othersClosed();
    assertEquals(quits(), close === "quit" ? 1 : 0, close);
  }
});

Deno.test("lifetime: with no tray the hidden first window ends the app once the others have closed", async () => {
  const others = { open: 1 };
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore(), null, others);
  lifetime.start();
  shell.windows[0]?.pressClose();
  await settle();
  assertEquals(quits(), 0);
  others.open = 0;
  await lifetime.othersClosed();
  await lifetime.othersClosed();
  assertEquals(quits(), 1, "once, however often it is told");
});

Deno.test("lifetime: Windows closing the first window leaves the other windows and the app running, and the last of them ends it", async () => {
  const others = { open: 2 };
  const { shell, lifetime, quits, marks } = lifetimeOf(new FakeCore(), ICON, others);
  lifetime.start();
  await settle();
  shell.windows[0]?.closeBySystem();
  await settle();
  assertEquals([quits(), marks(), lifetime.windowOpen], [0, 0, false], "no quit, nothing marked");
  // The tray brings a first window back while the others are still open.
  shell.tray?.choose("open");
  assertEquals([shell.windows.length, lifetime.windowOpen], [2, true]);
  // With the first window gone, the last other window closing quits at once.
  const gone = { open: 1 };
  const second = lifetimeOf(new FakeCore(), ICON, gone);
  second.lifetime.start();
  second.shell.windows[0]?.closeBySystem();
  await settle();
  assertEquals(second.quits(), 0);
  gone.open = 0;
  await second.lifetime.othersClosed();
  assertEquals(second.quits(), 1);
});

Deno.test("lifetime: othersClosed does nothing while another window is open, while quitting, or while the first window shows", async () => {
  const core = new FakeCore();
  core.close = "quit";
  const others = { open: 1 };
  const { lifetime, quits } = lifetimeOf(core, ICON, others);
  lifetime.start();
  await lifetime.othersClosed();
  others.open = 0;
  await lifetime.othersClosed();
  assertEquals(quits(), 0, "the first window is on screen");
  await lifetime.quit();
  await lifetime.othersClosed();
  assertEquals(quits(), 1);
});

Deno.test("lifetime: the close button with a core that cannot answer keeps Notorious in the tray", async () => {
  const core = new FakeCore();
  core.snapshot = () => Promise.reject(new Error("core stopped"));
  const { shell, lifetime, quits } = lifetimeOf(core);
  lifetime.start();
  shell.windows[0]?.pressClose();
  await settle();
  assertEquals([quits(), shell.windows[0]?.hidden], [0, true]);
});

Deno.test("waitingRequests: every request the core can send is an APPROVAL_REQUEST", () => {
  // The core's own type must fit the shared model, so a request it sends is never skipped.
  const sent: SentRequest[] = [
    { id: "a", name: "Research", status: "waiting" },
    { id: "b", name: "Research", status: "expired", wider: { has: "board", reason: "To edit" } },
  ];
  const shared: ApprovalRequest[] = sent;
  for (const request of shared) assert(check(APPROVAL_REQUEST, request).ok);
  assertEquals(waitingRequests({ type: "agent.approvals", approvals: sent }), ["a"]);
});

Deno.test("lifetime: Exit in the page quits once, whatever closing is set to", async () => {
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore());
  lifetime.start();
  const quit = shell.windows[0]?.specification.onQuitRequest;
  quit?.();
  quit?.();
  await settle();
  assertEquals([quits(), shell.windows[0]?.hidden, shell.windows[0]?.isClosed], [1, true, false]);
});

Deno.test("lifetime: a click, a double click and the tray's Open all show the window as it was left (#1225)", async () => {
  for (const reopen of ["click", "double click", "open", "second start"]) {
    const { shell, lifetime } = lifetimeOf(new FakeCore());
    lifetime.start();
    const window = shell.windows[0];
    window?.setPage("<p>a board, as the person left it</p>");
    window?.pressClose();
    await settle();
    if (reopen === "click") shell.tray?.click();
    if (reopen === "double click") {
      shell.tray?.click();
      shell.tray?.click();
    }
    if (reopen === "open") shell.tray?.choose("open");
    if (reopen === "second start") lifetime.openWindow();
    // The same window, shown again with its page: no new window and no page to load over.
    assertEquals(shell.windows.length, 1, reopen);
    assertEquals(
      [window?.hidden, window?.isClosed, lifetime.windowOpen],
      [false, false, true],
      reopen,
    );
    assertEquals(window?.page, "<p>a board, as the person left it</p>", reopen);
  }
});

Deno.test("lifetime: closing to the tray and opening again, many times over, never makes a second window", async () => {
  const { shell, lifetime } = lifetimeOf(new FakeCore());
  lifetime.start();
  for (let round = 0; round < 50; round++) {
    shell.windows[0]?.pressClose();
    await settle();
    // A person clicking again while it comes back, or with it still on screen.
    shell.tray?.click();
    shell.tray?.choose("open");
    lifetime.openWindow();
  }
  assertEquals([shell.windows.length, lifetime.windowOpen, shell.windows[0]?.hidden], [
    1,
    true,
    false,
  ]);
});

Deno.test("lifetime: Windows closing the first window with others open keeps a stand-in ready, hidden, for the tray (#1225)", async () => {
  const others = { open: 1 };
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore(), ICON, others);
  lifetime.start();
  shell.windows[0]?.closeBySystem();
  await settle();
  // The stand-in is open at once, hidden, loading its page while nobody sees it.
  const standIn = shell.windows[1];
  assertEquals([shell.windows.length, standIn?.hidden, standIn?.specification.startsHidden], [
    2,
    true,
    true,
  ]);
  assertEquals([lifetime.windowOpen, quits()], [false, 0]);
  // The tray shows that window: no third window, and nothing to load.
  shell.tray?.click();
  assertEquals([shell.windows.length, standIn?.hidden, lifetime.windowOpen], [2, false, true]);
  // Once shown it is the first window: its close button hides it into the tray as before.
  standIn?.pressClose();
  await settle();
  assertEquals([standIn?.hidden, standIn?.isClosed, quits()], [true, false, 0]);
  others.open = 0;
  await lifetime.othersClosed();
  assertEquals(quits(), 0, "a shown first window hidden in the tray keeps the app in the tray");
});

Deno.test("lifetime: a stand-in nobody showed counts as the gone first window when the others close", async () => {
  const others = { open: 1 };
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore(), ICON, others);
  lifetime.start();
  shell.windows[0]?.closeBySystem();
  await settle();
  others.open = 0;
  await lifetime.othersClosed();
  assertEquals(quits(), 1, "the person closed the first window, so the app ends with the last");
  // Quitting opens no stand-in for a window that closes after.
  assertEquals(shell.windows.length, 2);
});

Deno.test("lifetime: a stand-in that closes before anyone shows it is not replaced, so no loop opens", async () => {
  const others = { open: 1 };
  const { shell, lifetime, quits } = lifetimeOf(new FakeCore(), ICON, others);
  lifetime.start();
  shell.windows[0]?.closeBySystem();
  await settle();
  shell.windows[1]?.closeBySystem();
  await settle();
  assertEquals([shell.windows.length, quits(), lifetime.windowOpen], [2, 0, false]);
  // The tray still opens a first window when asked.
  shell.tray?.choose("open");
  assertEquals([shell.windows.length, lifetime.windowOpen, shell.windows[2]?.hidden], [
    3,
    true,
    false,
  ]);
});

Deno.test("lifetime: a stand-in the shell cannot open leaves the tray to open a window when asked", async () => {
  // A shell that refuses windows while the test says so, standing in for a runtime that fails.
  const shell = new HeadlessShell();
  const others = { open: 1 };
  let refuse = false;
  const lifetime = new AppLifetime({
    shell,
    openWindow: (handlers, look) => {
      if (refuse) throw new Error("the runtime made no window");
      return shell.openWindow({
        title: "Notorious",
        width: 800,
        height: 600,
        html: "<p>page</p>",
        ...handlers,
        ...look,
      });
    },
    trayIcon: ICON,
    core: new FakeCore(),
    quit: () => Promise.resolve(),
    otherWindows: () => others.open,
  });
  lifetime.start();
  refuse = true;
  shell.windows[0]?.closeBySystem();
  await settle();
  assertEquals([shell.windows.length, lifetime.windowOpen], [1, false]);
  refuse = false;
  shell.tray?.click();
  assertEquals([shell.windows.length, lifetime.windowOpen], [2, true]);
});

Deno.test("lifetime: no stand-in opens while quitting, nor when the first window was the last", async () => {
  const others = { open: 1 };
  const quitting = lifetimeOf(new FakeCore(), ICON, others);
  quitting.lifetime.start();
  void quitting.lifetime.quit();
  quitting.shell.windows[0]?.closeBySystem();
  await settle();
  assertEquals(quitting.shell.windows.length, 1);
  const alone = lifetimeOf(new FakeCore());
  alone.lifetime.start();
  alone.shell.windows[0]?.closeBySystem();
  await settle();
  assertEquals([alone.shell.windows.length, alone.quits()], [1, 1]);
});
