/**
 * The system clock is changed while a board is open (#3934): a person sets it back an hour or
 * forward a year, a virtual machine wakes up with a stale one, time sync steps it. Every change
 * still reaches the vault at once and every client within a frame, and no lock outlives its lease
 * by the length of the step.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { Peer, ServerMessage } from "@notorious/protocol";
import {
  AGENT_IDLE_MS,
  AGENT_LEASE_MS,
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
  TICK_MS,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRK";
const HOUR = 3_600_000;
const YEAR = 365 * 24 * HOUR;
const writer: Peer = { kind: "person", name: "Sam", session: "s1" };

/**
 * A server on a board of three notes, a writer and a watcher, and what each was sent: the `changes`
 * messages the watcher received, and the batches handed to the vault.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  for (const id of ["n1", "n2", "n3"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 1, h: 1 });
  }
  // Step 1: the board, with its vault side kept as a list of the batches handed to it.
  const persisted: Uint8Array[] = [];
  const actor = server.openBoard(BOARD, board, (update) => {
    persisted.push(update);
  });
  // Step 2: three connected writers; only the watcher's `changes` messages are kept.
  const seen: ServerMessage[] = [];
  const join = async (peer: Peer, listen: boolean) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    if (listen) client.listen((message) => message.type === "changes" && seen.push(message));
    const hello = client.hello({ kind: peer.kind, name: peer.name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    return client;
  };
  const person = await join(writer, false);
  const watcher = await join({ kind: "person", name: "Ada", session: "s2" }, true);
  const agent = await join({ kind: "agent", name: "Agent 1", session: "s3" }, false);
  // Step 3: a frame of simulated time, and a move by the person that waits for its answer.
  const step = async (ms = BATCH_MS) => {
    await settle();
    clock.advance(ms);
    await settle();
  };
  const move = async (x: number) => {
    const reply = person.command(BOARD, [{ action: "move", id: "n1", x, y: 0 }]);
    await step();
    assertEquals((await reply).type, "done");
  };
  return { clock, server, actor, person, watcher, agent, seen, persisted, step, move };
}

for (
  const [name, jump] of [
    ["an hour back", -HOUR],
    ["a year back", -YEAR],
    ["a year forward", YEAR],
    ["a day back, as a daylight saving change and a wrong zone can leave it", -24 * HOUR],
  ] as const
) {
  Deno.test(`clock step: ${name}, the next change reaches the vault at once and a client within a frame`, async () => {
    const { clock, server, watcher, seen, persisted, step, move } = await setup();
    await move(1);
    assertEquals([seen.length, persisted.length], [1, 1]);
    clock.jump(jump);
    await move(2);
    assertEquals(persisted.length, 2, "the vault has the change the moment it is made");
    // Only a few frames pass, never the length of the step.
    for (let frame = 0; frame < 5 && seen.length < 2; frame++) await step();
    assertEquals(seen.length, 2, "the watcher is sent the change within a few frames");
    assertEquals(present(watcher.replica(BOARD)).block("n1")?.x, 2);
    server.close();
  });
}

Deno.test("clock step: forward and then back again, every change is still sent within a frame", async () => {
  const { clock, server, seen, persisted, step, move } = await setup();
  await move(1);
  clock.jump(YEAR);
  await move(2);
  clock.jump(-YEAR - HOUR);
  await move(3);
  clock.jump(HOUR);
  await move(4);
  for (let frame = 0; frame < 5 && seen.length < 4; frame++) await step();
  assertEquals([persisted.length, seen.length], [4, 4]);
  server.close();
});

Deno.test("clock step: two changes in the same millisecond are both kept, in order", async () => {
  const { server, person, watcher, persisted, step } = await setup();
  const first = person.command(BOARD, [{ action: "move", id: "n1", x: 5, y: 0 }]);
  const second = person.command(BOARD, [{ action: "move", id: "n2", x: 6, y: 0 }]);
  await step();
  assertEquals([(await first).type, (await second).type], ["done", "done"]);
  assertEquals(persisted.length, 2);
  const replica = present(watcher.replica(BOARD));
  assertEquals([replica.block("n1")?.x, replica.block("n2")?.x], [5, 6]);
  server.close();
});

Deno.test("clock step: a lock does not outlive its lease by the length of a step back", async () => {
  const { clock, server, actor, agent, step } = await setup();
  const held = agent.lock(BOARD, ["n3"], "held");
  await step();
  assertEquals((await held).type, "done");
  assertEquals(actor.locks().length, 1);
  // The time is set back an hour and the agent says nothing more: it is renewed while it was
  // lately active, and then it lapses, as it would have with no step.
  clock.jump(-HOUR);
  for (let time = 0; time < AGENT_IDLE_MS + 2 * AGENT_LEASE_MS; time += TICK_MS) {
    await step(TICK_MS);
  }
  assertEquals(actor.locks(), [], "the lease ended after its own length, not an hour later");
  assert(actor.size >= 1);
  server.close();
});
