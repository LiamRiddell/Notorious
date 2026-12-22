/**
 * @module
 * Connector labels through the board actor (#67, ADR-0176): `board.connector.label` adds a label
 * at the middle under the first free id, changes one field at a time, removes one with empty text,
 * each one change with one undo step; an undo leaves a label someone else changed since; a
 * connector or label that is gone is refused as missing and a hostile value by name, nothing half
 * written; two writers labeling one line at once both keep theirs on every replica; a removed
 * block's connector comes back with its labels on undo; and `board.connector.add` takes labels.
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
 * The call that sets one label on ab.
 */
function label(input: Record<string, unknown>): CommandCall {
  return { command: "board.connector.label", input: { id: "ab", ...input } };
}

/**
 * A connector's labels on a board, `[]` for none.
 */
function labelsOf(board: Board | undefined, id = "ab"): unknown {
  return board?.connector(id)?.labels ?? [];
}

Deno.test("connector label command: added at the middle under the first free id, one undo each", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [label({ text: "yes" })]));
  assertEquals(done.type, "done");
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }]);
  await send(person.run(BOARD, [label({ text: "no", position: 0.8, orientation: "aligned" })]));
  assertEquals(labelsOf(actor.board), [
    { id: "l1", text: "yes", position: 0.5 },
    { id: "l2", text: "no", position: 0.8, orientation: "aligned" },
  ]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(labelsOf(agent.replica(BOARD)), labelsOf(actor.board), "every replica agrees");
  // Each change is its own undo step.
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }]);
  await send(person.run(BOARD, [label({ label: "l1", position: 0.2 })]));
  await send(person.run(BOARD, [label({ label: "l1", text: "" })]));
  assertEquals(labelsOf(actor.board), []);
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.2 }]);
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }]);
});

Deno.test("connector label command: an undo leaves a label someone else changed since", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [label({ label: "x", text: "draft" })]));
  await send(agent.run(BOARD, [label({ label: "x", text: "final" })]));
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [{ id: "x", text: "final", position: 0.5 }]);
});

Deno.test("connector label command: two writers labeling one line at once both keep theirs", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const first = person.run(BOARD, [label({ label: "p", text: "from Sam", position: 0.25 })]);
  const second = agent.run(BOARD, [label({ label: "q", text: "from the agent", position: 0.75 })]);
  await send(first);
  await send(second);
  clock.advance(BATCH_MS);
  await settle();
  const expected = [
    { id: "p", text: "from Sam", position: 0.25 },
    { id: "q", text: "from the agent", position: 0.75 },
  ];
  assertEquals(labelsOf(actor.board), expected);
  assertEquals(labelsOf(person.replica(BOARD)), expected);
  assertEquals(labelsOf(agent.replica(BOARD)), expected);
});

Deno.test("connector label command: a removed block's connector comes back with its labels", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [label({ text: "yes", position: 0.3, orientation: "aligned" })]));
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "b" } }]));
  assertEquals(actor.board.hasConnector("ab"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [
    { id: "l1", text: "yes", position: 0.3, orientation: "aligned" },
  ]);
});

Deno.test("connector label command: board.connector.add takes labels", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [{
    command: "board.connector.add",
    input: { id: "ca", from: "c", to: "a", labels: [{ id: "k", text: "back", position: 0.1 }] },
  }]));
  assertEquals(done.type, "done");
  assertEquals(labelsOf(actor.board, "ca"), [{ id: "k", text: "back", position: 0.1 }]);
});

