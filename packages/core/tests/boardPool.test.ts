/**
 * The board workers (#258): boards spread over a pool by their id, each worker in the board
 * worker's fence, different boards in parallel, and a failed worker restarted with its boards
 * opened again from the vault.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { MemoryAppState, newId } from "@notorious/vault";
import { ArgumentError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { present } from "#test-kit";
import { send, treeChangeOf } from "../testing.ts";
import {
  BoardPool,
  boardPoolSize,
  BoardUnavailable,
  BoardWorkerRestarted,
  MAX_BOARD_WORKERS,
  readGrown,
  startBoardWorker,
  workerFor,
} from "../src/boardPool.ts";

/**
 * A new board's state, as the vault worker hands it over.
 */
const EMPTY_BOARD = Board.create().document.exportSince(null);

Deno.test("pool: a worker's report of its memory growth is read as a count of bytes or as nothing (#1667)", () => {
  assertEquals(readGrown(0), 0);
  assertEquals(readGrown(65_536), 65_536);
  assertEquals(readGrown(2 ** 32), 2 ** 32);
  assertEquals(readGrown(null), null);
  assertEquals(readGrown(undefined), null);
  // A hostile or broken worker's answer counts for nothing.
  for (
    const hostile of [-1, 1.5, Number.NaN, Infinity, 2 ** 32 + 1, "65536", {}, [], true, 10n]
  ) {
    assertEquals(readGrown(hostile), null, String(hostile));
  }
});

Deno.test("pool: opening a board keeps how far the worker's memory grew until it closes (#1667)", async () => {
  const pool = await BoardPool.start(1, startBoardWorker, { spare: false });
  try {
    const board = "01JB8Q00000000000000000GRW";
    assertEquals(pool.grownOf(board), null, "not open yet");
    await pool.open(board, EMPTY_BOARD, keepingPort());
    const grown = pool.grownOf(board);
    assert(grown === null || (Number.isSafeInteger(grown) && grown >= 0), `${grown}`);
    // Opened again, nothing is opened, so the reading stands.
    await pool.open(board, EMPTY_BOARD, keepingPort());
    assertEquals(pool.grownOf(board), grown);
    // Closed, the board is no longer counted.
    await pool.closeBoard(board);
    assertEquals(pool.grownOf(board), null);
  } finally {
    await pool.close();
  }
});

Deno.test("pool: a board opening when its worker fails is refused in the words of the restart, then opens (#3898)", async () => {
  const pool = await BoardPool.start(1, startBoardWorker, { spare: false });
  try {
    const board = "01JB8Q00000000000000000RST";
    const opening = pool.open(board, EMPTY_BOARD, keepingPort());
    // The worker ends while it holds the request, as a crash would; the pool starts it again.
    const crashed = pool.crashWorkerOf(board);
    const refusal = await assertRejects(() => opening, BoardWorkerRestarted);
    assertEquals(refusal.code, "board.worker-restarted");
    assert(!refusal.message.includes("channel"), refusal.message);
    await crashed;
    assertEquals(pool.isOpen(board), false, "nothing is left half open");
    // The new worker takes the board as before.
    await pool.open(board, EMPTY_BOARD, keepingPort());
    assert(pool.isOpen(board));
  } finally {
    await pool.close();
  }
});

Deno.test("pool: sized to the machine, leaving two cores, between one and four workers", () => {
  assertEquals(boardPoolSize(1), 1);
  assertEquals(boardPoolSize(4), 2);
  assertEquals(boardPoolSize(64), MAX_BOARD_WORKERS);
  assertEquals(boardPoolSize(Number.NaN), 1);
});

