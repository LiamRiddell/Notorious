/**
 * A change the server sends right behind the answer to a subscribe is never lost to the replica
 * (#4096). The server sends `subscribed` and, in the same turn, whatever it flushes to the new
 * member next; the core's link hands both over in one run, so the second reaches the client before
 * the code waiting on the first has built the replica. Before, that change was dropped, the replica
 * lacked it from then on, and the next changes laid on top of it never made it whole.
 */
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { type Transport, TransportLink, TransportLinkServer } from "@notorious/protocol";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

const NOTE = { kind: "note", x: 0, y: 0, w: 10, h: 10 } as const;

/**
 * Waits long enough for every message already sent to be delivered.
 */
const turns = () => new Promise((resolve) => setTimeout(resolve, 5));

/**
 * Records the id of each request that reaches the server's end of a connection, in order.
 */
function requestIds(serverEnd: Transport): unknown[] {
  const ids: unknown[] = [];
  serverEnd.onMessage((message) => ids.push(Reflect.get(Object(message), "id")));
  return ids;
}

/**
 * A client whose subscribe is waiting, the server's end of its connection, and a board the test
 * writes as the server would: it holds `n1`, and `change` makes the update that adds the next.
 */
async function subscribing() {
  const [serverEnd, clientEnd] = inProcessPair();
  const requests = requestIds(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const waiting = client.subscribe(BOARD);
  await turns();
  // The board the server holds, and the answer it gives to the subscribe that was just sent.
  const board = Board.create();
  board.addBlock({ id: "n1", ...NOTE });
  const subscribed = {
    type: "subscribed",
    id: requests[0],
    board: BOARD,
    seq: 1,
    state: board.document.exportSince(null),
    locks: [],
    presence: [],
  };
  // Each change adds one note and carries only what the board gained since the last one.
  let seq = 1;
  const change = (id: string) => {
    const before = board.document.version();
    board.addBlock({ id, ...NOTE });
    seq += 1;
    return {
      type: "changes",
      board: BOARD,
      seq,
      update: board.document.exportSince(before),
      commits: [],
    };
  };
  return { client, serverEnd, waiting, subscribed, change };
}

/**
 * The ids of the blocks a client's replica holds, in order.
 */
function held(client: CollaborationClient): string[] {
  return [...(client.replica(BOARD)?.blocks().keys() ?? [])].sort();
}

Deno.test("client subscribe race: a change sent right behind subscribed is in the replica", async () => {
  const { client, serverEnd, waiting, subscribed, change } = await subscribing();
  // Both in one turn, as the server and the link deliver them: the second reaches the client
  // before the code waiting on the first has run.
  serverEnd.send(subscribed);
  serverEnd.send(change("n2"));
  await waiting;
  await turns();
  assertEquals(held(client), ["n1", "n2"]);
  assertEquals(client.seq(BOARD), 2);
  client.close();
});

Deno.test("client subscribe race: every change behind subscribed is kept in order, and later ones go on from them", async () => {
  const { client, serverEnd, waiting, subscribed, change } = await subscribing();
  serverEnd.send(subscribed);
  serverEnd.send(change("n2"));
  serverEnd.send(change("n3"));
  await waiting;
  // A change after the replica is built goes on from the ones before it.
  serverEnd.send(change("n4"));
  await turns();
  assertEquals(held(client), ["n1", "n2", "n3", "n4"]);
  assertEquals(client.seq(BOARD), 4);
  client.close();
});

Deno.test("client subscribe race: hostile: a change for a board never subscribed, or after the client closed, builds nothing", async () => {
  const [serverEnd, clientEnd] = inProcessPair();
  const client = new CollaborationClient(clientEnd);
  const other = Board.create();
  other.addBlock({ id: "x", ...NOTE });
  // A change for a board the client never subscribed to has no replica to go into.
  serverEnd.send({
    type: "changes",
    board: BOARD,
    seq: 1,
    update: other.document.exportSince(null),
    commits: [],
  });
  await turns();
  assertEquals(client.replica(BOARD), undefined);
  assertEquals(client.seq(BOARD), -1);
  // And one that comes after the client closed has nothing to build either.
  client.close();
  serverEnd.send({
    type: "changes",
    board: BOARD,
    seq: 2,
    update: other.document.exportSince(null),
    commits: [],
  });
  await turns();
  assertEquals(client.replica(BOARD), undefined);
});

Deno.test("client subscribe race: a subscribed answer that comes after the deadline builds no replica", async () => {
  const [serverEnd, clientEnd] = inProcessPair();
  const requests = requestIds(serverEnd);
  const client = new CollaborationClient(clientEnd, 20);
  const refused = await client.subscribe(BOARD).then(() => "subscribed", () => "refused");
  assertEquals(refused, "refused");
  const board = Board.create();
  board.addBlock({ id: "n1", ...NOTE });
  serverEnd.send({
    type: "subscribed",
    id: requests[0],
    board: BOARD,
    seq: 1,
    state: board.document.exportSince(null),
    locks: [],
    presence: [],
  });
  await turns();
  assertEquals(client.replica(BOARD), undefined);
  client.close();
});

Deno.test("client subscribe race: hostile: a subscribed answer to a request that was no subscribe builds no replica", async () => {
  const [serverEnd, clientEnd] = inProcessPair();
  const requests = requestIds(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const renewing = client.renew();
  await turns();
  const board = Board.create();
  board.addBlock({ id: "n1", ...NOTE });
  serverEnd.send({
    type: "subscribed",
    id: requests[0],
    board: BOARD,
    seq: 1,
    state: board.document.exportSince(null),
    locks: [],
    presence: [],
  });
  const reply = await renewing;
  assertEquals(reply.type, "refused");
  assertEquals(client.replica(BOARD), undefined);
  client.close();
});

Deno.test("client subscribe race: a state this end cannot read refuses the subscribe, and the next one works", async () => {
  const [serverEnd, clientEnd] = inProcessPair();
  const requests = requestIds(serverEnd);
  const client = new CollaborationClient(clientEnd);
  // The first answer carries bytes that are no board's state: the subscribe is refused.
  const first = client.subscribe(BOARD).then(() => "subscribed", () => "refused");
  await turns();
  serverEnd.send({
    type: "subscribed",
    id: requests[0],
    board: BOARD,
    seq: 1,
    state: new Uint8Array([1, 2, 3, 4]),
    locks: [],
    presence: [],
  });
  assertEquals(await first, "refused");
  assertEquals(client.replica(BOARD), undefined);
  // The next subscribe, answered with a state that reads, is not held back by the one before.
  const board = Board.create();
  board.addBlock({ id: "n1", ...NOTE });
  const second = client.subscribe(BOARD);
  await turns();
  serverEnd.send({
    type: "subscribed",
    id: requests[1],
    board: BOARD,
    seq: 1,
    state: board.document.exportSince(null),
    locks: [],
    presence: [],
  });
  await second;
  assertEquals(held(client), ["n1"]);
  client.close();
});

/**
 * Waits for what the server and the link have sent to arrive: messages cross a real port.
 */
async function arrive(clock: SimulatedClock): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await settle(50);
    await new Promise((resolve) => setTimeout(resolve, 10));
    clock.advance(BATCH_MS);
  }
}

