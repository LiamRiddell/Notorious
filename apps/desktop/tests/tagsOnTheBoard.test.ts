/**
 * @module
 * Tags through the board actor (#231, ADR-0123): a person tags two stickies "Risk" in one change,
 * which adds the tag first; a read answers the board's tags with the blocks; an agent renames the
 * tag and both stickies carry the new name; undo puts a rename and a removal back; a sticky locked
 * in place refuses a tag; hostile names are refused and change nothing; raw edits naming a note or
 * a color off the palette are refused by name. The tag commands are the tags plugin's
 * (`@notorious/plugin-tags`), handed to the server as the app's board worker hands them (ADR-0364).
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board, a person and an agent subscribed, stickies a and b and a note n.
 */
async function setup() {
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
    add({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 }),
    add({ id: "b", kind: "sticky", x: 300, y: 0, w: 200, h: 200 }),
    add({ id: "n", kind: "note", x: 0, y: 400, w: 320, h: 180 }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * The names of the tags block `id` carries, as the board reads them.
 */
function names(board: Board | undefined, id: string): string[] {
  const tags = board?.tags() ?? [];
  return (board?.block(id)?.tags ?? []).map((tag) =>
    tags.find((one) => one.id === tag)?.name ?? ""
  );
}

Deno.test("tags: two stickies tagged in one change, renamed by an agent, read with the blocks", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const tagged = await send(person.run(BOARD, [{
    command: "board.block.tag",
    input: { ids: ["a", "b"], name: "Risk", color: "red" },
  }]));
  assert(tagged.type === "done" && tagged.seq !== null, JSON.stringify(tagged));
  assertEquals([names(actor.board, "a"), names(actor.board, "b")], [["Risk"], ["Risk"]]);
  clock.advance(EDITING_IDLE_MS + 1);
  const renamed = await send(agent.run(BOARD, [{
    command: "board.tag.rename",
    input: { name: "risk", to: "Hazard" },
  }]));
  assert(renamed.type === "done");
  assertEquals([names(actor.board, "a"), names(actor.board, "b")], [["Hazard"], ["Hazard"]]);
  const read = await send(agent.read(BOARD, ["a"]));
  assert(read.type === "blocks");
  assertEquals(read.tags?.map((tag) => [tag.name, tag.color]), [["Hazard", "red"]]);
  assertEquals(read.blocks[0]?.tags, read.tags?.map((tag) => tag.id));
});

Deno.test("tags: undo puts a rename and a removal back, one step each", async () => {
  const { actor, person, send } = await setup();
  await send(
    person.run(BOARD, [{ command: "board.block.tag", input: { ids: ["a"], name: "Risk" } }]),
  );
  await send(
    person.run(BOARD, [{ command: "board.tag.rename", input: { name: "Risk", to: "Hazard" } }]),
  );
  await send(person.run(BOARD, [{ command: "board.tag.remove", input: { name: "Hazard" } }]));
  assertEquals(names(actor.board, "a"), []);
  await send(person.history(BOARD, "undo"));
  assertEquals(names(actor.board, "a"), ["Hazard"], "the removal undone");
  await send(person.history(BOARD, "undo"));
  assertEquals(names(actor.board, "a"), ["Risk"], "the rename undone");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board?.tags(), [], "the tagging undone, the tag with it");
});

Deno.test("tags: a sticky locked in place refuses a tag; a note and odd edits are refused", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const locked = await send(agent.run(BOARD, [{
    command: "board.block.tag",
    input: { ids: ["a"], name: "Risk" },
  }]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked_block");
  assertEquals(actor.board?.tags(), [], "refused whole, the new tag too");
  // Raw edits: a note takes no tags, and a color off the palette is no tag's.
  await send(person.run(BOARD, [{ command: "board.tag.create", input: { name: "Risk" } }]));
  const tag = present(actor.board?.tags()[0], "the tag");
  const note = await send(
    agent.command(BOARD, [{ action: "blockTag", id: "n", tag: tag.id, on: true }]),
  );
  assert(note.type === "refused" && note.code === "bad_block", JSON.stringify(note));
  const color = await send(agent.command(BOARD, [{
    action: "tag",
    tag: { id: "t9", name: "Odd", color: "chartreuse" },
  }]));
  assert(color.type === "refused" && color.code === "bad_style", JSON.stringify(color));
});

Deno.test("hostile: names that read as another, hidden characters and prototype words", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [{ command: "board.tag.create", input: { name: "Risk" } }]));
  for (const name of ["RISK", "Rіsk", "Ｒｉｓｋ"]) {
    const refused = await send(
      agent.run(BOARD, [{ command: "board.tag.create", input: { name } }]),
    );
    assert(refused.type === "refused" && refused.code === "exists", name);
  }
  for (const name of ["", "Ri​sk", "‮ksiR", "x".repeat(61), "x".repeat(10 * 1024 * 1024)]) {
    const refused = await send(
      agent.run(BOARD, [{ command: "board.tag.create", input: { name } }]),
    );
    assert(refused.type === "refused", JSON.stringify(name.slice(0, 20)));
  }
  for (const word of PROTOTYPE_WORDS) {
    const done = await send(
      agent.run(BOARD, [{ command: "board.block.tag", input: { ids: ["b"], name: word } }]),
    );
    if (actor.board?.block("b")?.tags?.length === 8) break;
    assert(done.type === "done", word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "name"), false);
  assertEquals(actor.board?.tags().some((tag) => tag.name === "Risk"), true);
});
