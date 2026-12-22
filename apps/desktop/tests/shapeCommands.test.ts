/**
 * @module
 * Shapes through the board actor (#49, ADR-0082): a shape added with its outline and text, and
 * its outline changed, reaches every replica the same and one undo puts it back; a copy and a paste
 * carry it; and the actor refuses by name, never a crash: `invalid` for an outline that is not
 * one, which the protocol checks, `bad_style` for one on a kind that takes none, `too_large` for
 * text past a shape's 6,000 characters, and `invalid` for a block put inside a shape.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, SHAPE_TYPES } from "@notorious/model";
import { shapeTypeOf } from "@notorious/plugin-shapes/model";
import { copyAnswer } from "@notorious/commands";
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

const HOME = "01JB8Q00000000000000000HME";
const FLOW = "01JB8Q00000000000000000FWS";

/**
 * A server with the Home and Flow boards, and a person and an agent following both.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const home = server.openBoard(HOME, Board.create());
  const flow = server.openBoard(FLOW, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    for (const board of [HOME, FLOW]) {
      const subscribed = client.subscribe(board);
      await settle();
      await subscribed;
    }
    clients.push(client);
  }
  // Lets every batch of changes reach every replica.
  const flush = async () => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
  };
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await flush();
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  return { home, flow, person, agent, send, flush, clock };
}

/**
 * The call that adds shape `id` with the style and text given.
 */
function addShape(id: string, style: unknown, text = ""): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "shape", x: 0, y: 0, w: 200, h: 200, text, style } },
  };
}

Deno.test("shape actor: a shape is added and reshaped the same on every replica", async () => {
  const { home, person, agent, send, flush, clock } = await setup();
  const added = await send(person.run(HOME, [addShape("s1", { shape: "rhombus" }, "Decide")]));
  assertEquals(added.type, "done");
  await flush();
  const seen = agent.replica(HOME)?.block("s1");
  assertEquals([seen?.kind, seen?.text, seen?.style], ["shape", "Decide", { shape: "rhombus" }]);
  clock.advance(EDITING_IDLE_MS + 1);
  const styled = await send(agent.run(HOME, [{
    command: "board.block.style",
    input: { ids: ["s1"], patch: { shape: "circle" } },
  }]));
  assertEquals(styled.type, "done");
  assertEquals(home.board.block("s1")?.style, { shape: "circle" });
  // The agent's own undo puts the rhombus back, on every replica.
  await send(agent.history(HOME, "undo"));
  await flush();
  const back = person.replica(HOME)?.block("s1");
  assertEquals(back === undefined ? undefined : shapeTypeOf(back), "rhombus");
});

Deno.test("shape actor: an outline that is no outline is invalid, and one on a note is bad_style", async () => {
  const { home, person, send } = await setup();
  await send(person.run(HOME, [addShape("s1", { shape: "star" })]));
  await expectPrototypeUntouched(async () => {
    for (const shape of [...PROTOTYPE_WORDS, "rесtangle", "Star", "x".repeat(10_000)]) {
      const reply = await send(person.run(HOME, [{
        command: "board.block.style",
        input: { ids: ["s1"], patch: { shape } },
      }]));
      assert(reply.type === "refused", shape.slice(0, 20));
      assertEquals(reply.code, "invalid", shape.slice(0, 20));
    }
  });
  // An outline a note does not take is the kind's refusal, naming the field.
  await send(person.run(HOME, [{
    command: "board.block.add",
    input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 160, h: 40 } },
  }]));
  const onNote = await send(person.command(HOME, [{
    action: "style",
    id: "n1",
    style: { shape: "circle" },
  }]));
  assert(onNote.type === "refused");
  assertEquals(onNote.code, "bad_style");
  assert(onNote.message.includes("a note has no style field shape"), onNote.message);
  assertEquals(home.board.block("s1")?.style, { shape: "star" });
});

Deno.test("shape actor: a shape's text stops at 6,000 characters, by name", async () => {
  const { home, person, send } = await setup();
  const full = await send(person.run(HOME, [addShape("s1", {}, "a".repeat(6000))]));
  assertEquals(full.type, "done");
  const over = await send(person.run(HOME, [addShape("s2", {}, "a".repeat(6001))]));
  assert(over.type === "refused");
  assertEquals(over.code, "too_large");
  assert(over.message.includes("a shape's text must be at most 6000 characters"), over.message);
  const insert = await send(
    person.command(HOME, [{ action: "insert", id: "s1", at: 0, text: "b" }]),
  );
  assert(insert.type === "refused");
  assertEquals(insert.code, "too_large");
  assertEquals(home.board.block("s1")?.text.length, 6000);
  assertEquals(home.board.block("s2"), undefined);
});

Deno.test("shape actor: a block cannot go inside a shape", async () => {
  const { home, person, send } = await setup();
  await send(person.run(HOME, [addShape("s1", {})]));
  const inside = await send(person.run(HOME, [{
    command: "board.block.add",
    input: { block: { id: "n1", kind: "note", x: 10, y: 10, w: 160, h: 40, parent: "s1" } },
  }]));
  assert(inside.type === "refused");
  assertEquals(inside.code, "invalid");
  assertEquals(home.board.block("n1"), undefined);
});

Deno.test("shape actor: a copy and a paste carry the outline and the text", async () => {
  const { flow, person, agent, send } = await setup();
  await send(person.run(HOME, [addShape("s1", { shape: "can", fill: "blue" }, "Orders")]));
  const reply = await send(agent.read(HOME, ["s1"], true));
  assert(reply.type === "blocks");
  const answer = copyAnswer(["s1"], reply);
  assert(answer.ok);
  const fragment = JSON.parse(JSON.stringify(answer.value["fragment"]));
  const pasted = await send(
    agent.run(FLOW, [{ command: "board.blocks.paste", input: { fragment } }]),
  );
  assert(pasted.type === "done");
  const copies = [...flow.board.blocks().values()];
  assertEquals(copies.map((block) => [block.kind, block.text, block.style]), [
    ["shape", "Orders", { shape: "can", fill: "blue" }],
  ]);
});

Deno.test("shape actor: an agent adds every BPMN symbol, and a near name is refused (#1251)", async () => {
  const { home, person, agent, send, flush } = await setup();
  const bpmn = SHAPE_TYPES.filter((shape) => shape.startsWith("bpmn_"));
  assertEquals(bpmn.length, 50);
  const calls = bpmn.map((shape, index) => addShape(`b${index}`, { shape }, shape));
  const added = await send(agent.run(HOME, calls));
  assertEquals(added.type, "done");
  await flush();
  const seen = bpmn.map((_, index) => person.replica(HOME)?.block(`b${index}`));
  assertEquals(seen.map((block) => block === undefined ? undefined : shapeTypeOf(block)), bpmn);
  // A name close to one, in another case, with a look-alike letter or a trigger BPMN does not
  // give that event, is refused by name and adds nothing.
  for (const shape of ["bpmn_task_User", "bpmn_tаsk_user", "bpmn_end_event_timer"]) {
    const reply = await send(agent.run(HOME, [addShape("x1", { shape })]));
    assert(reply.type === "refused", shape);
    assertEquals(reply.code, "invalid", shape);
  }
  assertEquals(home.board.block("x1"), undefined);
});
