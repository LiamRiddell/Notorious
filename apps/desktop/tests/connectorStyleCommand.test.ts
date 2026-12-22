/**
 * @module
 * Connector styles through the board actor (ADR-0100): `board.connector.style` sets caps, line,
 * width, color and opacity on many connectors as one change and one undo step; null resets a
 * field; an undo leaves a field someone else changed since; `board.connector.reverse` swaps the
 * ends with their anchors and undoes by reversing again; a connector that is gone is refused as
 * missing and hostile values by name, nothing half written; two writers changing different fields
 * at once both keep their change on every replica; and a removed block's connector comes back
 * with its style on undo.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, three stickies a, b and c, and two
 * connectors: ab from a's right side to b's left side, and bc.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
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
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add("a", 0),
    add("b", 400),
    add("c", 800),
    {
      command: "board.connector.add",
      input: { id: "ab", from: "a", to: "b", fromAnchor: "right", toAnchor: "left" },
    },
    { command: "board.connector.add", input: { id: "bc", from: "b", to: "c" } },
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a sticky at x.
 */
function add(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 220, h: 220 } },
  };
}

/**
 * The call that styles connectors.
 */
function style(ids: readonly string[], patch: unknown): CommandCall {
  return { command: "board.connector.style", input: { ids, patch } };
}

/**
 * A connector's style on a board but its shape, which board.connector.add sets to elbowed: `{}`
 * for one that sets nothing else.
 */
function styleOf(board: Board | undefined, id: string): unknown {
  const { shape: _shape, ...rest } = board?.connector(id)?.style ?? {};
  return rest;
}

Deno.test("connector add command: a new line runs elbowed unless its style says", async () => {
  const { actor, person, send } = await setup();
  assertEquals(actor.board.connector("ab")?.style?.shape, "elbowed");
  await send(person.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "ca", from: "c", to: "a", style: { shape: "straight" } },
  }]));
  // Straight is stored as no shape, as every line from before shapes is.
  assertEquals(actor.board.connector("ca")?.style, undefined);
});

Deno.test("connector style command: one change for many, one undo, and every replica agrees", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const patch = { startCap: "stealth", endCap: "none", width: 4, color: "#ABC", opacity: 0.5 };
  const done = await send(person.run(BOARD, [style(["ab", "bc"], patch)]));
  assertEquals(done.type, "done");
  const expected = {
    startCap: "stealth",
    endCap: "none",
    width: 4,
    color: "#aabbcc",
    opacity: 0.5,
  };
  assertEquals(styleOf(actor.board, "ab"), expected, "a hex code in its one form");
  assertEquals(styleOf(actor.board, "bc"), expected);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(styleOf(agent.replica(BOARD), "ab"), expected);
  // One undo takes both back.
  await send(person.history(BOARD, "undo"));
  assertEquals([styleOf(actor.board, "ab"), styleOf(actor.board, "bc")], [{}, {}]);
  await send(person.history(BOARD, "redo"));
  assertEquals(styleOf(actor.board, "bc"), expected);
  // Null resets a field to its default.
  await send(person.run(BOARD, [style(["bc"], { width: null, color: "auto" })]));
  assertEquals(styleOf(actor.board, "bc"), {
    startCap: "stealth",
    endCap: "none",
    color: "auto",
    opacity: 0.5,
  });
});

Deno.test("connector style command: an undo leaves a field someone else changed since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [style(["ab"], { width: 8, color: "blue" })]));
  await send(agent.run(BOARD, [style(["ab"], { width: 12 })]));
  await send(person.history(BOARD, "undo"));
  // The agent's width stands; the person's color is kept with it, the edit being one.
  assertEquals((actor.board.connector("ab")?.style ?? {}).width, 12);
});

Deno.test("connector reverse command: the ends swap with their anchors, the caps stay", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [style(["ab"], { startCap: "none", endCap: "stealth" })]));
  const done = await send(person.run(BOARD, [{
    command: "board.connector.reverse",
    input: { ids: ["ab"] },
  }]));
  assertEquals(done.type, "done");
  const reversed = present(actor.board.connector("ab"), "the connector");
  assertEquals(
    [reversed.from, reversed.fromAnchor, reversed.to, reversed.toAnchor],
    ["b", "left", "a", "right"],
  );
  assertEquals(styleOf(actor.board, "ab"), { startCap: "none", endCap: "stealth" });
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.connector("ab")?.from, "b");
  await send(person.history(BOARD, "undo"));
  const back = present(actor.board.connector("ab"), "the connector");
  assertEquals([back.from, back.fromAnchor, back.to, back.toAnchor], ["a", "right", "b", "left"]);
});

