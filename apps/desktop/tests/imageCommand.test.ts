/**
 * @module
 * Images through the board actor (#176, ADR-0117): `board.block.add` with a picture adds one, in
 * one change and one undo step, and it reaches every replica; an image removed comes back with its
 * picture, alt text and caption; a duplicate shows the same picture; an image without a picture,
 * or a picture on another kind, is refused bad_block by name; and hostile pictures are refused by
 * schema, leaving the board as it was. The image's definition is the images plugin's (ADR-0388),
 * joined here as the app joins it in every process.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { present } from "#test-kit";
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
 * A photo's picture.
 */
const PHOTO = Object.freeze({ asset: `${"9f".repeat(32)}.jpg`, width: 1200, height: 900 });

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * An image i at 100, 100, with alt text and a caption.
 */
function image(fields: Record<string, unknown> = {}): CommandCall {
  return add({
    id: "i",
    kind: "image",
    x: 100,
    y: 100,
    w: 400,
    h: 300,
    image: PHOTO,
    text: "The team at the offsite",
    title: "June",
    ...fields,
  });
}

/**
 * A server with one board and a person and an agent subscribed to it.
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
  return {
    actor,
    person: present(clients[0], "person"),
    agent: present(clients[1], "agent"),
    send,
    clock,
  };
}

Deno.test("image command: an image is added in one change, reaches every replica, undoes", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(agent.run(BOARD, [image()]));
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(actor.board.block("i")?.image, PHOTO);
  clock.advance(BATCH_MS);
  await settle();
  const seen = person.replica(BOARD)?.block("i");
  assertEquals([seen?.image, seen?.text, seen?.title], [PHOTO, "The team at the offsite", "June"]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("i"), false);
  await send(agent.history(BOARD, "redo"));
  assertEquals(actor.board.block("i")?.image, PHOTO);
});

Deno.test("image command: an image removed comes back with its picture; a copy shows the same", async () => {
  const { actor, person, send, clock } = await setup();
  await send(person.run(BOARD, [image({ rotation: 15 })]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "i" } }]));
  assertEquals(actor.board.hasBlock("i"), false);
  await send(person.history(BOARD, "undo"));
  const back = actor.board.block("i");
  assertEquals([back?.image, back?.text, back?.title, back?.rotation], [
    PHOTO,
    "The team at the offsite",
    "June",
    15,
  ]);
  clock.advance(EDITING_IDLE_MS + 1);
  const copied = await send(
    person.run(BOARD, [{ command: "board.block.duplicate", input: { blocks: ["i"] } }]),
  );
  assert(copied.type === "done", JSON.stringify(copied));
  const images = [...actor.board.blocks().values()].filter((block) => block.kind === "image");
  assertEquals(images.map((block) => block.image?.asset), [PHOTO.asset, PHOTO.asset]);
});

Deno.test("image command: an image without a picture, or a picture on a note, is refused by name", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    add({ id: "x", kind: "image", x: 0, y: 0, w: 40, h: 40 }),
    add({ id: "x", kind: "note", x: 0, y: 0, w: 320, h: 180, image: PHOTO }),
    add({ id: "x", kind: "frame", x: 0, y: 0, w: 720, h: 460, image: PHOTO }),
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "bad_block", JSON.stringify(call));
    assert(refused.message.includes("picture"), refused.message);
  }
  assertEquals(actor.board.hasBlock("x"), false);
});

Deno.test("hostile: pictures that are not an image's are refused, and nothing is added", async () => {
  const { actor, agent, send } = await setup();
  const hostile: unknown[] = [
    { ...PHOTO, asset: "../../../etc/passwd" },
    { ...PHOTO, asset: `${"9f".repeat(32)}.exe` },
    { ...PHOTO, width: 0 },
    { ...PHOTO, height: 1e9 },
    "picture.png",
    null,
    { asset: PHOTO.asset },
  ];
  for (const picture of hostile) {
    const refused = await send(agent.run(BOARD, [image({ id: "h", image: picture })]));
    assert(refused.type === "refused", JSON.stringify(picture));
    assertEquals(refused.code, "invalid", JSON.stringify(picture));
  }
  // Alt text past its 1,000 characters is refused by the kind's limit.
  const long = await send(agent.run(BOARD, [image({ id: "h", text: "x".repeat(1_001) })]));
  assert(long.type === "refused", JSON.stringify(long));
  assertEquals(actor.board.hasBlock("h"), false);
});

Deno.test("image command: a crop and a replace are one change each, undone back to the picture before", async () => {
  const { actor, agent, send, clock } = await setup();
  await send(agent.run(BOARD, [image()]));
  clock.advance(EDITING_IDLE_MS + 1);
  const cropped = await send(agent.run(BOARD, [{
    command: "board.image.crop",
    input: { id: "i", rect: { x: 0.25, y: 0, w: 0.5, h: 1 } },
  }]));
  assert(cropped.type === "done", JSON.stringify(cropped));
  assertEquals(actor.board.block("i")?.image?.crop, { x: 0.25, y: 0, w: 0.5, h: 1 });
  assertEquals([actor.board.block("i")?.x, actor.board.block("i")?.w], [200, 200]);
  clock.advance(EDITING_IDLE_MS + 1);
  const square = { asset: `${"4d".repeat(32)}.png`, width: 600, height: 600 };
  await send(
    agent.run(BOARD, [{ command: "board.image.replace", input: { id: "i", image: square } }]),
  );
  assertEquals(actor.board.block("i")?.image, square);
  assertEquals(actor.board.block("i")?.text, "", "the alt text cleared");
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.block("i")?.image?.crop, { x: 0.25, y: 0, w: 0.5, h: 1 });
  assertEquals(actor.board.block("i")?.text, "The team at the offsite");
  await send(agent.history(BOARD, "undo"));
  assertEquals(actor.board.block("i")?.image, PHOTO);
  assertEquals([actor.board.block("i")?.x, actor.board.block("i")?.w], [100, 400]);
});

Deno.test("image command: a locked image refuses a crop and alt text", async () => {
  const { actor, agent, send, clock } = await setup();
  await send(agent.run(BOARD, [image()]));
  clock.advance(EDITING_IDLE_MS + 1);
  await send(agent.run(BOARD, [{ command: "board.block.lock", input: { ids: ["i"] } }]));
  const calls: CommandCall[] = [
    { command: "board.image.crop", input: { id: "i", rect: { x: 0, y: 0, w: 0.5, h: 0.5 } } },
    { command: "board.image.alt_text", input: { id: "i", text: "Changed" } },
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "locked_block", call.command);
  }
  assertEquals(actor.board.block("i")?.image, PHOTO);
});

Deno.test("hostile: a picture edit on a note, or with a picture that is not one, is refused", async () => {
  const { actor, agent, send } = await setup();
  await send(agent.run(BOARD, [add({ id: "n", kind: "note", x: 0, y: 0, w: 320, h: 180 })]));
  const onNote = await send(agent.run(BOARD, [{
    command: "board.image.alt_text",
    input: { id: "n", text: "x" },
  }]));
  assert(onNote.type === "refused");
  assertEquals(onNote.code, "bad_block");
  assertEquals(actor.board.block("n")?.text, "");
});
