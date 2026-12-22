/**
 * @module
 * The board's background through the board actor (#222, ADR-0254): `board.background.set` is one
 * change and one undo step that every replica receives; null clears it; the same background again
 * changes nothing; an undo leaves a background someone else set since; names no schema takes are
 * refused without changing the board; a locked block does not stop it; and two writers setting
 * one at once leave every replica with one of them.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { BOARD_BACKGROUND_NAMES, type CommandCall } from "@notorious/protocol";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one empty board, and a person and an agent subscribed to it.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  return {
    actor,
    person: present(clients[0], "person"),
    agent: present(clients[1], "agent"),
    send,
    clock,
  };
}

/**
 * The call that sets the background to `name`.
 */
function setBackground(name: unknown): CommandCall {
  return { command: "board.background.set", input: { name } };
}

Deno.test("background command: set, clear, one undo step each, and every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  assertEquals(actor.board.background(), null);
  assertEquals((await send(person.run(BOARD, [setBackground("dark_gray")]))).type, "done");
  assertEquals(actor.board.background(), "dark_gray");
  clock.advance(BATCH_MS);
  await settle();
  // The agent's replica received it as an ordinary change.
  assertEquals(agent.replica(BOARD)?.background(), "dark_gray");
  assertEquals((await send(person.run(BOARD, [setBackground(null)]))).type, "done");
  assertEquals(actor.board.background(), null);
  // Undo brings back the background the clear took away, then the none before it.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.background(), "dark_gray");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.background(), null);
  await send(person.history(BOARD, "redo"));
  assertEquals(actor.board.background(), "dark_gray");
});

Deno.test("background command: each of the eleven names is taken, and a change replaces the last", async () => {
  const { actor, person, send } = await setup();
  for (const name of BOARD_BACKGROUND_NAMES) {
    assertEquals((await send(person.run(BOARD, [setBackground(name)]))).type, "done", name);
    assertEquals(actor.board.background(), name);
  }
  // Undo goes back through them one at a time.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.background(), BOARD_BACKGROUND_NAMES.at(-2));
});

Deno.test("background command: the same background again, or clearing none, changes nothing", async () => {
  const { actor, person, send } = await setup();
  const none = await send(person.run(BOARD, [setBackground(null)]));
  assert(none.type === "done");
  assertEquals(none.seq, null);
  await send(person.run(BOARD, [setBackground("black")]));
  const before = actor.board.document.changeCount();
  const again = await send(person.run(BOARD, [setBackground("black")]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
  assertEquals(actor.board.document.changeCount(), before);
});

Deno.test("background command: an undo leaves a background someone else set since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [setBackground("white")]));
  await send(agent.run(BOARD, [setBackground("light_blue")]));
  const undone = await send(person.history(BOARD, "undo"));
  assert(undone.type === "refused" || undone.type === "done");
  assertEquals(actor.board.background(), "light_blue");
});

Deno.test("background command: a locked block does not stop the board's background", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.block.add",
    input: { block: { id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 100 } },
  }]));
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  assertEquals((await send(person.run(BOARD, [setBackground("gray")]))).type, "done");
  assertEquals(actor.board.background(), "gray");
});

Deno.test("hostile: the background refuses names no schema takes, and changes nothing", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [setBackground("gray")]));
  const names: unknown[] = [
    "",
    "Gray",
    "dark-gray",
    "#000000",
    "rgb(0,0,0)",
    "url(javascript:alert(1))",
    "gray; background: red",
    "<script>alert(1)</script>",
    "grаy",
    "gray​",
    "x".repeat(70_000),
    7,
    true,
    ["gray"],
    { name: "gray" },
    undefined,
    ...PROTOTYPE_WORDS,
  ];
  for (const name of names) {
    const refused = await send(agent.run(BOARD, [setBackground(name)]));
    assert(refused.type === "refused", String(name).slice(0, 40));
    assertEquals(refused.code, "invalid", String(name).slice(0, 40));
  }
  // The name is required, and nothing else rides along.
  const bare = await send(agent.run(BOARD, [{ command: "board.background.set", input: {} }]));
  assertEquals(bare.type, "refused");
  const extra = await send(agent.run(BOARD, [{
    command: "board.background.set",
    input: { name: "black", color: "#ff0000" },
  }]));
  assertEquals(extra.type, "refused");
  assertEquals(actor.board.background(), "gray");
  assertEquals(Object.hasOwn(Object.prototype, "gray"), false);
});

Deno.test("background command: two writers setting it at once leave one background", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const first = person.run(BOARD, [setBackground("black")]);
  const second = agent.run(BOARD, [setBackground("light_green")]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const settled = actor.board.background();
  assert(settled === "black" || settled === "light_green");
  assertEquals(person.replica(BOARD)?.background(), settled);
  assertEquals(agent.replica(BOARD)?.background(), settled);
});
