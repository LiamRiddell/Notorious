import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type {
  ChangesMessage,
  CommandCall,
  RefusedMessage,
  ServerMessage,
  Writer,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
  MAX_UNDO,
  WriterHistory,
} from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board and a connected, subscribed client for each writer.
 */
async function setup(
  writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent 1" }],
) {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const actor = server.openBoard(BOARD, Board.create());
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
  // Sends a request, lets it arrive, and lets the batch that follows go out.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  return { server, actor, clients, send, clock };
}

/**
 * The first two clients, the person's and the agent's.
 */
function twoClients(
  clients: readonly CollaborationClient[],
): [CollaborationClient, CollaborationClient] {
  const [person, agent] = clients;
  if (person === undefined || agent === undefined) throw new Error("two writers were set up");
  return [person, agent];
}

/**
 * A reply that must be a refusal, read as one.
 */
function refusal(reply: ServerMessage): RefusedMessage {
  if (reply.type !== "refused") throw new Error(`expected a refusal, not ${reply.type}`);
  return reply;
}

/**
 * A call that adds a note.
 */
const addNote = (id: string, extra: Record<string, unknown> = {}): CommandCall => ({
  command: "board.block.add",
  input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, ...extra } },
});

/**
 * A call that moves a block.
 */
const move = (id: string, x: number, y: number): CommandCall => ({
  command: "board.block.move",
  input: { id, x, y },
});

Deno.test("run: registered commands apply as one change that every client sees", async () => {
  const { actor, clients, send } = await setup();
  const [person, agent] = twoClients(clients);
  const batches: ChangesMessage[] = [];
  agent.listen((message) => {
    if (message.type === "changes") batches.push(message);
  });
  const reply = await send(person.run(BOARD, [addNote("n1"), move("n1", 40, 50)], "lay out"));
  assert(reply.type === "done", reply.type);
  assertEquals(reply.seq, 1);
  assertEquals(actor.board.block("n1")?.x, 40);
  assertEquals(agent.replica(BOARD)?.blocks(), actor.board.blocks());
  // The batch names the change's blocks and its note, for activity logs and agents' diffs.
  assertEquals(batches.at(-1)?.commits, [
    { session: "s1", id: reply.id, seq: 1, blocks: ["n1"], note: "lay out" },
  ]);
});

Deno.test("run: one bad call refuses the whole run, naming the call", async () => {
  const { actor, clients, send } = await setup();
  const person = present(clients[0], "person");
  const cases: [CommandCall[], string, string][] = [
    [
      [addNote("n1"), { command: "board.block.fly", input: {} }],
      "missing",
      "command 2: no command",
    ],
    [[{ command: "board.lock.acquire", input: { blocks: ["n1"] } }], "invalid", "not an edit"],
    [[{ command: "app.window.close", input: {} }], "invalid", "not an edit"],
    [[addNote("n1"), move("n1", 1e10, 0)], "invalid", "command 2: commands[1].input.x"],
    [[addNote("n1"), { command: "board.block.move", input: { id: "n1", x: 0 } }], "invalid", `"y"`],
    [[addNote("n1"), move("gone", 0, 0)], "missing", "no block gone"],
    [[addNote("n1"), addNote("n1")], "exists", "exists"],
  ];
  for (const [calls, code, words] of cases) {
    const reply = refusal(await send(person.run(BOARD, calls)));
    assertEquals(reply.type, "refused", words);
    assertEquals(reply.code, code, reply.message);
    assert(reply.message.includes(words), reply.message);
    assertEquals(actor.board.blockCount, 0, "nothing applied");
  }
  assertEquals(actor.seq, 0);
});