Deno.test("client subscribe race: through the link, a writer subscribing as another writes keeps that change", async () => {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const channel = new MessageChannel();
  const linkServer = new TransportLinkServer(channel.port2, (end) => server.connect(end));
  const link = new TransportLink(channel.port1);
  try {
    const connect = async (name: string, kind: "person" | "agent") => {
      const client = new CollaborationClient(link.connect());
      const hello = client.hello({ kind, name });
      await arrive(clock);
      await hello;
      return client;
    };
    const writer = await connect("Writer", "agent");
    const subscribed = writer.subscribe(BOARD);
    await arrive(clock);
    await subscribed;
    const [joining, other] = [await connect("Joining", "agent"), await connect("Other", "agent")];
    // One turn on the core's side, so one batch to the board's: the first subscribes, the writer
    // adds a note, the second subscribes. The server flushes the note to the first as it takes the
    // second in, so the first's answer and that change leave together and arrive in one run.
    const first = joining.subscribe(BOARD);
    const added = writer.command(BOARD, [{ action: "add", block: { id: "fresh", ...NOTE } }]);
    const second = other.subscribe(BOARD);
    await arrive(clock);
    await Promise.all([first, added, second]);
    await arrive(clock);
    const served = [...actor.board.blocks().keys()].sort();
    assert(served.includes("fresh"), "the server holds the note");
    for (const client of [writer, joining, other]) assertEquals(held(client), served);
    for (const client of [writer, joining, other]) client.close();
  } finally {
    link.close();
    linkServer.close();
  }
});