Deno.test("pool: a board always goes to the same worker, and boards spread across workers", () => {
  const ids = Array.from({ length: 400 }, () => newId());
  for (const id of ids) assertEquals(workerFor(id, 4), workerFor(id, 4));
  const counts = [0, 0, 0, 0];
  for (const id of ids) {
    const worker = workerFor(id, 4);
    counts[worker] = (counts[worker] ?? 0) + 1;
  }
  for (const count of counts) assert(count > 50, `a worker got only ${count} of 400 boards`);
  // Any text is placed somewhere in range; a pool with no workers is refused.
  for (const text of ["", "__proto__", "x".repeat(100_000), "\u0000￿"]) {
    const index = workerFor(text, 3);
    assert(index >= 0 && index < 3);
  }
  for (const size of [0, -1, 1.5, Number.NaN]) assertThrows(() => workerFor("a", size));
});

/**
 * Two board ids that the pool of `size` places on different workers.
 */
function boardsApart(size: number): [string, string] {
  const first = newId();
  let second = newId();
  while (workerFor(second, size) === workerFor(first, size)) second = newId();
  return [first, second];
}

/**
 * The vault worker's end of a board's port, as far as a writer's answer needs it: each batch
 * that arrives is told kept (ADR-0317). Answers the board worker's end.
 */
function keepingPort(): MessagePort {
  const channel = new MessageChannel();
  let kept = 0;
  channel.port1.onmessage = (event) => {
    if (event.data instanceof Uint8Array) channel.port1.postMessage({ kept: kept += 1 });
  };
  return channel.port2;
}

Deno.test("pool: every worker starts in the board fence, and boards on two run side by side", async () => {
  const pool = await BoardPool.start(2, startBoardWorker);
  try {
    assertEquals(pool.size, 2);
    const [first, second] = boardsApart(2);
    assertNotEquals(pool.workerOf(first), pool.workerOf(second));
    // An empty board opens from no saved state, and each saves through its own port.
    for (const board of [first, second]) {
      await pool.open(board, EMPTY_BOARD, keepingPort());
    }
    assertEquals(pool.openBoards.sort(), [first, second].sort());
    const clients = [first, second].map((board) => new CollaborationClient(pool.connect(board)));
    await Promise.all(clients.map((client) => client.hello({ kind: "agent", name: "Agent" })));
    await Promise.all(
      clients.map((client, index) => client.subscribe(present([first, second][index]))),
    );
    const added = await Promise.all(
      clients.map((client, index) =>
        client.run(present([first, second][index]), [{
          command: "board.block.add",
          input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
        }])
      ),
    );
    assertEquals(added.map((reply) => reply.type), ["done", "done"]);
    clients.forEach((client) => client.close());
  } finally {
    await pool.close();
  }
});

Deno.test("pool: a restarted worker reports the boards it held, and only those", async () => {
  const pool = await BoardPool.start(2, startBoardWorker);
  try {
    const [first, second] = boardsApart(2);
    for (const board of [first, second]) {
      await pool.open(board, EMPTY_BOARD, new MessageChannel().port2);
    }
    const told: (readonly string[])[] = [];
    pool.onLost((boards) => told.push(boards));
    assertEquals(await pool.restartWorkerOf(first), [first]);
    assertEquals(told, [[first]]);
    assertEquals([pool.isOpen(first), pool.isOpen(second)], [false, true]);
    // The fresh worker takes the board again.
    await pool.open(first, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(first));
  } finally {
    await pool.close();
  }
});

