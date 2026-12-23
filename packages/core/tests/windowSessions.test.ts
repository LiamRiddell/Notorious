/**
 * @module
 * The core's session for each window (#246, ADR-0271): two windows show two vaults at once, each
 * answered for its own vault, with events only for what it follows; a vault is shown by one window
 * at a time; a window that closes ends its own session after its saves settle and nothing else;
 * and a window that was never opened, has closed, or asks for another window's board is refused
 * by name. Hostile: window names that are not names, the seventeenth window, two windows racing for
 * one vault, a vault moved while a window shows it, an agent holding a lock while its window closes,
 * and replicas that must agree after all of it.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, removeWithRetry, renameWithRetry, TEXT_EDGES } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import {
  MAIN_WINDOW,
  MAX_SESSIONS,
  SESSION_REFUSAL_TEXT,
  SessionRefusal,
  WINDOW_GONE,
} from "../src/windowSession.ts";
import { ask, cursorNow, follow, nextEvent, openVaultOf, send, snapshotOf } from "../testing.ts";

/**
 * A vault with one board, as the tests name it.
 */
interface Made {
  readonly id: string;
  readonly path: string;
  readonly board: string;
}

/**
 * Two vaults in a temporary folder, each with one board. `main` is the one the first window shows;
 * `beside` is on the recent list and ready to open in a window of its own.
 */
interface Kit {
  readonly core: AppCore;
  readonly root: string;
  readonly main: Made;
  readonly beside: Made;
}

/**
 * The text at `path` in an answer, failing the test when there is none.
 */
function textOf(value: unknown, ...path: string[]): string {
  let at = value;
  for (const key of path) at = typeof at === "object" && at !== null ? Reflect.get(at, key) : null;
  if (typeof at !== "string") throw new Error(`no ${path.join(".")} in ${JSON.stringify(value)}`);
  return at;
}

/**
 * Makes a vault called `name` with one board, shown in the first window.
 */
async function makeVault(core: AppCore, root: string, name: string): Promise<Made> {
  const made = await core.runCommand("app.vault.create", { name, location: root });
  const board = textOf(await runBoardCommand(core, { name: "Plan" }), "board");
  return { id: textOf(made, "vault", "id"), path: textOf(made, "vault", "path"), board };
}

async function withKit(run: (kit: Kit) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-sessions-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    const beside = await makeVault(core, root, "Research");
    const main = await makeVault(core, root, "Personal");
    await run({ core, root, main, beside });
  } finally {
    await core.close();
    await removeWithRetry(root).catch(() => {});
  }
}

/**
 * A note added to a board, as a board.run request.
 */
function addNote(board: string, id: string) {
  return {
    type: "board.run",
    board,
    note: null,
    commands: [{
      command: "board.block.add",
      input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "1 + 1" } },
    }],
  };
}

/**
 * The block ids on `board` of the vault in `path`, read by a fresh core from disk.
 */
async function savedBlocks(root: string, path: string, board: string): Promise<string[]> {
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Reader", defaultLocation: root },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.open", { path });
    return (await core.openBoard(board)).blocks.map((block) => block.id).sort();
  } finally {
    await core.close();
  }
}

/**
 * Waits until `ready` holds, or fails after five seconds.
 */
async function until(ready: () => boolean): Promise<void> {
  for (let tries = 0; tries < 200 && !ready(); tries++) {
    await new Promise((done) => setTimeout(done, 25));
  }
  assert(ready(), "timed out");
}

/**
 * The sorted block ids on a board as the person's view holds them, once it holds `count` (the
 * view hears of a write as the board's next message).
 */
async function blocksWhen(core: AppCore, board: string, count: number): Promise<string[]> {
  let ids: string[] = [];
  for (let tries = 0; tries < 200 && ids.length < count; tries++) {
    ids = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
    if (ids.length < count) await new Promise((done) => setTimeout(done, 25));
  }
  return ids;
}

/**
 * The refusal a call is rejected with, failing the test when it is anything else.
 */
async function refusedWith(call: () => Promise<unknown>): Promise<SessionRefusal> {
  const error = await call().then(() => null, (thrown: unknown) => thrown);
  assert(error instanceof SessionRefusal, `expected a session refusal, got ${String(error)}`);
  return error;
}

