/**
 * @module
 * Floating emoji in presence (#984, ADR-0237), through the server. Ordinary: a person's emoji and
 * count reach everyone, and the board is not written. Boundary: the gap of FLOAT_GAP_MS keeps the
 * earlier emoji, exactly the gap passes, the same emoji and count again is no change. Hostile: an
 * agent's emoji never reaches anyone, a look-alike or a prototype name is refused before it
 * reaches the board and the connection stays, a clock that runs backwards opens nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { FLOAT_GAP_MS, type Floating, type Writer } from "@notorious/protocol";
import { CollaborationClient, CollaborationServer, inProcessPair } from "../module.ts";
import { gateFloating } from "../src/floatingGate.ts";
import { AT_ONCE, settle, SimulatedClock } from "./simulatedClock.ts";

/**
 * A string of the code points given, so a look-alike is written as numbers and no glyph.
 */
function codes(...points: number[]): string {
  return String.fromCodePoint(...points);
}

const BOARD = "01JB8Q00000000000000000BRD";
const CLAP: Floating = { emoji: "applause", count: 1 };
const FIRE: Floating = { emoji: "fire", count: 2 };

/**
 * A server with a person and an agent subscribed, each on its own connection.
 */
async function setup() {
  // The server runs on a simulated clock so the gap between emoji can be stepped exactly.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, scheduleWork: AT_ONCE });
  const board = Board.create();
  board.addBlock({ id: "n0", kind: "note", x: 0, y: 0, w: 10, h: 10 });
  board.commit();
  server.openBoard(BOARD, board);
  const writers: Writer[] = [{ kind: "person", name: "Sam" }, { kind: "agent", name: "Agent" }];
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
  const step = async (ms = 20) => {
    await settle();
    clock.advance(ms);
    await settle();
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const floatingOf = (name: string) =>
    agent.presenceOf(BOARD).find((entry) => entry.name === name)?.floating;
  return { server, board, person, agent, step, floatingOf, clock };
}

Deno.test("floating: a person's emoji and count reach everyone and the board is not written", async () => {
  const { server, board, person, step, floatingOf } = await setup();
  const before = JSON.stringify([...board.blocks()]);
  person.presence(
    BOARD,
    { x: 1, y: 2 },
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    CLAP,
  );
  await step();
  assertEquals(floatingOf("Sam"), CLAP);
  assertEquals(JSON.stringify([...board.blocks()]), before, "nothing is stored in the board");
  server.close();
});

Deno.test("floating: a change sooner than the gap keeps the earlier emoji, at the gap it passes", async () => {
  const { server, person, step, floatingOf } = await setup();
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, CLAP);
  await step();
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, FIRE);
  await step();
  assertEquals(floatingOf("Sam"), CLAP, "40 ms later: the earlier one stays");
  await step(FLOAT_GAP_MS);
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, FIRE);
  await step();
  assertEquals(floatingOf("Sam"), FIRE, "a gap later: the new one is taken");
  server.close();
});

Deno.test("floating: a selection command and a later presence keep or clear it as sent", async () => {
  const { server, person, step, floatingOf } = await setup();
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, CLAP);
  await step();
  person.presence(BOARD, { x: 5, y: 5 }, []);
  await step();
  assertEquals(floatingOf("Sam"), undefined, "presence without one takes it away");
  server.close();
});

Deno.test("floating: an agent's emoji never reaches anyone", async () => {
  const { server, agent, person, step } = await setup();
  agent.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, CLAP);
  await step();
  const seen = person.presenceOf(BOARD).find((entry) => entry.name === "Agent");
  assert(seen !== undefined);
  assertEquals(seen.floating, undefined);
  server.close();
});

Deno.test("gate: boundary and hostile arguments", () => {
  const first = gateFloating("person", undefined, CLAP, Number.NEGATIVE_INFINITY, 0);
  assertEquals(first, { floating: CLAP, floatedAt: 0 });
  assertEquals(gateFloating("person", CLAP, CLAP, 0, 1), { floating: CLAP, floatedAt: 0 });
  assertEquals(gateFloating("person", CLAP, FIRE, 0, FLOAT_GAP_MS - 1).floating, CLAP);
  assertEquals(gateFloating("person", CLAP, FIRE, 0, FLOAT_GAP_MS).floating, FIRE);
  assertEquals(gateFloating("person", CLAP, FIRE, 1_000, 500).floating, CLAP, "clock went back");
  assertEquals(gateFloating("person", CLAP, undefined, 0, 9_999).floating, undefined);
  assertEquals(gateFloating("agent", undefined, CLAP, 0, 9_999).floating, undefined);
  assertEquals(gateFloating("person", undefined, FIRE, 0, Number.NaN).floating, undefined);
});

Deno.test("floating: look-alikes and prototype words are refused and the connection stays", async () => {
  const { server, person, step, floatingOf } = await setup();
  // The client's own method only sends valid emoji, so the raw call is used to send bad ones.
  await expectPrototypeUntouched(async () => {
    for (
      const word of [
        ...PROTOTYPE_WORDS,
        codes(0x1F44D),
        codes(0x1F44D, 0x1F3FD),
        codes(0x1F44D, 0x200B),
        codes(0x430),
        "<b>",
      ]
    ) {
      // Each word is sent as an emoji name; the server must refuse it and keep the connection.
      const sent = Reflect.apply(Reflect.get(person, "presence"), person, [
        BOARD,
        null,
        [],
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { emoji: word, count: 1 },
      ]);
      void sent;
      await step();
    }
  });
  assertEquals(floatingOf("Sam"), undefined, "none of them reached the board");
  person.presence(BOARD, null, [], undefined, undefined, undefined, undefined, undefined, CLAP);
  await step(FLOAT_GAP_MS);
  assertEquals(floatingOf("Sam"), CLAP, "the connection still works");
  server.close();
});