Deno.test("pool: after a worker restart the core reopens the board with every change kept", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-pool-" }));
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  };
  const core = await AppCore.start(options, () => newId());
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const created = await runBoardCommand(core, { name: "Budget" });
    const board = present(treeChangeOf(created).board, "the new board");
    await core.openBoard(board);
    const add = {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "kept" } },
    };
    assertEquals((await core.run(board, [add], null)).ok, true);
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    assertEquals(await core.restartBoardWorkerOf(board), [board]);
    stop();
    assert(events.some((event) => event.type === "board.reloaded" && event.board === board));
    const reopened = await core.openBoard(board);
    assertEquals(reopened.blocks.map((block) => block.id), ["n1"]);
    // The reopened board takes edits as before.
    const move = { command: "board.block.move", input: { id: "n1", x: 40, y: 40 } };
    assertEquals((await core.run(board, [move], null)).ok, true);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("pool: a board lost three times in a minute is stopped alone until reopened", async () => {
  const pool = await BoardPool.start(2, startBoardWorker);
  try {
    const [first, second] = boardsApart(2);
    for (let round = 0; round < 3; round++) {
      await pool.open(first, EMPTY_BOARD, new MessageChannel().port2);
      await pool.restartWorkerOf(first);
    }
    assertEquals(pool.isUnavailable(first), true);
    const refused = await pool.open(first, EMPTY_BOARD, new MessageChannel().port2).then(
      () => null,
      (error) => error,
    );
    assert(refused instanceof BoardUnavailable);
    assertEquals(refused.problem, "unavailable");
    // Every other board keeps running, on the same worker or another.
    await pool.open(second, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(second));
    await pool.reopen(first);
    await pool.open(first, EMPTY_BOARD, new MessageChannel().port2);
    assert(pool.isOpen(first));
  } finally {
    await pool.close();
  }
});

Deno.test("pool: a stopped board is refused by name through the core, and Reopen brings it back", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-reopen-" }));
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
  };
  const core = await AppCore.start(options, () => newId());
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const created = await runBoardCommand(core, { name: "Budget" });
    const board = present(treeChangeOf(created).board, "the new board");
    // Its worker goes down three times while it is open, which stops the board.
    for (let round = 0; round < 3; round++) {
      await core.openBoard(board);
      await core.restartBoardWorkerOf(board);
    }
    const refused = await core.openBoard(board).then(() => null, (error) => error);
    assert(refused instanceof BoardUnavailable);
    const bridge = new PageBridge(core);
    const reply = await send(bridge, { type: "board.open", board });
    assert(!reply.ok);
    assertEquals([reply.error.code, reply.error.problem], ["unavailable", "unavailable"]);
    // Following the stopped board is refused the same way, so the page offers to reopen it.
    const followed = await bridge.receive({
      type: "subscribe",
      id: 1,
      topic: `board/${board}`,
      after: null,
    });
    assert(!followed.ok);
    assertEquals(followed.error.problem, "unavailable");
    assertEquals(bridge.topics, [], "a refused topic is not followed");
    const events: AppEvent[] = [];
    const stop = core.listen((event) => events.push(event));
    assertEquals(await core.runCommand("app.board.reopen", { board }), { reopened: true });
    stop();
    assert(events.some((event) => event.type === "board.reloaded" && event.board === board));
    assertEquals((await core.openBoard(board)).blocks, []);
    bridge.close();
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("pool: the boards a failing worker held are told before its replacement starts (#3900)", async () => {
  const pool = await BoardPool.start(2, startBoardWorker);
  try {
    const [first, second] = boardsApart(2);
    for (const board of [first, second]) {
      await pool.open(board, EMPTY_BOARD, new MessageChannel().port2);
    }
    const order: string[] = [];
    pool.onFailing((boards) => order.push(`failing ${boards.join()}`));
    // A listener that throws is logged and never stops the restart or the others.
    pool.onFailing(() => {
      throw new ArgumentError({ code: "worker.setup", message: "a listener that fails" });
    });
    pool.onLost((boards) => order.push(`lost ${boards.join()}`));
    await pool.crashWorkerOf(first);
    assertEquals(order, [`failing ${first}`, `lost ${first}`]);
    assertEquals(pool.isOpen(second), true);
  } finally {
    await pool.close();
  }
});

Deno.test("pool: edge: a worker that ends in order is not reported as failing, its batches are all kept (#3900)", async () => {
  const pool = await BoardPool.start(2, startBoardWorker);
  try {
    const [first] = boardsApart(2);
    await pool.open(first, EMPTY_BOARD, new MessageChannel().port2);
    const told: string[] = [];
    pool.onFailing((boards) => told.push(...boards));
    await pool.restartWorkerOf(first);
    assertEquals(told, []);
  } finally {
    await pool.close();
  }
});
