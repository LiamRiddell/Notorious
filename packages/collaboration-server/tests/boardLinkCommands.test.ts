/**
 * @module
 * Board links through the board actor (ADR-0072, #416): a card added with its target and
 * re-pointed reaches every replica the same, one undo points it back, a copy and a paste carry
 * the target, and the actor refuses by name: `bad_block` for a target on a kind that links to
 * no board or one that is no id, `self_link` for the board the card is on, never a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { copyAnswer } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const HOME = "01JB8Q00000000000000000HME";
const BUDGET = "01JB8Q00000000000000000BGT";
const TRIPS = "01JB8Q00000000000000000TRP";

/**
 * A server with the Home and Budget boards, and a person and an agent following both.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const home = server.openBoard(HOME, Board.create());
  const budget = server.openBoard(BUDGET, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    for (const board of [HOME, BUDGET]) {
      const subscribed = client.subscribe(board);
      await settle();
      await subscribed;
    }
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
  // Lets every batch of changes reach every replica.
  const flush = async () => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
  };
  return { home, budget, person, agent, send, flush, clock };
}

/**
 * The call that adds board link `id` to `target`.
 */
function addLink(id: string, target: string): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "boardLink", x: 0, y: 0, w: 320, h: 220, target } },
  };
}

/**
 * The call that points board link `block` at `target`.
 */
function retarget(block: string, target: string): CommandCall {
  return { command: "board.link.retarget", input: { block, target } };
}

Deno.test("board link actor: a card is added and re-pointed the same on every replica", async () => {
  const { home, person, agent, send, flush, clock } = await setup();
  const added = await send(person.run(HOME, [addLink("l1", BUDGET)]));
  assertEquals(added.type, "done");
  await flush();
  assertEquals(agent.replica(HOME)?.block("l1")?.target, BUDGET);
  clock.advance(EDITING_IDLE_MS + 1);
  const moved = await send(agent.run(HOME, [retarget("l1", TRIPS)]));
  assertEquals(moved.type, "done");
  assertEquals(home.board.block("l1")?.target, TRIPS);
  await flush();
  assertEquals(person.replica(HOME)?.block("l1")?.target, TRIPS);
  // The agent's own undo points the card back, on every replica.
  await send(agent.history(HOME, "undo"));
  assertEquals(home.board.block("l1")?.target, BUDGET);
  await flush();
  assertEquals(person.replica(HOME)?.block("l1")?.target, BUDGET);
  await send(agent.history(HOME, "redo"));
  await flush();
  assertEquals(agent.replica(HOME)?.block("l1")?.target, TRIPS);
});

Deno.test("board link actor: a target on another kind, or no id, is refused by name", async () => {
  const { home, person, send } = await setup();
  await send(person.run(HOME, [
    addLink("l1", BUDGET),
    {
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 9, h: 9 } },
    },
  ]));
  const onNote = await send(person.run(HOME, [retarget("n1", BUDGET)]));
  assert(onNote.type === "refused");
  assertEquals([onNote.code, onNote.message], [
    "bad_block",
    "command 1: block: n1 is a note, not a board link",
  ]);
  // A raw edit is checked the same way by the actor.
  const raw = await send(person.command(HOME, [{ action: "target", id: "n1", target: BUDGET }]));
  assert(raw.type === "refused");
  assertEquals([raw.code, raw.message], ["bad_block", "edit 1: target: a note links to no board"]);
  await expectPrototypeUntouched(async () => {
    for (const target of [...PROTOTYPE_WORDS, "", BUDGET.toLowerCase(), `${BUDGET}0`]) {
      const reply = await send(person.run(HOME, [retarget("l1", target)]));
      assert(reply.type === "refused", target);
      assertEquals(reply.code, "bad_block", target);
      assert(reply.message.startsWith("command 1: commands[0].input.target:"), reply.message);
    }
  });
  const self = await send(person.run(HOME, [retarget("l1", HOME)]));
  assert(self.type === "refused");
  assertEquals(self.code, "self_link");
  assertEquals(home.board.block("l1")?.target, BUDGET);
});

Deno.test("board link actor: a copy, a paste and a duplicate carry the target, onto its own board too", async () => {
  const { budget, person, agent, send, flush } = await setup();
  await send(person.run(HOME, [addLink("l1", BUDGET)]));
  const reply = await send(agent.read(HOME, ["l1"], true));
  assert(reply.type === "blocks");
  const answer = copyAnswer(["l1"], reply);
  assert(answer.ok);
  const fragment = JSON.parse(JSON.stringify(answer.value["fragment"]));
  // Pasted on Budget, the card points at the board it is on: a paste may, a command may not.
  const pasted = await send(agent.run(BUDGET, [{
    command: "board.blocks.paste",
    input: { fragment },
  }]));
  assert(pasted.type === "done");
  const copies = [...budget.board.blocks().values()];
  assertEquals(copies.map((block) => [block.kind, block.target]), [["boardLink", BUDGET]]);
  // A duplicate links to the same board.
  const duplicated = await send(person.run(HOME, [{
    command: "board.block.duplicate",
    input: { blocks: ["l1"] },
  }]));
  assert(duplicated.type === "done");
  await flush();
  const targets = [...present(person.replica(HOME)).blocks().values()].map((block) => block.target);
  assertEquals(targets, [BUDGET, BUDGET]);
});
