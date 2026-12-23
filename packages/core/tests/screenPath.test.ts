/**
 * @module
 * The core's screen path (ADR-0032, #1444), with real board workers: fifty agents and the
 * person's view on one board cost one copy and one read of each batch; a block moved a hundred
 * times while the page is busy reaches it once, at its last place; a window not on screen is sent
 * only who is here, then one snapshot when it returns; a page that falls behind still follows a
 * topic again from the last event it saw (#269); and hostile words about the window change
 * nothing.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { join } from "@std/path";
import {
  eventually,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
  VALUE_EDGES,
} from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { BOARD_SNAPSHOT, type CoreEvent, type ServerMessage } from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { BoardPool, startBoardWorker } from "../src/boardPool.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { cursorNow, follow, nextEvent, patchOf, refusalOf } from "../testing.ts";

/**
 * A new board's state, as the vault worker hands it over.
 */
const EMPTY_BOARD = Board.create().document.exportSince(null);

/**
 * The vault worker's end of a board's port: each batch that arrives is told kept (ADR-0317).
 */
function keepingPort(): MessagePort {
  const channel = new MessageChannel();
  let kept = 0;
  channel.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) channel.port1.postMessage({ kept: kept += 1 });
  };
  return channel.port2;
}

/**
 * A note added at `x`.
 */
function addNote(id: string, x = 0) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120, text: "" } },
  };
}

/**
 * Moves note `id` to `x`.
 */
function moveNote(id: string, x: number) {
  return { command: "board.block.move", input: { id, x, y: 0 } };
}

Deno.test("screen path: fifty agents and the person's view on one board cost one copy of each batch", async () => {
  const pool = await BoardPool.start(1, startBoardWorker);
  const board = newId();
  const clients: CollaborationClient[] = [];
  try {
    await pool.open(board, EMPTY_BOARD, keepingPort());
    // The person's view and fifty agents watch; one more agent writes.
    for (let index = 0; index < 52; index++) {
      clients.push(new CollaborationClient(pool.connect(board)));
    }
    await Promise.all(
      clients.map((client, index) =>
        client.hello({ kind: index === 0 ? "person" : "agent", name: `Writer ${index}` })
      ),
    );
    await Promise.all(clients.map((client) => client.subscribe(board)));
    const writer = present(clients.at(-1));
    const watchers = clients.slice(0, -1);
    const heard: ServerMessage[] = [];
    for (const client of watchers) {
      client.listen((message) => {
        if (message.type === "changes") heard.push(message);
      });
    }
    let written: ServerMessage | null = null;
    writer.listen((message) => {
      if (message.type === "changes") written = message;
    });
    const before = present(pool.linkCounts(board));
    assertEquals((await writer.run(board, [addNote("n1")])).type, "done");
    await eventually(
      () => heard.length >= 51 && written !== null,
      "the change at every connection",
    );
    const after = present(pool.linkCounts(board));
    // One changes message crossed for all 51 watchers, and the core read it once: every one
    // holds the very same value.
    assertEquals(heard.length, 51);
    for (const message of heard) assertStrictEquals(message, heard[0]);
    // ADR-0317 promises the writer's order, not a separate message: its `done` waits for the vault
    // to keep the edit and every later message to it waits behind that, so it hears everything in
    // order. Whether its copy of the change crosses on its own then depends on whether the vault's
    // confirmation comes before the batch goes out: if it does, nothing is held and the writer's
    // copy is the very message the watchers heard; if it comes after, the copy crosses later on
    // its own. A loaded machine flips which (#2989). Either is right, and it is the same change
    // either way; the next test holds the confirmation to pin the held order.
    const own: ServerMessage | null = written;
    assert(own !== null, "the writer heard the change");
    assertEquals(ownField(own, "seq"), ownField(heard[0], "seq"));
    const frames = after.received - before.received;
    assert(frames <= 8, `${frames} frames for one write to 52 connections`);
    assert(after.delivered - before.delivered >= 52);
    assert(after.posted - before.posted <= 6, "one batch a task");
  } finally {
    clients.forEach((client) => client.close());
    // The pool's spare worker may still be starting (#1445); closing waits for it to end.
    await pool.close();
  }
});

/**
 * The vault worker's end of a board's port that says nothing is kept until `release` is called,
 * then says every batch it was handed is: a confirmation held at a chosen point (ADR-0317).
 */
function gatedPort(): { readonly port: MessagePort; release(): void } {
  const channel = new MessageChannel();
  let received = 0;
  let open = false;
  channel.port1.onmessage = (event) => {
    if (!(event.data instanceof Uint8Array)) return;
    received += 1;
    if (open) channel.port1.postMessage({ kept: received });
  };
  return {
    port: channel.port2,
    release: () => {
      open = true;
      channel.port1.postMessage({ kept: received });
    },
  };
}

