/**
 * @module
 * An agent brings people to where it is looking (#184, ADR-0227): `board.presence.summon` sets
 * the agent's `bring` through the board's actor, which checks who is on the board and limits it
 * to one bring of the same person every thirty seconds. A person's raw `bring` still goes out as
 * they sent it; an agent's cannot be set any way but the command.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { BRING_AGAIN_MS } from "@notorious/commands";
import { type Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with two people and an agent subscribed.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  // A board with one note, committed before anyone subscribes.
  const board = Board.create();
  board.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [
    { kind: "person", name: "Sam" },
    { kind: "person", name: "Ada" },
    { kind: "agent", name: "Agent" },
  ];
  // Each writer is on its own connection and subscribed.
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
  const step = async () => {
    await settle();
    clock.advance(20);
    await settle();
  };
  await step();
  const [sam, ada, agent] = [
    present(clients[0], "person"),
    present(clients[1], "person"),
    present(clients[2], "agent"),
  ];
  const entry = (name: string) =>
    sam.presenceOf(BOARD).find((candidate) => candidate.name === name);
  return { server, clock, sam, ada, agent, step, entry };
}

Deno.test("agent bring: summoning everyone sets the agent's bring, release clears it", async () => {
  const { server, agent, step, entry } = await setup();
  const summoned = agent.select(BOARD, "board.presence.summon", {});
  await step();
  const answer = await summoned;
  assert(answer.type === "selected");
  assertEquals(answer.note, null);
  assertEquals(entry("Agent")?.bring, { everyone: true, sessions: [] });
  const released = agent.select(BOARD, "board.presence.release", {});
  await step();
  assert((await released).type === "selected");
  assertEquals(entry("Agent")?.bring, undefined);
  server.close();
});

Deno.test("agent bring: named people are brought, the others are not", async () => {
  const { server, agent, step, entry } = await setup();
  const ada = entry("Ada")?.session ?? "";
  const summoned = agent.select(BOARD, "board.presence.summon", { sessions: [ada] });
  await step();
  assert((await summoned).type === "selected");
  assertEquals(entry("Agent")?.bring, { everyone: false, sessions: [ada] });
  server.close();
});

Deno.test("agent bring: a session that is no person on the board is refused missing", async () => {
  const { server, agent, step, entry } = await setup();
  const agentSession = entry("Agent")?.session ?? "";
  for (const sessions of [["s999999"], [agentSession]]) {
    const summoned = agent.select(BOARD, "board.presence.summon", { sessions });
    await step();
    const answer = await summoned;
    assert(answer.type === "refused");
    assertEquals(answer.code, "missing", JSON.stringify(sessions));
  }
  assertEquals(entry("Agent")?.bring, undefined);
  server.close();
});

Deno.test("agent bring: hostile session names are refused invalid, never looked up", async () => {
  const { server, agent, step, entry } = await setup();
  const hostile = [...PROTOTYPE_WORDS, "s", "s1\n", "S1", "s".padEnd(40, "1"), "<img src=x>"];
  for (const word of hostile) {
    const summoned = agent.select(BOARD, "board.presence.summon", { sessions: [word] });
    await step();
    const answer = await summoned;
    assert(answer.type === "refused", word);
    assertEquals(answer.code, "invalid", word);
  }
  const flood = Array.from({ length: 101 }, (_, at) => `s${at}`);
  const tooMany = agent.select(BOARD, "board.presence.summon", { sessions: flood });
  await step();
  const refused = await tooMany;
  assert(refused.type === "refused");
  assertEquals(refused.code, "invalid");
  assertEquals(entry("Agent")?.bring, undefined);
  assertEquals(Reflect.get({}, "constructor"), Object);
  server.close();
});

Deno.test("agent bring: the same person is brought once every thirty seconds", async () => {
  const { server, clock, agent, step, entry } = await setup();
  const ada = entry("Ada")?.session ?? "";
  const first = agent.select(BOARD, "board.presence.summon", { sessions: [ada] });
  await step();
  assert((await first).type === "selected");
  // Again at once: the only person asked for was brought just now.
  const again = agent.select(BOARD, "board.presence.summon", { sessions: [ada] });
  await step();
  const refused = await again;
  assert(refused.type === "refused");
  assertEquals(refused.code, "rate_limited");
  assert(refused.retryAfter !== null && refused.retryAfter <= BRING_AGAIN_MS);
  assert(refused.retryAfter > BRING_AGAIN_MS - 1_000);
  // Past the window the same person can be brought again.
  clock.advance(BRING_AGAIN_MS);
  const later = agent.select(BOARD, "board.presence.summon", { sessions: [ada] });
  await step();
  assert((await later).type === "selected");
  server.close();
});

Deno.test("agent bring: a limited person is left out, named, and stays in the bring", async () => {
  const { server, agent, step, entry } = await setup();
  const ada = entry("Ada")?.session ?? "";
  const sam = entry("Sam")?.session ?? "";
  const first = agent.select(BOARD, "board.presence.summon", { sessions: [ada] });
  await step();
  await first;
  const both = agent.select(BOARD, "board.presence.summon", { sessions: [ada, sam] });
  await step();
  const answer = await both;
  assert(answer.type === "selected");
  assert(answer.note?.includes(ada));
  assertEquals(entry("Agent")?.bring, { everyone: false, sessions: [sam, ada] });
  server.close();
});

Deno.test("agent bring: a person cannot use the command, and cannot set an agent's bring", async () => {
  const { server, sam, ada, agent, step, entry } = await setup();
  const refused = sam.select(BOARD, "board.presence.summon", {});
  await step();
  const answer = await refused;
  assert(answer.type === "refused");
  assertEquals(answer.code, "invalid");
  assertEquals(entry("Sam")?.bring, undefined);
  // A person's own raw bring (their window's) still goes out.
  ada.presence(BOARD, null, [], undefined, undefined, { everyone: true, sessions: [] });
  // An agent sending presence with a bring does not set one.
  agent.presence(BOARD, null, [], undefined, undefined, { everyone: true, sessions: [] });
  await step();
  assertEquals(entry("Ada")?.bring, { everyone: true, sessions: [] });
  assertEquals(entry("Agent")?.bring, undefined);
  server.close();
});

Deno.test("agent bring: an unknown board and a flood of summons are refused honestly", async () => {
  const { server, agent, step } = await setup();
  const elsewhere = agent.select("01JB8Q00000000000000000XYZ", "board.presence.summon", {});
  await step();
  const missing = await elsewhere;
  assert(missing.type === "refused");
  assertEquals(missing.code, "no_board");
  // A flood is refused by the writer's command budget or the bring limit, never accepted whole.
  const replies = Array.from(
    { length: 200 },
    () => agent.select(BOARD, "board.presence.summon", {}),
  );
  await step();
  const answers = await Promise.all(replies);
  const taken = answers.filter((answer) => answer.type === "selected");
  assertEquals(taken.length, 1);
  for (const answer of answers) {
    assert(answer.type === "selected" || answer.type === "refused");
    if (answer.type === "refused") assertEquals(answer.code, "rate_limited");
  }
  server.close();
});