Deno.test("windows: a second window shows another vault while the first keeps its own", async () => {
  await withKit(async ({ core, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    assertEquals(core.windowVault(MAIN_WINDOW), main.id);
    assertEquals(core.windowVault("window-2"), beside.id);
    assertEquals(openVaultOf(await core.snapshot()).id, main.id);
    assertEquals(openVaultOf(await core.snapshot("window-2")).id, beside.id);
    assertEquals([...core.attachedVaults].sort(), [main.id, beside.id].sort());
    // Each window's launcher says the other's vault is open elsewhere, never its own.
    assertEquals((await core.snapshot("window-2")).windows.elsewhere, [main.id]);
    assertEquals((await core.snapshot()).windows.elsewhere, []);
    core.windowsChanged({ canOpen: true, elsewhere: [beside.id] });
    assertEquals((await core.snapshot()).windows.elsewhere, [beside.id]);
    assertEquals((await core.snapshot("window-2")).windows.elsewhere, [main.id]);
    // Each window lists the boards of its own vault alone.
    assertEquals(core.boards().map((board) => board.id), [main.board]);
    assertEquals(core.boards("window-2").map((board) => board.id), [beside.board]);
    // The vault the next start reopens is the first window's.
    assertEquals(core.openVaultId, main.id);
  });
});

Deno.test("windows: each bridge is answered for its own window and hears only what it follows", async () => {
  await withKit(async ({ core, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const one = new PageBridge(core);
    const two = new PageBridge(core, { window: "window-2" });
    try {
      assertEquals(openVaultOf(await ask(one, { type: "app.state" })).id, main.id);
      assertEquals(openVaultOf(await ask(two, { type: "app.state" })).id, beside.id);
      await follow(one, "app");
      await follow(one, `board/${main.board}`);
      await follow(two, "app");
      await follow(two, `board/${beside.board}`);
      const cursorOne = await cursorNow(one);
      const cursorTwo = await cursorNow(two);
      await ask(two, addNote(beside.board, "from-two"));
      const patch = await nextEvent(two, cursorTwo, "board.patch");
      assertEquals(patch.topic, `board/${beside.board}`);
      // The first window sees its own edit and none of the second's.
      await ask(one, addNote(main.board, "from-one"));
      const heard = (await one.next(cursorOne)).events;
      assert(heard.some((event) => event.topic === `board/${main.board}`));
      assert(heard.every((event) => event.topic !== `board/${beside.board}`));
      assertEquals(one.topics.includes(`board/${beside.board}`), false);
    } finally {
      one.close();
      two.close();
    }
  });
});

Deno.test("windows: a window reaches the boards and vault of its own window alone", async () => {
  await withKit(async ({ core, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const one = new PageBridge(core);
    const two = new PageBridge(core, { window: "window-2" });
    try {
      const reach = async (bridge: PageBridge, board: string) =>
        (await send(bridge, addNote(board, "x"))).ok;
      assertEquals(
        await reach(two, main.board),
        false,
        "window 2 asked for the first window's board",
      );
      assertEquals(await reach(one, beside.board), false, "window 1 asked for window 2's board");
      for (const method of ["board.open", "board.sync", "replay.open"]) {
        assertEquals((await send(two, { type: method, board: main.board })).ok, false, method);
      }
      // Following another window's board, vault, activity or connections is refused too.
      for (const topic of [`board/${main.board}`, `connections/${main.board}`]) {
        const reply = await two.receive({ type: "subscribe", id: 9, topic, after: null });
        assertEquals(reply.ok, false, topic);
      }
      for (const topic of [`vault/${main.id}`, `activity/${main.id}`]) {
        const reply = await two.receive({ type: "subscribe", id: 10, topic, after: null });
        assertEquals(reply.ok, false, topic);
      }
      assertEquals(two.topics, []);
      const listing = (vault: string) => ({
        type: "activity.list",
        vault,
        board: null,
        thread: null,
        writer: null,
        name: null,
        before: null,
        limit: 5,
      });
      assertEquals((await send(two, listing(main.id))).ok, false);
      assertEquals((await send(two, listing(beside.id))).ok, true, "its own vault is listed");
      // Commands in window 2 run in window 2's vault, whatever vault the first window shows.
      const made = await ask(two, {
        type: "command.run",
        command: "vault.project.create",
        input: { name: "Beside only" },
      });
      assert(Object.keys(made).length > 0);
      const inBeside = core.boards("window-2");
      assertEquals(inBeside.length, 1);
      assertEquals(
        snapshotOf(await ask(one, { type: "app.state" })).entries.some((entry) =>
          entry.name === "Beside only"
        ),
        false,
      );
      assertEquals(
        snapshotOf(await ask(two, { type: "app.state" })).entries.some((entry) =>
          entry.name === "Beside only"
        ),
        true,
      );
    } finally {
      one.close();
      two.close();
    }
  });
});

Deno.test("windows: a vault is shown by one window at a time", async () => {
  await withKit(async ({ core, main, beside }) => {
    const refusal = await refusedWith(() => core.openWindow("window-2", main.id, main.path));
    assertEquals(refusal.reason, "vault_elsewhere");
    assertEquals(refusal.message, SESSION_REFUSAL_TEXT.vault_elsewhere);
    assertEquals(core.hasWindow("window-2"), false, "a refused window leaves no session");
    await core.openWindow("window-2", beside.id, beside.path);
    // The first window opening the vault window 2 shows is refused, and window 2 is untouched.
    await assertRejects(
      () => core.runCommand("app.vault.open", { path: beside.path }),
      Error,
    );
    assertEquals(core.windowVault(MAIN_WINDOW), main.id);
    assertEquals(core.windowVault("window-2"), beside.id);
    assertEquals(openVaultOf(await core.snapshot("window-2")).id, beside.id);
    // The same vault by a third window is refused as well.
    assertEquals(
      (await refusedWith(() => core.openWindow("window-3", beside.id, beside.path))).reason,
      "vault_elsewhere",
    );
  });
});

Deno.test("windows: two windows racing to open one vault leave exactly one holding it", async () => {
  await withKit(async ({ core, beside }) => {
    const names = ["window-2", "window-3", "window-4"];
    const results = await Promise.allSettled(
      names.map((name) => core.openWindow(name, beside.id, beside.path)),
    );
    assertEquals(results.filter((result) => result.status === "fulfilled").length, 1);
    for (const result of results) {
      if (result.status === "rejected") {
        assert(result.reason instanceof SessionRefusal);
        assertEquals(result.reason.reason, "vault_elsewhere");
      }
    }
    assertEquals(names.filter((name) => core.hasWindow(name)).length, 1);
    // One worker serves the vault, whichever window won.
    assertEquals(core.attachedVaults.filter((id) => id === beside.id).length, 1);
  });
});

Deno.test("windows: the seventeenth window is refused before anything starts", async () => {
  await withKit(async ({ core, beside }) => {
    // Sixteen windows is the first and fifteen more. Asked for at once, each claims its place before
    // anything waits, so the sixteenth to ask for a place past the limit is refused whatever else
    // is happening; none of these names a vault the core knows, so none gets one.
    const unknown = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
    const asks = Array.from(
      { length: MAX_SESSIONS + 4 },
      (_, at) => refusedWith(() => core.openWindow(`window-${at + 2}`, unknown, beside.path)),
    );
    const reasons = (await Promise.all(asks)).map((refusal) => refusal.reason);
    assertEquals(reasons.filter((reason) => reason === "too_many_windows").length, 5);
    assertEquals(reasons.filter((reason) => reason === "unknown_vault").length, MAX_SESSIONS - 1);
    // Nothing is left behind, and a real window still opens.
    await core.openWindow("window-2", beside.id, beside.path);
    assertEquals(core.hasWindow("window-2"), true);
  });
});

Deno.test("windows: names that are not window names are refused", async () => {
  await withKit(async ({ core, beside }) => {
    const hostile = [
      "__proto__",
      "toString",
      "valueOf",
      "hasOwnProperty",
      MAIN_WINDOW,
      "",
      "Window-2",
      "window 2",
      "window/2",
      "..",
      "a".repeat(41),
      "wíndow",
      "windоw-2",
      ...TEXT_EDGES,
    ];
    for (const name of hostile) {
      const refusal = await refusedWith(() => core.openWindow(name, beside.id, beside.path));
      assertEquals(refusal.reason, "bad_window", JSON.stringify(name));
    }
    // A name that is also a property of every object is a name like any other, and breaks nothing.
    await expectPrototypeUntouched(async () => {
      await core.openWindow("constructor", beside.id, beside.path);
    });
    assertEquals(core.windowVault("constructor"), beside.id);
    assertEquals(core.hasWindow("toString"), false);
    assertEquals(core.hasWindow("__proto__"), false);
  });
});

Deno.test("windows: a window that was never opened or has closed is refused by name", async () => {
  await withKit(async ({ core, main, beside }) => {
    const never = new PageBridge(core, { window: "window-9" });
    const reply = await never.receive({ type: "request", id: 7, method: "app.state", params: {} });
    assert(!reply.ok);
    assertEquals(reply.id, 7);
    assertEquals(reply.error.code, "closed");
    assertEquals(reply.error.message, WINDOW_GONE);
    assertEquals((await refusedWith(() => core.snapshot("window-9"))).message, WINDOW_GONE);
    assertEquals(core.hasWindow("window-9"), false);
    // A window that has closed is the same: its bridge, and the core's own calls for it.
    await core.openWindow("window-2", beside.id, beside.path);
    const two = new PageBridge(core, { window: "window-2" });
    assert((await send(two, { type: "app.state" })).ok);
    await core.closeWindow("window-2");
    const after = await two.receive({ type: "request", id: 8, method: "app.state", params: {} });
    assert(!after.ok);
    assertEquals(after.error.code, "closed");
    const subscribed = await two.receive({ type: "subscribe", id: 9, topic: "app", after: null });
    assertEquals(subscribed.ok, false);
    await refusedWith(() => core.runCommand("app.preference.set", {}, null, "window-2"));
    await refusedWith(() => core.setShownBoard(null, "window-2"));
    assertEquals(core.hasWindow("window-2"), false);
    // The first window cannot be closed this way, and still works.
    assertEquals((await refusedWith(() => core.closeWindow(MAIN_WINDOW))).reason, "bad_window");
    assertEquals(openVaultOf(await core.snapshot()).id, main.id);
    // A window that is closed twice, or never was, is left as it is.
    await core.closeWindow("window-2");
    await core.closeWindow("window-9");
  });
});

Deno.test("windows: closing a window saves its vault and ends only its own session", async () => {
  await withKit(async ({ core, root, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const one = new PageBridge(core);
    const two = new PageBridge(core, { window: "window-2" });
    try {
      await follow(one, `board/${main.board}`);
      await follow(two, `board/${beside.board}`);
      await ask(two, addNote(beside.board, "kept"));
      await core.closeWindow("window-2");
      two.close();
      // Its vault was let go, saved, and the first window's was not touched.
      assertEquals(core.attachedVaults, [main.id]);
      assertEquals(await savedBlocks(root, beside.path, beside.board), ["kept"]);
      await ask(one, addNote(main.board, "still-works"));
      assertEquals(openVaultOf(await core.snapshot()).id, main.id);
      assertEquals(await blocksWhen(core, main.board, 1), ["still-works"]);
      // The vault is free: another window may show it now.
      await core.openWindow("window-3", beside.id, beside.path);
      assertEquals(core.windowVault("window-3"), beside.id);
    } finally {
      one.close();
    }
  });
});

Deno.test("windows: a vault moved while a window shows it is not replaced under that window", async () => {
  await withKit(async ({ core, root, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const moved = join(root, "Research moved");
    await renameWithRetry(beside.path, moved);
    try {
      // Locate in the first window finds the vault at its new place, but another window shows it.
      await assertRejects(() => core.runCommand("app.vault.open", { path: moved }), Error);
      assertEquals(core.windowVault(MAIN_WINDOW), main.id);
      assertEquals(core.windowVault("window-2"), beside.id);
      assertEquals(core.attachedVaults.includes(beside.id), true);
      // A window cannot be opened on the old place either: the folder no longer holds the vault.
      await core.closeWindow("window-2").catch(() => {});
      const refusal = await refusedWith(() => core.openWindow("window-3", beside.id, beside.path));
      assertEquals(refusal.reason, "vault_moved");
      assertEquals(core.hasWindow("window-3"), false);
    } finally {
      await renameWithRetry(moved, beside.path).catch(() => {});
    }
  });
});

Deno.test("windows: an agent holding a lock keeps its vault open while the window closes", async () => {
  await withKit(async ({ core, root, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const two = new PageBridge(core, { window: "window-2" });
    await follow(two, `board/${beside.board}`);
    const agent = new CollaborationClient(await core.connectAgent(beside.board, beside.id));
    try {
      await agent.hello({ kind: "agent", name: "Research agent" });
      await agent.subscribe(beside.board);
      const added = await agent.run(beside.board, [{
        command: "board.block.add",
        input: { block: { id: "agent-note", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
      }]);
      assertEquals(added.type, "done");
      assertEquals((await agent.lock(beside.board, ["agent-note"])).type, "done");
      await core.closeWindow("window-2");
      two.close();
      // The window is gone, but an agent works in the vault: it stays attached and writable.
      assertEquals(core.hasWindow("window-2"), false);
      assertEquals(core.attachedVaults.includes(beside.id), true);
      const more = await agent.run(beside.board, [{
        command: "board.block.add",
        input: { block: { id: "agent-two", kind: "note", x: 400, y: 0, w: 320, h: 120 } },
      }]);
      assertEquals(more.type, "done");
    } finally {
      // The agent disconnects with its lock held: the vault is let go and saves what it wrote.
      agent.close();
    }
    await until(() => !core.attachedVaults.includes(beside.id));
    await core.vaultsLetGo();
    assertEquals(await savedBlocks(root, beside.path, beside.board), ["agent-note", "agent-two"]);
  });
});

Deno.test("windows: an agent disconnecting after its window closed leaves the other window working", async () => {
  await withKit(async ({ core, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const agent = new CollaborationClient(await core.connectAgent(main.board, main.id));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(main.board);
    await core.closeWindow("window-2");
    agent.close();
    const one = new PageBridge(core);
    try {
      assert((await send(one, addNote(main.board, "after"))).ok);
      assertEquals(openVaultOf(await core.snapshot()).id, main.id);
    } finally {
      one.close();
    }
  });
});

Deno.test("windows: replicas agree after two windows and an agent edit different vaults", async () => {
  await withKit(async ({ core, root, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    const one = new PageBridge(core);
    const two = new PageBridge(core, { window: "window-2" });
    try {
      await Promise.all([
        ...Array.from({ length: 5 }, (_, at) => ask(one, addNote(main.board, `one-${at}`))),
        ...Array.from({ length: 5 }, (_, at) => ask(two, addNote(beside.board, `two-${at}`))),
      ]);
      assertEquals(await blocksWhen(core, main.board, 5), [
        "one-0",
        "one-1",
        "one-2",
        "one-3",
        "one-4",
      ]);
      assertEquals(await blocksWhen(core, beside.board, 5), [
        "two-0",
        "two-1",
        "two-2",
        "two-3",
        "two-4",
      ]);
      await core.closeWindow("window-2");
      await core.runCommand("app.vault.open", { path: main.path });
      await core.vaultsLetGo();
      // What was saved is what the windows saw.
      assertEquals(
        await savedBlocks(root, beside.path, beside.board),
        ["two-0", "two-1", "two-2", "two-3", "two-4"],
      );
    } finally {
      one.close();
      two.close();
    }
  });
});

Deno.test("windows: a window beside the first cannot change its vault or make one", async () => {
  await withKit(async ({ core, main, beside }) => {
    await core.openWindow("window-2", beside.id, beside.path);
    // Opening a vault the list holds from window 2 asks for a window of its own (here, none can
    // open: the core has no host), and a folder the list does not hold is refused.
    await assertRejects(
      () => core.openVault(main.path, undefined, "window-2"),
      Error,
    );
    await assertRejects(
      () => core.openVault(join(main.path, ".."), undefined, "window-2"),
      Error,
    );
    await assertRejects(
      () => core.createVault("Nope", main.path, "window-2"),
      Error,
      "first window",
    );
    assertEquals(core.windowVault("window-2"), beside.id);
    assertEquals(core.windowVault(MAIN_WINDOW), main.id);
  });
});