Deno.test("screen path: while the vault has not kept the edit the writer hears neither its answer nor its copy, and its copy then crosses on its own (ADR-0317)", async () => {
  const pool = await BoardPool.start(1, startBoardWorker);
  const board = newId();
  const vault = gatedPort();
  const clients: CollaborationClient[] = [];
  try {
    await pool.open(board, EMPTY_BOARD, vault.port);
    for (let index = 0; index < 3; index++) {
      clients.push(new CollaborationClient(pool.connect(board)));
    }
    await Promise.all(
      clients.map((client, index) => client.hello({ kind: "agent", name: `Writer ${index}` })),
    );
    await Promise.all(clients.map((client) => client.subscribe(board)));
    const writer = present(clients.at(-1));
    const heard: ServerMessage[] = [];
    for (const client of clients.slice(0, -1)) {
      client.listen((message) => {
        if (message.type === "changes") heard.push(message);
      });
    }
    let written: ServerMessage | null = null;
    writer.listen((message) => {
      if (message.type === "changes") written = message;
    });
    let answered = false;
    const running = writer.run(board, [addNote("n1")]).then((reply) => {
      answered = true;
      return reply;
    });
    // The batch goes out to the watchers while the vault has not said kept: that is the moment the
    // writer's copy would cross with it if nothing held it back.
    await eventually(() => heard.length >= 2, "the watchers hear the change");
    assertEquals(answered, false, "the writer is not told done before the vault keeps it");
    assertEquals(written, null, "nor sent its copy, which waits behind the answer");
    // The vault keeps it: the answer comes, then the copy, as a message of its own.
    vault.release();
    assertEquals((await running).type, "done");
    await eventually(() => written !== null, "the writer's copy");
    assert(written !== heard[0], "the copy that waited crosses on its own");
    assertEquals(ownField(written, "seq"), ownField(heard[0], "seq"));
  } finally {
    clients.forEach((client) => client.close());
    await pool.close();
  }
});

/**
 * A core with a vault open and one board in it, a bridge following that board, and an agent's
 * connection to it.
 */
