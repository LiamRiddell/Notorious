/**
 * @module
 * A host's grouped connection acting under its agent's own locks (ADR-0505, protocol 67, the review
 * of #2729): an agent that locked its frame and then has the core add a block into it is not refused
 * for its own lock, another agent's lock still refuses it, and the `holder` that makes this true can
 * only name a connected agent of the same name on a grouped hello: a person's session, another
 * agent's, one that is not connected, the connection's own, a hello that is not grouped and any
 * hostile spelling are each refused by name, leaving the connection without an identity.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { COLLABORATION_PROTOCOL_VERSION, parseClientMessage } from "@notorious/protocol";
import { BATCH_MS, CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board holding frames F and G and a note, and a way to connect a writer.
 */
async function setup() {
  // A server on a simulated clock, where each request is sent, batched and answered in turn.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const connect = async (
    kind: "person" | "agent",
    name: string,
    thread: string | null = null,
    grouped = false,
    holder?: string,
  ) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = present(new CollaborationClient(clientEnd), "client");
    const hello = client.hello({ kind, name }, thread, grouped, holder);
    const outcome = await send(hello.then(() => null, (error: unknown) => error));
    if (outcome === null) await send(client.subscribe(BOARD));
    return { client, outcome };
  };
  const person = (await connect("person", "Sam")).client;
  const frames = ["F", "G"].map((id) => ({
    command: "board.block.add",
    input: { block: { id, kind: "frame", x: id === "F" ? 0 : 900, y: 0, w: 600, h: 400 } },
  }));
  await send(person.run(BOARD, frames));
  // The writer of a block keeps its editing lock until it lets go, so the person lets go of both.
  await send(person.unlock(BOARD, ["F", "G"]));
  return { server, actor, send, connect };
}

/**
 * A run adding block `id` inside frame `parent`.
 */
function addInside(id: string, parent: string) {
  const block = { id, kind: "note", x: 20, y: 20, w: 100, h: 80, parent };
  return [{ command: "board.block.add", input: { block } }];
}

Deno.test("holder locks: an agent's own lock does not refuse its grouped connection's add, and another agent's still does", async () => {
  const { server, send, connect } = await setup();
  const own = present((await connect("agent", "Planner", "t1")).client, "own");
  const other = present((await connect("agent", "Reviewer", "t2")).client, "other");
  const ownSession = present(own.peer?.session, "its session");
  await send(own.lock(BOARD, ["F"], "held"));
  await send(other.lock(BOARD, ["G"], "held"));
  // A grouped connection of the same agent, with no holder: its own lock is another session's.
  const bare = present((await connect("agent", "Planner", "t1", true)).client, "bare");
  const refused = await send(bare.run(BOARD, addInside("n1", "F")));
  assertEquals(refused.type, "refused");
  // Acting under the agent's own session, the lock is the agent's own: the add is done.
  const acting = present(
    (await connect("agent", "Planner", "t1", true, ownSession)).client,
    "acting",
  );
  const done = await send(acting.run(BOARD, addInside("n2", "F")));
  assertEquals(done.type, "done");
  // Another agent's lock still refuses it, holder or not.
  const blocked = await send(acting.run(BOARD, addInside("n3", "G")));
  assertEquals(blocked.type, "refused");
  server.close();
});

Deno.test("holder locks: only a grouped hello of an agent may name a connected agent of the same name", async () => {
  const { server, connect } = await setup();
  const planner = present((await connect("agent", "Planner")).client, "planner");
  const reviewer = present((await connect("agent", "Reviewer")).client, "reviewer");
  const person = present((await connect("person", "Planner")).client, "person");
  const plannerSession = present(planner.peer?.session, "planner");
  const reviewerSession = present(reviewer.peer?.session, "reviewer");
  const personSession = present(person.peer?.session, "person");
  const refused = async (
    kind: "person" | "agent",
    name: string,
    grouped: boolean,
    holder: string,
  ) => (await connect(kind, name, null, grouped, holder)).outcome;
  // Another agent's session, a person's, one that is not connected, and look-alike names.
  assert(await refused("agent", "Planner", true, reviewerSession) !== null, "another agent's");
  assert(await refused("agent", "Planner", true, personSession) !== null, "a person's");
  assert(await refused("agent", "Planner", true, "s9999") !== null, "not connected");
  assert(await refused("agent", "planner", true, plannerSession) !== null, "another case");
  assert(await refused("agent", "Plаnner", true, plannerSession) !== null, "a look-alike letter");
  // Without grouped, or as a person, the holder is no business of the hello.
  assert(await refused("agent", "Planner", false, plannerSession) !== null, "not grouped");
  assert(await refused("person", "Planner", true, plannerSession) !== null, "a person's hello");
  // The same name, grouped, naming the agent's own session: accepted.
  assertEquals(await refused("agent", "Planner", true, plannerSession), null);
  server.close();
});

Deno.test("holder locks: a holder that is no session id is refused as a message, whatever it spells", () => {
  const hello = (holder: unknown) =>
    parseClientMessage({
      type: "hello",
      id: 1,
      protocol: COLLABORATION_PROTOCOL_VERSION,
      writer: { kind: "agent", name: "Planner" },
      grouped: true,
      holder,
    });
  assert(hello("s12").ok);
  for (const hostile of ["", "s", "S12", "12", "s12 ", "s1234567890123456", 12, null, {}, ["s1"]]) {
    assertFalse(hello(hostile).ok, String(hostile));
  }
  for (const word of PROTOTYPE_WORDS) assertFalse(hello(word).ok, word);
});

Deno.test("holder locks: two adds of one agent made together into a frame it holds no lock on do not refuse each other", async () => {
  const { server, send, connect } = await setup();
  const own = present((await connect("agent", "Planner", "t1")).client, "own");
  const ownSession = present(own.peer?.session, "its session");
  // Two grouped connections of the agent, both open when the second adds: the first has not closed.
  const first = present(
    (await connect("agent", "Planner", "t1", true, ownSession)).client,
    "first",
  );
  const second = present(
    (await connect("agent", "Planner", "t1", true, ownSession)).client,
    "second",
  );
  assertEquals((await send(first.run(BOARD, addInside("n1", "F")))).type, "done");
  assertEquals((await send(second.run(BOARD, addInside("n2", "F")))).type, "done");
  // The frame holds both blocks, and no lock of the first connection outlives its run.
  assertEquals((await send(second.run(BOARD, addInside("n3", "F")))).type, "done");
  server.close();
});

Deno.test("holder locks: a session that closed before the hello is no session to act under", async () => {
  const { server, send, connect } = await setup();
  const own = present((await connect("agent", "Planner", "t1")).client, "own");
  const ownSession = present(own.peer?.session, "its session");
  own.close();
  await send(Promise.resolve());
  const late = await connect("agent", "Planner", "t1", true, ownSession);
  assert(late.outcome !== null, "the hello is refused");
  server.close();
});
