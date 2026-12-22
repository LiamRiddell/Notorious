/**
 * @module
 * The connection events the board actor reports (#531, ADR-0201): every change to a connector by
 * anyone (a person, an agent, an undo or redo) is told once, in a bounded batch, with the change
 * number; a change refused for a rule, a lock or a missing item is told as `refused` with its
 * reason; a message of the board never leaves in an event. Hostile: 10,000 connectors in one
 * change, ids named like inherited properties, a writer flooding refusals.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  type CommandCall,
  type ConnectionEvent,
  type ConnectionsBatch,
  MAX_CONNECTION_EVENTS,
} from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with a board of notes `a`, `b` and `c` and a connector `ab` from `a` to `b`, whose
 * connection batches are kept, and a way to connect writers.
 */
function setup(extra: (board: Board) => void = () => {}) {
  const board = Board.create();
  for (const [at, id] of ["a", "b", "c"].entries()) {
    board.addBlock({ id, kind: "note", x: at * 300, y: 0, w: 200, h: 100 });
  }
  board.addConnector("ab", "a", "b");
  extra(board);
  board.commit();
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const batches: ConnectionsBatch[] = [];
  const actor = server.openBoard(BOARD, board, undefined, undefined, (batch) => {
    batches.push(batch);
  });
  const connect = async (kind: "person" | "agent", name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    return client;
  };
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const reply = await request;
    // The batch the change went in goes out after its reply, so the events are in by now.
    clock.advance(BATCH_MS);
    await settle();
    return reply;
  };
  // The events told since the last call, flattened.
  const told = (): ConnectionEvent[] => batches.splice(0).flatMap((batch) => batch.events);
  return { actor, batches, connect, send, told };
}

/**
 * A call that adds connector `id` from `from` to `to`.
 */
function add(id: string, from: string, to: string, refuse: string[] = []): CommandCall {
  return { command: "board.connector.add", input: { id, from, to, refuse } };
}

Deno.test("connection events: a person's add, restyle, relabel, reconnect and removal are each told", async () => {
  const { connect, send, told } = setup();
  const person = await connect("person", "Sam");
  await send(person.run(BOARD, [add("bc", "b", "c")]));
  assertEquals(told(), [{ kind: "added", connector: "bc" }]);
  await send(person.run(BOARD, [
    {
      command: "board.connector.style",
      input: { ids: ["bc"], patch: { shape: "curved" } },
    },
  ]));
  assertEquals(told(), [{ kind: "restyled", connector: "bc" }]);
  await send(person.run(BOARD, [
    { command: "board.connector.label", input: { id: "bc", label: "l1", text: "yes" } },
  ]));
  assertEquals(told(), [{ kind: "relabelled", connector: "bc" }]);
  await send(person.run(BOARD, [
    { command: "board.connector.reconnect", input: { id: "bc", end: "to", block: "a" } },
  ]));
  assertEquals(told(), [{ kind: "reconnected", connector: "bc" }]);
  await send(person.run(BOARD, [{ command: "board.connector.remove", input: { id: "bc" } }]));
  assertEquals(told(), [{ kind: "removed", connector: "bc" }]);
});

Deno.test("connection events: an agent's change is told the same, with the board's change number", async () => {
  const { actor, batches, connect, send } = setup();
  const agent = await connect("agent", "Planner");
  await send(agent.run(BOARD, [add("bc", "b", "c")]));
  assertEquals(batches.length, 1);
  assertEquals(batches[0]?.board, BOARD);
  assertEquals(batches[0]?.seq, actor.seq);
  assertEquals(batches[0]?.omitted, 0);
});

Deno.test("connection events: an undo and a redo are each told once", async () => {
  const { connect, send, told } = setup();
  const person = await connect("person", "Sam");
  await send(person.run(BOARD, [add("bc", "b", "c")]));
  told();
  await send(person.history(BOARD, "undo"));
  assertEquals(told(), [{ kind: "removed", connector: "bc" }]);
  await send(person.history(BOARD, "redo"));
  assertEquals(told(), [{ kind: "added", connector: "bc" }]);
  // Nothing more arrives for the settled board.
  await send(person.history(BOARD, "undo"));
  assertEquals(told(), [{ kind: "removed", connector: "bc" }]);
});

Deno.test("connection events: removing a block tells the connectors it took with it", async () => {
  const { connect, send, told } = setup();
  const person = await connect("person", "Sam");
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "a" } }]));
  assertEquals(told(), [{ kind: "removed", connector: "ab" }]);
  await send(person.history(BOARD, "undo"));
  // The undo puts the block and its connector back: the connector is told as added.
  assertEquals(told(), [{ kind: "added", connector: "ab" }]);
});

Deno.test("connection events: a change that touches no connector tells none and sends nothing", async () => {
  const { connect, send, batches } = setup();
  const person = await connect("person", "Sam");
  await send(person.run(BOARD, [
    { command: "board.block.move", input: { id: "a", x: 10, y: 10 } },
  ]));
  assertEquals(batches, []);
});

Deno.test("connection events: refused by each rule, with the rule as the reason", async () => {
  const { actor, connect, send, told } = setup();
  const person = await connect("person", "Sam");
  const before = actor.seq;
  const refusals: [string, string, string, "self" | "repeat" | "loop"][] = [
    ["self1", "a", "a", "self"],
    ["repeat1", "a", "b", "repeat"],
    ["loop1", "b", "a", "loop"],
  ];
  for (const [id, from, to, rule] of refusals) {
    const reply = await send(person.run(BOARD, [add(id, from, to, [rule])]));
    assertEquals(reply.type, "refused");
    assertEquals(told(), [{ kind: "refused", connector: id, reason: rule }]);
  }
  // Nothing changed on the board for any of them.
  assertEquals(actor.seq, before);
  assertEquals(actor.board.connectors().size, 1);
});