Deno.test("hostile: a label the board cannot take is refused by name, nothing half written", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [label({ label: "l1", text: "yes" })]));
  // Each refusal comes after an edit in the same command, which must not stay.
  const refused = async (call: CommandCall, code: string, why: string) => {
    const answer = await send(agent.run(BOARD, [label({ label: "l1", text: "changed" }), call]));
    assert(answer.type === "refused", why);
    assertEquals(answer.code, code, why);
  };
  const elsewhere = { command: "board.connector.label", input: { id: "nope", text: "x" } };
  await refused(elsewhere, "missing", "no connector");
  await refused(label({ label: "gone", text: "" }), "missing", "no label to remove");
  await refused(label({ label: "new" }), "invalid", "a new label without text");
  await refused(label({ text: "x".repeat(501) }), "invalid", "501 characters");
  await refused(label({ text: "a\uD800" }), "invalid", "a lone surrogate");
  for (const position of [-0.1, 1.5, "0.5", Number.NaN, Number.POSITIVE_INFINITY]) {
    await refused(label({ label: "l1", position }), "invalid", `position ${position}`);
  }
  for (const word of PROTOTYPE_WORDS) {
    await refused(label({ label: "l1", orientation: word }), "invalid", word);
  }
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }], "unchanged");
  // Twenty fill a line; a twenty-first is refused.
  for (let at = 2; at <= 20; at++) await send(agent.run(BOARD, [label({ text: `${at}` })]));
  const full = await send(agent.run(BOARD, [label({ text: "21" })]));
  assert(full.type === "refused");
  assertEquals(full.code, "invalid");
});

Deno.test("connector label command: a label dragged or turned keeps its place whatever the line type", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [label({ label: "a", text: "one", position: 0.3 })]));
  await send(person.run(BOARD, [label({ label: "b", text: "two", position: 0.9 })]));
  // A drag sets the place alone, from the start to the end of the line (#108).
  await send(person.run(BOARD, [label({ label: "a", position: 0 })]));
  await send(person.run(BOARD, [label({ label: "b", position: 1 })]));
  // Text direction turns every label in one run: one change, one undo step.
  await send(person.run(BOARD, [
    label({ label: "a", orientation: "aligned" }),
    label({ label: "b", orientation: "aligned" }),
  ]));
  const turned = [
    { id: "a", text: "one", position: 0, orientation: "aligned" },
    { id: "b", text: "two", position: 1, orientation: "aligned" },
  ];
  assertEquals(labelsOf(actor.board), turned);
  // A place is a share of the line, so a new line type keeps every label where it was.
  for (const shape of ["curved", "elbowed", "straight"]) {
    await send(person.run(BOARD, [{
      command: "board.connector.style",
      input: { ids: ["ab"], patch: { shape } },
    }]));
    assertEquals(labelsOf(actor.board), turned, shape);
  }
  for (let step = 0; step < 3; step++) await send(person.history(BOARD, "undo"));
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [
    { id: "a", text: "one", position: 0 },
    { id: "b", text: "two", position: 1 },
  ], "the turn undone in one step");
});

Deno.test("connector label command: size and color set, each default stored as none, one undo each", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [label({ label: "l1", text: "yes" })]));
  await send(person.run(BOARD, [label({ label: "l1", size: 24, color: "red" })]));
  assertEquals(labelsOf(actor.board), [
    { id: "l1", text: "yes", position: 0.5, size: 24, color: "red" },
  ]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(labelsOf(agent.replica(BOARD)), labelsOf(actor.board), "every replica agrees");
  await send(person.run(BOARD, [label({ label: "l1", size: 13, color: "auto" })]));
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }]);
  // Undo puts the size and color back, then takes them away again.
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [
    { id: "l1", text: "yes", position: 0.5, size: 24, color: "red" },
  ]);
  await send(person.history(BOARD, "undo"));
  assertEquals(labelsOf(actor.board), [{ id: "l1", text: "yes", position: 0.5 }]);
  // Refused by name: a size off the range or not whole by the command's check (invalid); none, or
  // a name that is no palette color's, by the board (bad_style).
  for (
    const [fields, code] of [
      [{ size: 97 }, "invalid"],
      [{ size: 12.5 }, "invalid"],
      [{ color: "none" }, "bad_style"],
      [{ color: "chartreuse" }, "bad_style"],
    ] as const
  ) {
    const answer = await send(agent.run(BOARD, [label({ label: "l1", ...fields })]));
    assert(answer.type === "refused", JSON.stringify(fields));
    assertEquals(answer.code, code, JSON.stringify(fields));
  }
});
