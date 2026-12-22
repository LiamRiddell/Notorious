/**
 * @module
 * Runs planned at a change (#828, ADR-0172): a run carrying `plannedAt` is refused as `stale`,
 * with the board's latest change, when a block it changes was changed after the plan by another
 * writer or by this writer outside the plan; the plan's own earlier runs are not in its way, a
 * block nobody touched since is no reason, a plan from past the board's latest change is stale,
 * and a run without `plannedAt` is unchanged.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall, ServerMessage, Writer } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  MAX_PLANNED_RUNS,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000PRN";

/**
 * A server with one board holding notes a and b, and a subscribed client for the person and
 * for an agent.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  for (const id of ["a", "b"]) {
    board.addBlock({ id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello world" });
  }
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Rae" }];
  const clients: CollaborationClient[] = [];
  for (const writer of writers) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello(writer);
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Sends a request, lets the batch go out, and lets every editing lock end.
  const send = async (request: Promise<ServerMessage>): Promise<ServerMessage> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    clock.advance(EDITING_IDLE_MS + 1);
    await settle();
    return reply;
  };
  const [person, agent] = clients;
  assert(person !== undefined && agent !== undefined);
  return { server, person, agent, send };
}

/**
 * Inserts `text` at `at` in note `id`.
 */
function insert(id: string, at: number, text: string): CommandCall {
  return { command: "board.text.insert", input: { id, at, text } };
}

/**
 * The change number a done reply carries.
 */
function seqOf(reply: ServerMessage): number {
  assert(reply.type === "done", JSON.stringify(reply));
  return reply.seq ?? -1;
}

Deno.test("planned runs: a block another writer changed after the plan refuses it as stale", async () => {
  const { server, person, agent, send } = await setup();
  const plannedAt = person.seq(BOARD);
  const typed = seqOf(await send(agent.run(BOARD, [insert("a", 0, ">> ")])));
  const reply = await send(person.run(BOARD, [insert("a", 6, "X")], null, null, plannedAt));
  assert(reply.type === "refused");
  assertEquals(reply.code, "stale");
  assertEquals(reply.seq, typed);
  assert(!reply.message.includes("plannedAt"), reply.message);
  // Planned again from the change that made it stale, the same run goes.
  seqOf(await send(person.run(BOARD, [insert("a", 9, "X")], null, null, typed)));
  server.close();
});

Deno.test("planned runs: a block nobody changed since is no reason, and a run without a plan is as before", async () => {
  const { server, person, agent, send } = await setup();
  const plannedAt = person.seq(BOARD);
  seqOf(await send(agent.run(BOARD, [insert("a", 0, ">> ")])));
  // The agent changed a; the plan changes b only.
  seqOf(await send(person.run(BOARD, [insert("b", 0, "ok ")], null, null, plannedAt)));
  // A run with no plan is taken whatever changed.
  seqOf(await send(person.run(BOARD, [insert("a", 0, "!")])));
  server.close();
});

Deno.test("planned runs: the plan's own earlier runs are not in its way; the writer's other edits are", async () => {
  const { server, person, send } = await setup();
  const plannedAt = person.seq(BOARD);
  // A plan in two parts touching the same note: the second part is not stale for the first.
  seqOf(await send(person.run(BOARD, [insert("a", 0, "1")], null, null, plannedAt)));
  seqOf(await send(person.run(BOARD, [insert("a", 1, "2")], null, null, plannedAt)));
  // The same writer typing outside the plan (the page, sharing the core's session) is seen.
  seqOf(await send(person.run(BOARD, [insert("b", 0, "typed ")])));
  const reply = await send(person.run(BOARD, [insert("b", 0, "3")], null, null, plannedAt));
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "stale");
  // A new plan starts afresh: the old plan's runs are its history now.
  const again = person.seq(BOARD);
  seqOf(await send(person.run(BOARD, [insert("b", 0, "4")], null, null, again)));
  server.close();
});

Deno.test("planned runs: edge: a plan from past the board's latest change is stale", async () => {
  const { server, person, send } = await setup();
  const ahead = person.seq(BOARD) + 1;
  const reply = await send(person.run(BOARD, [insert("a", 0, "x")], null, null, ahead));
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "stale");
  // A plan at change 0 of a board whose blocks were all made after it sees them as changed.
  const late = await send(person.run(BOARD, [insert("a", 0, "x")], null, null, 0));
  assertEquals(late.type, "done", "a and b were made before the board opened here");
  server.close();
});

Deno.test("planned runs: a removed block put back by a plan is checked too", async () => {
  const { server, person, agent, send } = await setup();
  seqOf(await send(agent.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }])));
  const plannedAt = person.seq(BOARD);
  // Someone else puts the block back first; the plan's add of it is stale, not "exists".
  const block = { id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120 };
  seqOf(await send(agent.run(BOARD, [{ command: "board.block.add", input: { block } }])));
  const reply = await send(
    person.run(BOARD, [{ command: "board.block.add", input: { block } }], null, null, plannedAt),
  );
  assertEquals(reply.type === "refused" ? reply.code : reply.type, "stale");
  server.close();
});

Deno.test("planned runs: hostile: prototype-named blocks and a flood of one plan's runs", async () => {
  const { server, person, send } = await setup();
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const block = { id: word, kind: "note", x: 0, y: 0, w: 10, h: 10 };
      const plannedAt = person.seq(BOARD);
      const reply = await send(
        person.run(
          BOARD,
          [{ command: "board.block.add", input: { block } }],
          null,
          null,
          plannedAt,
        ),
      );
      assert(reply.type === "done" || reply.type === "refused");
      assert(reply.type === "done" || reply.code !== "stale", word);
    }
  });
  // Past MAX_PLANNED_RUNS runs of one plan, the plan's earliest runs are forgotten and a run
  // touching what they changed is refused as stale, never applied on a stale reading.
  const plannedAt = person.seq(BOARD);
  for (let index = 0; index < MAX_PLANNED_RUNS; index++) {
    seqOf(await send(person.run(BOARD, [insert("b", 0, "z")], null, null, plannedAt)));
  }
  const over = await send(person.run(BOARD, [insert("b", 0, "z")], null, null, plannedAt));
  assertEquals(over.type === "refused" ? over.code : over.type, "stale");
  server.close();
});