async function withBoard(
  run: (
    core: AppCore,
    bridge: PageBridge,
    board: string,
    agent: CollaborationClient,
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-screen-path-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  let agent: CollaborationClient | null = null;
  try {
    await core.createVault("Screen path", join(root, "Documents"));
    const created = await boardInProject(core, "Board");
    assert(created.board !== null);
    await follow(bridge, `board/${created.board}`);
    agent = new CollaborationClient(await core.connectAgent(created.board));
    await agent.hello({ kind: "agent", name: "Probe" });
    await agent.subscribe(created.board);
    await run(core, bridge, created.board, agent);
  } finally {
    agent?.close();
    bridge.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * Waits until the person's view of `board` has note `id` at `x`: a write is answered once the
 * vault keeps it, which can be before its change reaches the view (ADR-0317), so a test that
 * reads the page's events waits for the view first.
 */
async function viewHas(core: AppCore, board: string, id: string, x: number): Promise<void> {
  await eventually(async () => {
    const read = await core.openBoard(board);
    return read.blocks.find((block) => block.id === id)?.x === x;
  }, `${id} at ${x} in the person's view`);
}

/**
 * Tells the bridge whether its window is on screen, failing when it refuses.
 */
async function shown(bridge: PageBridge, value: boolean): Promise<void> {
  const reply = await bridge.call("app.window.shown", { shown: value });
  assert(reply.ok, refusalOf(reply));
}

/**
 * Every event the bridge holds after `cursor`, without waiting.
 */
async function eventsAfter(bridge: PageBridge, cursor: number): Promise<CoreEvent[]> {
  const now = await cursorNow(bridge);
  return now === cursor ? [] : (await bridge.next(cursor)).events;
}

Deno.test("screen path: a block moved a hundred times while the page is busy reaches it once, at its last place", async () => {
  await withBoard(async (core, bridge, board) => {
    await core.run(board, [addNote("n1")], null);
    const cursor = await cursorNow(bridge);
    // The page asks nothing while a hundred changes go in, each its own batch.
    for (let x = 1; x <= 100; x++) await core.run(board, [moveNote("n1", x)], null);
    await viewHas(core, board, "n1", 100);
    const patches = (await eventsAfter(bridge, cursor)).filter((one) => one.name === "board.patch");
    assertEquals(patches.length, 1);
    const [only] = patches;
    assert(only !== undefined);
    assertEquals(patchOf(only).blocks.map((block) => [block.id, block.x]), [["n1", 100]]);
  });
});

Deno.test("screen path: a hidden window hears only who is here, then one snapshot when it returns", async () => {
  await withBoard(async (core, bridge, board, agent) => {
    await shown(bridge, false);
    assertEquals(bridge.shown, false);
    const cursor = await cursorNow(bridge);
    for (let index = 0; index < 20; index++) {
      const reply = await agent.run(board, [addNote(`a${index}`, index * 400)]);
      assertEquals(reply.type, "done", JSON.stringify(reply));
    }
    // An answer can reach the agent before its change reaches the person's view; the view
    // holding all twenty means every patch was left unsent.
    await eventually(
      async () => (await core.openBoard(board)).blocks.length === 20,
      "the twenty notes in the person's view",
    );
    agent.presence(board, { x: 5, y: 5 }, []);
    await nextEvent(bridge, cursor, "board.presence");
    const hidden = await eventsAfter(bridge, cursor);
    assertEquals(
      hidden.filter((one) => one.topic === `board/${board}`).map((one) => one.name)
        .filter((name) => name !== "board.presence"),
      [],
      `nothing but presence while hidden: ${hidden.map((one) => one.name).join(", ")}`,
    );
    const back = await cursorNow(bridge);
    await shown(bridge, true);
    const snapshot = await nextEvent(bridge, back, "board.snapshot");
    const read = BOARD_SNAPSHOT.read(snapshot.data, "data");
    assertEquals(read.blocks.length, 20);
    // Shown again, the board's changes flow as before, and saying shown twice sends no snapshot.
    await shown(bridge, true);
    const live = await cursorNow(bridge);
    await agent.run(board, [addNote("live")]);
    const patch = await nextEvent(bridge, live, "board.patch");
    assertEquals(patchOf(patch).blocks.map((block) => block.id), ["live"]);
    const after = await eventsAfter(bridge, live);
    assertEquals(after.filter((one) => one.name === "board.snapshot"), []);
  });
});

Deno.test("screen path: hidden and shown again with nothing missed, no snapshot is sent", async () => {
  await withBoard(async (_core, bridge) => {
    const cursor = await cursorNow(bridge);
    await shown(bridge, false);
    await shown(bridge, true);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assertEquals(
      (await eventsAfter(bridge, cursor)).filter((one) => one.name === "board.snapshot"),
      [],
    );
  });
});

Deno.test("screen path: a page behind still follows again from its last event, and a hidden one gets a snapshot", async () => {
  await withBoard(async (core, bridge, board) => {
    const cursor = await cursorNow(bridge);
    await core.run(board, [addNote("n1")], null);
    const first = await nextEvent(bridge, cursor, "board.patch");
    const seen = first.seq;
    for (let x = 1; x <= 5; x++) await core.run(board, [moveNote("n1", x)], null);
    await viewHas(core, board, "n1", 5);
    // Followed again from the last event it saw: only what it missed, numbered as before (#269).
    const resumeAt = await cursorNow(bridge);
    const resumed = await bridge.receive({
      type: "subscribe",
      id: 1,
      topic: `board/${board}`,
      after: seen,
    });
    assert(resumed.ok, refusalOf(resumed));
    const missed = await eventsAfter(bridge, resumeAt);
    assert(missed.every((one) => one.seq > seen), "only what it missed");
    assertEquals(missed.filter((one) => one.name === "board.snapshot"), []);
    const last = missed.filter((one) => one.name === "board.patch").at(-1);
    assert(last !== undefined);
    assertEquals(patchOf(last).blocks.find((block) => block.id === "n1")?.x, 5);
    // A topic that missed events while hidden has no full record to resume from: a snapshot.
    await shown(bridge, false);
    await core.run(board, [moveNote("n1", 9)], null);
    await viewHas(core, board, "n1", 9);
    const hiddenAt = await cursorNow(bridge);
    const again = await bridge.receive({
      type: "subscribe",
      id: 2,
      topic: `board/${board}`,
      after: last.seq,
    });
    assert(again.ok, refusalOf(again));
    const snapshot = await nextEvent(bridge, hiddenAt, "board.snapshot");
    const read = BOARD_SNAPSHOT.read(snapshot.data, "data");
    assertEquals(read.blocks.find((block) => block.id === "n1")?.x, 9);
  });
});

Deno.test("screen path: a board worker that restarts while the window is hidden is still told", async () => {
  await withBoard(async (core, bridge, board) => {
    await shown(bridge, false);
    const cursor = await cursorNow(bridge);
    await core.restartBoardWorkerOf(board);
    await nextEvent(bridge, cursor, "board.reloaded");
  });
});

Deno.test("screen path: hostile: words about the window that do not read are refused and change nothing", async () => {
  await withBoard(async (_core, bridge) => {
    await expectPrototypeUntouched(async () => {
      const values = [
        ...VALUE_EDGES.filter((value) => typeof value !== "boolean"),
        ...PROTOTYPE_WORDS,
        "false",
        "true",
        0,
        1,
      ];
      for (const value of values) {
        const reply = await bridge.call("app.window.shown", { shown: value });
        assert(!reply.ok, `shown: a ${typeof value}`);
        assertEquals(reply.error.code, "invalid_message");
      }
      for (const params of [{}, null, [], { visible: false }]) {
        const reply = await bridge.call("app.window.shown", params);
        if (reply.ok) continue;
        assertEquals(reply.error.code, "invalid_message");
      }
    });
    assertEquals(bridge.shown, true, "no refused word hid the window");
  });
});
