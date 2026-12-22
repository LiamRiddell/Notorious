/**
 * @module
 * A writer is told its edit is done only once the vault keeps the batch that holds it (#1237,
 * ADR-0317): the wrapper alone (held, in order, never lost to a writer that went away), and a
 * real server whose vault keeps batches when the test says so.
 */
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { ServerMessage } from "@notorious/protocol";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { keptReplies } from "../src/keptReplies.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const PEER = { kind: "agent", name: "Agent", session: "s1" } as const;

/**
 * A promise and the function that settles it.
 */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

const done = (id: number): ServerMessage => ({ type: "done", id, seq: id });
const changes = (seq: number): ServerMessage => ({
  type: "changes",
  board: BOARD,
  seq,
  update: new Uint8Array([seq]),
  commits: [],
});

Deno.test("kept replies: nothing waiting, every message goes out at once", () => {
  const sent: ServerMessage[] = [];
  const held = keptReplies({ peer: PEER, send: (message) => sent.push(message) }, () => null);
  held.send(done(1));
  held.send(changes(1));
  assertEquals(sent, [done(1), changes(1)]);
  assertEquals([held.peer, held.thread], [PEER, null]);
});

Deno.test("kept replies: a done waits for its batch, and what follows waits behind it, in order", async () => {
  const sent: ServerMessage[] = [];
  const batch = deferred();
  let unkept: Promise<void> | null = batch.promise;
  const held = keptReplies({ peer: PEER, send: (message) => sent.push(message) }, () => unkept);
  held.send(changes(1));
  held.send(done(2));
  held.send(changes(2));
  unkept = null;
  // Nothing waits now, but the writer's order holds: this goes after the held done.
  held.send(changes(3));
  await settle();
  assertEquals(sent, [changes(1)]);
  batch.resolve();
  await settle();
  assertEquals(sent, [changes(1), done(2), changes(2), changes(3)]);
  // Once the queue is empty, messages go straight out again.
  held.send(changes(4));
  assertEquals(sent.at(-1), changes(4));
});

Deno.test("kept replies: a batch never kept never answers, and later dones keep their order", async () => {
  const sent: ServerMessage[] = [];
  const first = deferred();
  const second = deferred();
  let unkept: Promise<void> = first.promise;
  const held = keptReplies({ peer: PEER, send: (message) => sent.push(message) }, () => unkept);
  held.send(done(1));
  unkept = second.promise;
  held.send(done(2));
  // The second batch is kept first; its done still waits for the one before it.
  second.resolve();
  await settle();
  assertEquals(sent, []);
  first.resolve();
  await settle();
  assertEquals(sent, [done(1), done(2)]);
});

Deno.test("kept replies: adversarial: a writer that went away while its answer waited breaks nothing", async () => {
  const batch = deferred();
  let calls = 0;
  const held = keptReplies({
    peer: PEER,
    thread: "thread",
    send: () => {
      calls++;
      throw new Error("the connection is closed");
    },
  }, () => batch.promise);
  held.send(done(1));
  held.send(changes(1));
  batch.resolve();
  await settle();
  assertEquals(calls, 2, "each message is tried, none throws out of the queue");
  assertEquals(held.thread, "thread");
});

/**
 * A server whose board's batches are kept only when the test says so, and a writer on it.
 */
async function writerOnKeptBoard() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const waiting: Array<() => void> = [];
  const board = Board.create();
  board.commit();
  server.openBoard(BOARD, board, () => {
    const batch = deferred();
    waiting.push(batch.resolve);
    return batch.promise;
  });
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const hello = client.hello({ kind: "agent", name: "Agent" });
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  // The server takes requests in a task of their own and sends batches on its clock: a step
  // lets both run.
  const step = async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settle();
    clock.advance(BATCH_MS);
    await settle();
  };
  return { client, waiting, step };
}

Deno.test("kept replies: a real server answers a write only once the vault keeps its batch", async () => {
  const { client, waiting, step } = await writerOnKeptBoard();
  let answer: string | null = null;
  const block = { id: "n1", kind: "note", x: 0, y: 0, w: 200, h: 100 };
  void client.run(BOARD, [{ command: "board.block.add", input: { block } }]).then((reply) => {
    answer = reply.type;
  });
  await step();
  assertEquals(waiting.length, 1, "the batch went to the vault");
  assertEquals(answer, null, "not done while the vault only has it in hand");
  for (const keep of waiting.splice(0)) keep();
  await step();
  assertEquals(answer, "done");
  client.close();
});

Deno.test("kept replies: a real server: a write the vault never keeps is never answered done", async () => {
  const { client, waiting, step } = await writerOnKeptBoard();
  const answers: string[] = [];
  for (const id of ["n1", "n2"]) {
    const block = { id, kind: "note", x: 0, y: 0, w: 200, h: 100 };
    void client.run(BOARD, [{ command: "board.block.add", input: { block } }]).then((reply) => {
      answers.push(reply.type);
    });
    await step();
  }
  assertEquals(waiting.length, 2);
  // Only the second batch is kept: the first write's answer, and so the second's, still wait.
  waiting[1]?.();
  await step();
  assertEquals(answers, []);
  waiting[0]?.();
  await step();
  assertEquals(answers, ["done", "done"]);
  client.close();
});

Deno.test("kept replies: the wrapper keeps whether the connection is a host's grouped one, and reads missing as no (ADR-0505)", () => {
  const send = () => {};
  assertEquals(keptReplies({ peer: PEER, send, grouped: true }, () => null).grouped, true);
  assertEquals(keptReplies({ peer: PEER, send, grouped: false }, () => null).grouped, false);
  assertEquals(keptReplies({ peer: PEER, send }, () => null).grouped, false);
});