Deno.test("run: undo takes back only your own change, and redo makes it again", async () => {
  const { actor, clients, send } = await setup();
  const [person, agent] = twoClients(clients);
  await send(person.run(BOARD, [addNote("mine")]));
  await send(agent.run(BOARD, [addNote("theirs")]));
  await send(person.run(BOARD, [move("mine", 100, 100)]));
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block("mine")?.x, 0);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("mine"), false);
  assertEquals(actor.board.hasBlock("theirs"), true, "the agent's block is left alone");
  const nothing = refusal(await send(person.history(BOARD, "undo")));
  assertEquals([nothing.code, nothing.message], ["missing", "nothing to undo"]);
  await send(person.history(BOARD, "redo"));
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.block("mine")?.x, 100);
  // A new change ends what could be redone.
  await send(person.history(BOARD, "undo"));
  await send(person.run(BOARD, [move("mine", 7, 7)]));
  assertEquals(refusal(await send(person.history(BOARD, "redo"))).code, "missing");
  assertEquals(agent.replica(BOARD)?.blocks(), actor.board.blocks());
});

Deno.test("run: undoing a removal brings back the block, its text, contents and connectors", async () => {
  const { actor, clients, send } = await setup();
  const person = present(clients[0], "person");
  await send(person.run(BOARD, [
    {
      command: "board.block.add",
      input: { block: { id: "f1", kind: "frame", x: 0, y: 0, w: 640, h: 400, title: "Trip" } },
    },
    addNote("n1", { parent: "f1", text: "2 x £640 𝒳" }),
    addNote("n2"),
    { command: "board.connector.add", input: { id: "c1", from: "n1", to: "n2", label: "then" } },
  ]));
  const before = { blocks: actor.board.blocks(), connectors: actor.board.connectors() };
  await send(person.run(BOARD, [
    { command: "board.block.remove", input: { id: "f1" } },
    { command: "board.block.remove", input: { id: "n1" } },
  ]));
  assertEquals(actor.board.blockCount, 1);
  await send(person.history(BOARD, "undo"));
  assertEquals({ blocks: actor.board.blocks(), connectors: actor.board.connectors() }, before);
});

Deno.test("run: an undo another writer has made impossible is refused, and then dropped", async () => {
  const { actor, clients, send, clock } = await setup();
  const [person, agent] = twoClients(clients);
  await send(person.run(BOARD, [addNote("a")]));
  await send(person.run(BOARD, [move("a", 5, 5)]));
  // The person pauses, so their editing lock lapses and the agent may remove the block.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }]));
  // Moving back a block that is gone cannot happen; the entry goes, so the one before is next.
  const refused = refusal(await send(person.history(BOARD, "undo")));
  assertEquals(refused.code, "missing");
  const second = refusal(await send(person.history(BOARD, "undo")));
  // Removing "a" again is also impossible: it is already gone.
  assertEquals(second.code, "missing");
  assertEquals(
    refusal(await send(person.history(BOARD, "undo"))).message,
    "nothing to undo",
  );
  assertEquals(actor.board.hasBlock("a"), false);
});

Deno.test("run: every write answers the writer's own undo and redo depth", async () => {
  const { clients, send } = await setup();
  const [person, agent] = twoClients(clients);
  // The depth alone: each answer also names its steps (#1738), which the history tests cover.
  const depth = (reply: { history?: { undo: number; redo: number } }) =>
    reply.history === undefined
      ? undefined
      : { undo: reply.history.undo, redo: reply.history.redo };
  const first = await send(person.run(BOARD, [addNote("a")]));
  assertEquals(first.type === "done" ? first.history : undefined, {
    undo: 1,
    redo: 0,
    undoLabel: "Add a block",
  });
  // Another writer's change is on their own history, never the person's.
  assertEquals(depth(await send(agent.run(BOARD, [addNote("b")]))), { undo: 1, redo: 0 });
  assertEquals(depth(await send(person.run(BOARD, [move("a", 5, 5)]))), { undo: 2, redo: 0 });
  assertEquals(depth(await send(person.history(BOARD, "undo"))), { undo: 1, redo: 1 });
  assertEquals(depth(await send(person.history(BOARD, "redo"))), { undo: 2, redo: 0 });
  await send(person.history(BOARD, "undo"));
  assertEquals(depth(await send(person.history(BOARD, "undo"))), { undo: 0, redo: 2 });
  // Nothing left to undo is refused with the depth, so the button can dim even then.
  const nothing = refusal(await send(person.history(BOARD, "undo")));
  assertEquals([nothing.code, depth(nothing)], ["missing", { undo: 0, redo: 2 }]);
  // A refused run leaves the depth as it was; a new change ends what could be redone.
  const refused = refusal(await send(person.run(BOARD, [move("gone", 1, 1)])));
  assertEquals([refused.type, depth(refused)], ["refused", { undo: 0, redo: 2 }]);
  assertEquals(depth(await send(person.run(BOARD, [addNote("c")]))), { undo: 1, redo: 0 });
  // Presence and locks are not writes with a history: their answers carry none.
  assertEquals(depth(await send(person.unlock(BOARD, ["c"]))), undefined);
});