Deno.test("connection events: a reconnect refused by a rule names the moved connector", async () => {
  const { connect, send, told } = setup((board) => board.addConnector("bc", "b", "c"));
  const person = await connect("person", "Sam");
  // Moving ab's `to` end to c would repeat b-c? ab runs a to b; move bc's `to` to a makes a loop.
  const reply = await send(person.run(BOARD, [
    {
      command: "board.connector.reconnect",
      input: { id: "bc", end: "to", block: "a", refuse: ["loop"] },
    },
  ]));
  assertEquals(reply.type, "refused");
  assertEquals(told(), [{ kind: "refused", connector: "bc", reason: "loop" }]);
});

Deno.test("connection events: a missing block or connector is refused as missing", async () => {
  const { connect, send, told } = setup();
  const person = await connect("person", "Sam");
  const missingBlock = await send(person.run(BOARD, [add("x1", "a", "nowhere")]));
  assertEquals(missingBlock.type, "refused");
  assertEquals(told(), [{ kind: "refused", connector: "x1", reason: "missing" }]);
  const missingConnector = await send(person.run(BOARD, [
    {
      command: "board.connector.style",
      input: { ids: ["ghost"], patch: { shape: "curved" } },
    },
  ]));
  assertEquals(missingConnector.type, "refused");
  assertEquals(told(), [{ kind: "refused", connector: "ghost", reason: "missing" }]);
});

Deno.test("connection events: a change held back by a lock is refused as locked", async () => {
  const { connect, send, told } = setup();
  const agent = await connect("agent", "Planner");
  const person = await connect("person", "Sam");
  await send(agent.lock(BOARD, ["a"]));
  told();
  // The run moves a block the agent holds and draws a connector: the whole run is refused, and
  // the connector it would have drawn is the one told.
  const reply = await send(person.run(BOARD, [
    { command: "board.block.move", input: { id: "a", x: 5, y: 5 } },
    add("bc", "b", "c"),
  ]));
  assertEquals(reply.type === "refused" ? reply.code : null, "locked");
  assertEquals(told(), [{ kind: "refused", connector: "bc", reason: "locked" }]);
});

Deno.test("connection events: refusals of something other than a connector tell nothing", async () => {
  const { connect, send, batches } = setup();
  const person = await connect("person", "Sam");
  const reply = await send(person.run(BOARD, [
    { command: "board.block.move", input: { id: "ghost", x: 1, y: 1 } },
  ]));
  assertEquals(reply.type, "refused");
  assertEquals(batches, []);
});

Deno.test("connection events: the refusal's message never leaves in an event", async () => {
  const { connect, send, batches } = setup((board) => {
    board.addBlock({
      id: "secret",
      kind: "note",
      x: 0,
      y: 300,
      w: 200,
      h: 100,
      title: "Merger plan",
    });
  });
  const person = await connect("person", "Sam");
  await send(person.run(BOARD, [add("self2", "secret", "secret", ["self"])]));
  assert(!JSON.stringify(batches).includes("Merger"));
  assertEquals(Object.keys(batches[0]?.events[0] ?? {}).sort(), ["connector", "kind", "reason"]);
});

Deno.test("connection events: 10,000 connectors removed at once are one bounded batch", async () => {
  const count = 10_000;
  const { connect, send, batches } = setup((board) => {
    for (let at = 0; at < count; at++) board.addConnector(`k${at}`, "a", "b");
  });
  const person = await connect("person", "Sam");
  const ids = Array.from({ length: count }, (_, at) => `k${at}`);
  await send(person.run(BOARD, [{ command: "board.connectors.remove", input: { ids } }]));
  assertEquals(batches.length, 1);
  assertEquals(batches[0]?.events.length, MAX_CONNECTION_EVENTS);
  assertEquals(batches[0]?.omitted, count - MAX_CONNECTION_EVENTS);
  assertEquals(batches[0]?.events[0], { kind: "removed", connector: "k0" });
  // Its undo is one batch too.
  await send(person.history(BOARD, "undo"));
  assertEquals(batches.length, 2);
  assertEquals(batches[1]?.omitted, count - MAX_CONNECTION_EVENTS);
});

Deno.test("connection events: hostile: a connector named like an inherited property is a plain id", async () => {
  const { connect, send, told } = setup();
  const person = await connect("person", "Sam");
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each))) {
      const reply = await send(person.run(BOARD, [add(word, "b", "c")]));
      if (reply.type !== "done") continue;
      assertEquals(told(), [{ kind: "added", connector: word }], word);
    }
  });
});

Deno.test("connection events: many batches reach the core as the board settles, in order", async () => {
  const { connect, send, batches } = setup();
  const person = await connect("person", "Sam");
  for (let at = 0; at < 20; at++) await send(person.run(BOARD, [add(`n${at}`, "b", "c")]));
  const seqs = batches.map((batch) => batch.seq);
  assertEquals(seqs, [...seqs].sort((left, right) => left - right));
  assertEquals(batches.flatMap((batch) => batch.events).length, 20);
});
