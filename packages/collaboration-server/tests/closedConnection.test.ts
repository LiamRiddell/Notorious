/**
 * @module
 * A connection that closes with messages still queued (#803): the server drops what it sent
 * before handling it, so a hello, a subscribe or a lock queued before the close never brings
 * the closed connection back onto the board. Before, `leave` ran at the close and the queued
 * subscribe added the session back: a ghost member, its name in presence, and a lock nobody
 * could release.
 */
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { Transport } from "../module.ts";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  portTransport,
  TICK_MS,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server scheduling its work on the next turn, as the app's does, with one person watching
 * a board that holds note n1, and a step that lets the queue and the clock run.
 */
async function watched() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const board = Board.create();
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  const actor = server.openBoard(BOARD, board);
  // The server's queue runs on the next turn, so a step lets turns pass, then the clock.
  const step = async () => {
    for (let round = 0; round < 3; round++) {
      await settle(50);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    clock.advance(BATCH_MS);
    await settle(50);
  };
  // The watcher says hello and subscribes, each answered before the next.
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const watcher = new CollaborationClient(clientEnd);
  const hello = watcher.hello({ kind: "person", name: "Watcher" });
  await step();
  await hello;
  const subscribed = watcher.subscribe(BOARD);
  await step();
  await subscribed;
  clock.advance(EDITING_IDLE_MS + 1);
  return { clock, server, actor, watcher, step };
}

/**
 * A second connection to `server`, in process or over a message port as the app's worker uses.
 */
function connection(server: CollaborationServer, kind: "in-process" | "port"): Transport {
  if (kind === "in-process") {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    return clientEnd;
  }
  const channel = new MessageChannel();
  server.connect(portTransport(channel.port1));
  return portTransport(channel.port2);
}

for (const kind of ["in-process", "port"] as const) {
  Deno.test(`closed connection (${kind}): what it queued before closing leaves nothing behind`, async () => {
    const { clock, server, actor, watcher, step } = await watched();
    const leaving = new CollaborationClient(connection(server, kind));
    // Hello, subscribe and a hold on n1, then the window closes before the server reads them.
    void leaving.hello({ kind: "person", name: "Leaver" }).catch(() => {});
    void leaving.subscribe(BOARD).catch(() => {});
    void leaving.lock(BOARD, ["n1"], "held").catch(() => {});
    leaving.close();
    for (let round = 0; round < 5; round++) await step();
    // An hour on, long past any lease.
    for (let time = 0; time < 3_600_000; time += 60 * TICK_MS) clock.advance(60 * TICK_MS);
    await step();
    assertEquals(server.sessions, 1);
    assertEquals(actor.size, 1, "only the watcher is a member");
    assertEquals(actor.locks(), []);
    assertEquals(watcher.presenceOf(BOARD).map((entry) => entry.name), ["Watcher"]);
    const move = watcher.command(BOARD, [{ action: "move", id: "n1", x: 9, y: 9 }]);
    await step();
    assertEquals((await move).type, "done");
    server.close();
    watcher.close();
    await step();
  });
}

Deno.test("closed connection: one that closes after the server read its messages lets go as before", async () => {
  const { server, actor, watcher, step } = await watched();
  const leaving = new CollaborationClient(connection(server, "in-process"));
  const hello = leaving.hello({ kind: "agent", name: "Agent 1" });
  await step();
  await hello;
  const subscribed = leaving.subscribe(BOARD);
  await step();
  await subscribed;
  const held = leaving.lock(BOARD, ["n1"], "held");
  await step();
  assertEquals((await held).type, "done");
  assertEquals(actor.locks().length, 1);
  leaving.close();
  await step();
  assertEquals([actor.size, actor.locks().length, server.sessions], [1, 0, 1]);
  server.close();
  watcher.close();
  await step();
});

Deno.test("closed connection: a flood queued before closing is dropped whole, and the server goes on", async () => {
  const { server, actor, watcher, step } = await watched();
  const leaving = new CollaborationClient(connection(server, "in-process"));
  void leaving.hello({ kind: "agent", name: "__proto__" }).catch(() => {});
  void leaving.subscribe(BOARD).catch(() => {});
  for (let index = 0; index < 500; index++) {
    void leaving.command(BOARD, [{ action: "move", id: "n1", x: index, y: index }]).catch(() => {});
  }
  leaving.close();
  for (let round = 0; round < 5; round++) await step();
  assertEquals(actor.board.block("n1")?.x, 0, "nothing the closed connection queued was applied");
  assertEquals(actor.size, 1);
  const move = watcher.command(BOARD, [{ action: "move", id: "n1", x: 1, y: 1 }]);
  await step();
  assertEquals((await move).type, "done");
  server.close();
  watcher.close();
  await step();
});