Deno.test("connector style command: a removed block's connector comes back with its style", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [style(["ab"], { stroke: "dashed", width: 6, color: "red" })]));
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "b" } }]));
  assertEquals(actor.board.hasConnector("ab"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(styleOf(actor.board, "ab"), { stroke: "dashed", width: 6, color: "red" });
});

Deno.test("connector style command: two writers changing different fields both keep them", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const first = person.run(BOARD, [style(["ab"], { width: 6 })]);
  const second = agent.run(BOARD, [style(["ab"], { color: "green" })]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(styleOf(actor.board, "ab"), { width: 6, color: "green" });
  assertEquals(styleOf(agent.replica(BOARD), "ab"), { width: 6, color: "green" });
  assertEquals(styleOf(person.replica(BOARD), "ab"), { width: 6, color: "green" });
});

Deno.test("hostile: connector style refuses what is gone and bad values, half writing nothing", async () => {
  const { actor, agent, send } = await setup();
  const gone = await send(agent.run(BOARD, [style(["ab", "nope"], { width: 4 })]));
  assert(gone.type === "refused");
  assertEquals(gone.code, "missing");
  assertEquals(styleOf(actor.board, "ab"), {}, "nothing half written");
  const reverseGone = await send(agent.run(BOARD, [{
    command: "board.connector.reverse",
    input: { ids: ["nope"] },
  }]));
  assert(reverseGone.type === "refused");
  assertEquals(reverseGone.code, "missing");
  // What no schema takes is invalid.
  const invalid: unknown[] = [
    { width: 0 },
    { width: 25 },
    { width: Number.NaN },
    { width: Number.POSITIVE_INFINITY },
    { width: "4" },
    { opacity: 1.5 },
    { stroke: "wavy" },
    { endCap: "Stealth" },
    { endCap: "steałth" },
    { color: "red;}" },
    { color: "#ggg" },
    { color: "rgb(1,2,3)" },
    { color: "<script>" },
    { color: "x".repeat(10_000) },
    { extra: true },
    JSON.parse('{"__proto__":{"width":4}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ endCap: word })),
  ];
  for (const patch of invalid) {
    const refused = await send(agent.run(BOARD, [style(["ab"], patch)]));
    assert(refused.type === "refused", JSON.stringify(patch));
  }
  // A name in shape that is no color a line takes is refused by the board, by name.
  for (const color of ["none", "purple", "light_purple"]) {
    const refused = await send(agent.run(BOARD, [style(["ab"], { color })]));
    assert(refused.type === "refused", color);
    assertEquals(refused.code, "bad_style", color);
  }
  for (const ids of [[], ["ab", "ab"], PROTOTYPE_WORDS]) {
    const refused = await send(agent.run(BOARD, [style(ids, { width: 4 })]));
    assertEquals(refused.type, "refused", JSON.stringify(ids));
  }
  assertEquals(styleOf(actor.board, "ab"), {});
});

Deno.test("connector style command: flow is one change, one undo, reset by null and refused by name when unlisted (#514)", async () => {
  const { actor, person, agent, send } = await setup();
  const done = await send(person.run(BOARD, [style(["ab", "bc"], { flow: "forward" })]));
  assertEquals(done.type, "done");
  assertEquals(styleOf(actor.board, "ab"), { flow: "forward" });
  assertEquals(styleOf(actor.board, "bc"), { flow: "forward" });
  // One undo takes both back; a redo puts them forward again.
  await send(person.history(BOARD, "undo"));
  assertEquals([styleOf(actor.board, "ab"), styleOf(actor.board, "bc")], [{}, {}]);
  await send(person.history(BOARD, "redo"));
  assertEquals(styleOf(actor.board, "bc"), { flow: "forward" });
  // Backward, then null: a line from before flows.
  await send(person.run(BOARD, [style(["bc"], { flow: "backward" })]));
  assertEquals(styleOf(actor.board, "bc"), { flow: "backward" });
  await send(person.run(BOARD, [style(["bc"], { flow: null })]));
  assertEquals(styleOf(actor.board, "bc"), {});
  // A flow no build lists is refused, and nothing is written.
  const bad: unknown[] = [
    "Forward",
    "forward ",
    "fоrward",
    "",
    1,
    true,
    [],
    {},
    ...PROTOTYPE_WORDS,
  ];
  for (const flow of bad) {
    const refused = await send(agent.run(BOARD, [style(["ab"], { flow })]));
    assert(refused.type === "refused", JSON.stringify(flow));
  }
  assertEquals(styleOf(actor.board, "ab"), { flow: "forward" });
});
