/**
 * @module
 * Nesting frames through the board actor (#144, ADR-0102): two writers nesting two frames in each
 * other in the same batch are ordered, the second refused as a loop, and every replica agrees;
 * nesting past the depth limit is refused by name and changes nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000NST";

/**
 * A server with one board holding frames f1 and f2, and a person and an agent subscribed.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Research agent"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [frame("f1"), frame("f2")]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a frame, inside `parent` when given.
 */
function frame(id: string, parent?: string): CommandCall {
  const block = { id, kind: "frame", x: 0, y: 0, w: 500, h: 500, ...(parent ? { parent } : {}) };
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that puts a block in a frame.
 */
function nest(id: string, parent: string | null): CommandCall {
  return { command: "board.block.reparent", input: { id, parent } };
}

Deno.test("frame nesting: two writers nesting two frames in each other are ordered, never a loop", async () => {
  const { actor, person, agent, clock } = await setup();
  const first = person.run(BOARD, [nest("f1", "f2")]);
  const second = agent.run(BOARD, [nest("f2", "f1")]);
  await settle();
  clock.advance(BATCH_MS);
  await settle();
  const answers = [await first, await second];
  assertEquals(answers.map((answer) => answer.type).sort(), ["done", "refused"]);
  const parents = (board: Board | undefined) =>
    ["f1", "f2"].map((id) => board?.block(id)?.parent ?? null);
  assertEquals(parents(actor.board).filter((parent) => parent !== null).length, 1);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(parents(agent.replica(BOARD)), parents(actor.board));
  assertEquals(parents(person.replica(BOARD)), parents(actor.board));
});

Deno.test("frame nesting: nesting past the depth limit is refused by name", async () => {
  const { actor, person, send } = await setup();
  // A chain of 64 frames under f1, so its deepest sits 64 frames down.
  const chain: CommandCall[] = [];
  for (let at = 0; at < 64; at++) chain.push(frame(`d${at}`, at === 0 ? "f1" : `d${at - 1}`));
  assertEquals((await send(person.run(BOARD, chain))).type, "done");
  const before = actor.board.block("f1")?.parent ?? null;
  const refused = await send(person.run(BOARD, [nest("f1", "f2")]));
  assert(refused.type === "refused");
  assert(refused.message.includes("nested at most 64 deep"), refused.message);
  assertEquals(actor.board.block("f1")?.parent ?? null, before);
});