Deno.test("run: an undo dropped as impossible answers the shorter depth", async () => {
  const { clients, send, clock } = await setup();
  const [person, agent] = twoClients(clients);
  await send(person.run(BOARD, [addNote("a")]));
  await send(person.run(BOARD, [move("a", 5, 5)]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }]));
  const refused = refusal(await send(person.history(BOARD, "undo")));
  assertEquals([refused.code, refused.history], ["missing", {
    undo: 1,
    redo: 0,
    undoLabel: "Add a block",
  }]);
});

Deno.test("run: undo waits for another writer's lock like any edit", async () => {
  const { actor, clients, send } = await setup();
  const [person, agent] = twoClients(clients);
  await send(person.run(BOARD, [addNote("a")]));
  await send(person.run(BOARD, [move("a", 5, 5)]));
  // Unlocking ends the person's editing lock, so the agent can take a held lock.
  await send(person.unlock(BOARD, ["a"]));
  await send(agent.lock(BOARD, ["a"], "held"));
  const refused = refusal(await send(person.history(BOARD, "undo")));
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks[0]?.holder.name, "Agent 1");
  assertEquals(actor.board.block("a")?.x, 5);
});

Deno.test("run: raw edits are undoable too, and history keeps the last hundred changes", () => {
  const history = new WriterHistory();
  for (let change = 0; change < MAX_UNDO + 5; change++) {
    history.record([{ action: "move", id: "a", x: change, y: 0 }]);
  }
  assertEquals(history.sizes, { undo: MAX_UNDO, redo: 0 });
  history.record([]);
  assertEquals(history.sizes.undo, MAX_UNDO, "a change with nothing to undo is not kept");
  const last = history.take("undo")?.operations;
  assertEquals(last, [{ action: "move", id: "a", x: MAX_UNDO + 4, y: 0 }]);
  history.stepped("undo", [{ action: "move", id: "a", x: 0, y: 0 }]);
  assertEquals(history.sizes, { undo: MAX_UNDO - 1, redo: 1 });
});

Deno.test("run: hostile: prototype words, throwing inputs and floods never break the board", async () => {
  const { actor, clients, send } = await setup();
  const person = present(clients[0], "person");
  for (const word of PROTOTYPE_WORDS) {
    const reply = await send(person.run(BOARD, [{ command: `board.${word}`, input: {} }]));
    assertEquals(reply.type, "refused", word);
  }
  // An input whose proxy throws while being read is refused, never thrown.
  const trap = new Proxy({}, {
    has() {
      throw new Error("trap");
    },
    ownKeys() {
      throw new Error("trap");
    },
  });
  const reply = await send(person.run(BOARD, [{ command: "board.block.move", input: trap }]));
  assertEquals(
    reply.type === "refused" ? reply.message : reply.type,
    "command 1: commands[0].input: could not be read",
  );
  const many = Array.from({ length: 500 }, (_, index) => addNote(`n${index}`));
  assertEquals((await send(person.run(BOARD, many))).type, "done");
  assertEquals(actor.board.blockCount, 500);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blockCount, 0);
});
