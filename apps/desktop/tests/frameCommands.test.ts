/**
 * @module
 * Frame formats through the board actor (ADR-0090): `board.frame.preset` sets a frame's preset
 * and resizes it from its top left corner, `board.frame.hide`, `.show` and `.clip` set its flags,
 * each one change and one undo step; a free resize of a preset frame makes it custom in the same
 * change, and its undo puts the preset back; hidden content is still read by agents; a frame
 * locked in place refuses every option; a block that is not a frame is refused with bad_block;
 * and hostile inputs are refused by schema, leaving the board as it was. `board.frame.wrap` (#74)
 * frames blocks as one change that one undo takes back, and a block locked in place or held by
 * someone else refuses it whole. `board.frame.unwrap` (#142) removes frames keeping what they
 * hold. The frame commands are the frames plugin's (`@notorious/plugin-frames`), handed to the
 * server as the app's board worker hands them (ADR-0387); the options a frame stores, and
 * removing a frame with `board.block.remove`, are the core's
 * (`packages/collaboration-server/tests/frameRemoval.test.ts`).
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
 * A server with one board, a person and an agent subscribed, a frame f at 100, 200 holding a
 * sticky s, and a note n.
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
    add({ id: "f", kind: "frame", x: 100, y: 200, w: 720, h: 460 }),
    add({ id: "s", kind: "sticky", x: 150, y: 250, w: 220, h: 200, parent: "f" }),
    add({ id: "n", kind: "note", x: 2000, y: 0, w: 320, h: 180 }),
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
 * Frame f's format and size as the board reads them.
 */
function format(board: Board | undefined): unknown[] {
  const frame = board?.block("f");
  return [frame?.preset, frame?.contentHidden, frame?.clip, frame?.x, frame?.y, frame?.w, frame?.h];
}

Deno.test("frame commands: a preset resizes from the top left, one change, one undo", async () => {
  const { actor, person, agent, send, clock } = await setup();
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
  const done = await send(person.run(BOARD, [{
    command: "board.frame.preset",
    input: { id: "f", preset: "a4" },
  }]));
  assertEquals(done.type, "done");
  assertEquals(format(actor.board), ["a4", false, false, 100, 200, 794, 1123]);
  // What the frame holds keeps its place and size.
  const sticky = actor.board.block("s");
  assertEquals([sticky?.x, sticky?.y, sticky?.w, sticky?.h, sticky?.parent], [
    150,
    250,
    220,
    200,
    "f",
  ]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(format(agent.replica(BOARD)), ["a4", false, false, 100, 200, 794, 1123]);
  await send(person.history(BOARD, "undo"));
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
  await send(person.history(BOARD, "redo"));
  assertEquals(format(actor.board), ["a4", false, false, 100, 200, 794, 1123]);
  // Custom keeps the frame's size.
  await send(person.run(BOARD, [{
    command: "board.frame.preset",
    input: { id: "f", preset: "custom" },
  }]));
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 794, 1123]);
});

Deno.test("frame commands: a free resize makes a preset frame custom; its undo puts it back", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [{
    command: "board.frame.preset",
    input: { id: "f", preset: "ratio_16_9" },
  }]));
  // Keeping the ratio, as Shift does, keeps the preset.
  await send(person.run(BOARD, [{
    command: "board.block.resize",
    input: { id: "f", w: 640, h: 360 },
  }]));
  assertEquals(actor.board.block("f")?.preset, "ratio_16_9");
  await send(person.run(BOARD, [{
    command: "board.block.resize",
    input: { id: "f", w: 640, h: 500 },
  }]));
  assertEquals(actor.board.block("f")?.preset, "custom");
  await send(person.history(BOARD, "undo"));
  assertEquals(format(actor.board), ["ratio_16_9", false, false, 100, 200, 640, 360]);
});

Deno.test("frame commands: hide, show and clip, each one undo step; agents still read hidden content", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.frame.hide", input: { ids: ["f"] } }]));
  assertEquals(format(actor.board).slice(0, 3), ["custom", true, false]);
  // Hiding is not access control: the agent reads the hidden sticky and its frame says hidden.
  const read = await send(agent.read(BOARD, ["f", "s"]));
  assert(read.type === "blocks");
  assertEquals(read.blocks.map((block) => [block.id, block.contentHidden]), [
    ["f", true],
    ["s", undefined],
  ]);
  // Hiding a hidden frame changes nothing.
  const again = await send(
    person.run(BOARD, [{ command: "board.frame.hide", input: { ids: ["f"] } }]),
  );
  assert(again.type === "done");
  assertEquals(again.seq, null);
  // The person's edit holds the frame for a moment; the agent waits until it is let go.
  clock.advance(EDITING_IDLE_MS + 1);
  await send(
    agent.run(BOARD, [{ command: "board.frame.clip", input: { ids: ["f"], clip: true } }]),
  );
  assertEquals(format(actor.board).slice(0, 3), ["custom", true, true]);
  await send(agent.run(BOARD, [{ command: "board.frame.show", input: { ids: ["f"] } }]));
  assertEquals(format(actor.board).slice(0, 3), ["custom", false, true]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(format(actor.board).slice(0, 3), ["custom", true, true]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(format(actor.board).slice(0, 3), ["custom", true, false]);
});

Deno.test("frame commands: removing a frame and undoing brings back its format", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [
    { command: "board.frame.preset", input: { id: "f", preset: "mobile" } },
    { command: "board.frame.hide", input: { ids: ["f"] } },
    { command: "board.frame.clip", input: { ids: ["f"], clip: true } },
  ]));
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "f" } }]));
  assertEquals(actor.board.hasBlock("f"), false);
  await send(person.history(BOARD, "undo"));
  assertEquals(format(actor.board), ["mobile", true, true, 100, 200, 390, 844]);
});

Deno.test("hostile: frame options on a block that is not a frame are refused bad_block", async () => {
  const { actor, agent, send } = await setup();
  const calls: CommandCall[] = [
    { command: "board.frame.preset", input: { id: "n", preset: "a4" } },
    { command: "board.frame.hide", input: { ids: ["n"] } },
    { command: "board.frame.clip", input: { ids: ["s"], clip: true } },
    add({ id: "x", kind: "note", x: 0, y: 0, w: 320, h: 180, preset: "a4" }),
    add({ id: "x", kind: "sticky", x: 0, y: 0, w: 220, h: 200, contentHidden: true }),
    add({ id: "x", kind: "shape", x: 0, y: 0, w: 200, h: 200, clip: false }),
  ];
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "bad_block", JSON.stringify(call));
  }
  // Missing is missing; a hidden frame added whole is fine.
  const gone = await send(
    agent.run(BOARD, [{ command: "board.frame.hide", input: { ids: ["gone"] } }]),
  );
  assert(gone.type === "refused");
  assertEquals(gone.code, "missing");
  assertEquals(actor.board.hasBlock("x"), false);
  assertEquals(actor.board.block("n")?.preset, undefined);
});

Deno.test("hostile: preset look-alikes, flags as text and prototype words are refused by schema", async () => {
  const { actor, agent, send } = await setup();
  // Every preset that is none, every flag that is not true or false, and inputs out of shape.
  const presets: unknown[] = ["A4", "a4 ", " a4", "а4", "16:9", "ratio-16-9", "", 4, null, {
    preset: "a4",
  }, ...PROTOTYPE_WORDS];
  const calls: CommandCall[] = [
    ...presets.map((preset) => ({ command: "board.frame.preset", input: { id: "f", preset } })),
    ...["true", 1, null, "false"].map((clip) => ({
      command: "board.frame.clip",
      input: { ids: ["f"], clip },
    })),
    ...["true", 1].map((contentHidden) =>
      add({ id: "x", kind: "frame", x: 0, y: 0, w: 720, h: 460, contentHidden })
    ),
    { command: "board.frame.hide", input: { ids: [] } },
    { command: "board.frame.hide", input: { ids: ["f", "f"] } },
    { command: "board.frame.hide", input: { ids: ["f"], extra: true } },
    {
      command: "board.frame.preset",
      input: JSON.parse('{"id":"f","preset":"a4","__proto__":{"preset":"desktop"}}'),
    },
  ];
  // Each is refused by the command's schema, and the frame is as it was.
  for (const call of calls) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, "invalid", JSON.stringify(call));
  }
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
  assertEquals(Object.hasOwn(Object.prototype, "preset"), false);
});

Deno.test("frame commands: a frame locked in place refuses every option, naming who locked it", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["f"] } }]));
  for (
    const call of [
      { command: "board.frame.preset", input: { id: "f", preset: "a4" } },
      { command: "board.frame.hide", input: { ids: ["f"] } },
      { command: "board.frame.clip", input: { ids: ["f"], clip: true } },
    ]
  ) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", call.command);
    assertEquals(refused.code, "locked", call.command);
    assert(refused.message.includes("Sam"), refused.message);
  }
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
});

Deno.test("frame wrap: one change frames the blocks, and one undo takes the frame away", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [
    add({ id: "a", kind: "sticky", x: 3000, y: 0, w: 220, h: 200 }),
    add({ id: "b", kind: "sticky", x: 3300, y: 100, w: 220, h: 200 }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  // One command frames both, 40 units out, named one past the highest "Frame N".
  const done = await send(person.run(BOARD, [{
    command: "board.frame.wrap",
    input: { ids: ["a", "b"], id: "w" },
  }]));
  assert(done.type === "done");
  assertEquals(done.created, ["w"]);
  const frame = actor.board.block("w");
  assertEquals([frame?.x, frame?.y, frame?.w, frame?.h, frame?.title], [
    2960,
    -40,
    600,
    380,
    "Frame 1",
  ]);
  assertEquals([actor.board.block("a")?.parent, actor.board.block("b")?.parent], ["w", "w"]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(agent.replica(BOARD)?.block("a")?.parent, "w");
  // One undo takes the frame away and puts both back on the board.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.hasBlock("w"), false);
  assertEquals([actor.board.block("a")?.parent, actor.board.block("b")?.parent], [null, null]);
});

Deno.test("frame wrap: a block locked in place, or held by someone else, refuses it whole", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["n"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const locked = await send(agent.run(BOARD, [{
    command: "board.frame.wrap",
    input: { ids: ["n", "f"], id: "w" },
  }]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked_block");
  assert(locked.message.includes("Sam"), locked.message);
  // Someone holding a block refuses it too, naming them.
  await send(person.lock(BOARD, ["f"]));
  const held = await send(agent.run(BOARD, [{
    command: "board.frame.wrap",
    input: { ids: ["f"], id: "w" },
  }]));
  assert(held.type === "refused");
  assertEquals(actor.board.hasBlock("w"), false);
  assertEquals(actor.board.block("s")?.parent, "f");
});

Deno.test("frame fit: one change fits a frame to what it holds, and one undo puts it back", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [
    add({ id: "t", kind: "sticky", x: 500, y: 300.5, w: 220, h: 200, parent: "f" }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  // The frame preset as A4 becomes custom: the fit changes its proportions.
  await send(person.run(BOARD, [{
    command: "board.frame.preset",
    input: { id: "f", preset: "a4" },
  }]));
  const done = await send(person.run(BOARD, [{
    command: "board.frame.fit",
    input: { ids: ["f"] },
  }]));
  assert(done.type === "done");
  // s spans 150 to 370 by 250 to 450, t 500 to 720 by 300.5 to 500.5: 40 out, rounded out.
  assertEquals(format(actor.board), ["custom", false, false, 110, 210, 650, 331]);
  const sticky = actor.board.block("s");
  assertEquals([sticky?.x, sticky?.y, sticky?.parent], [150, 250, "f"], "the children stay");
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(format(agent.replica(BOARD)), ["custom", false, false, 110, 210, 650, 331]);
  await send(person.history(BOARD, "undo"));
  assertEquals(format(actor.board), ["a4", false, false, 100, 200, 794, 1123]);
  // Fitting again once it fits changes nothing.
  await send(person.history(BOARD, "redo"));
  const again = await send(person.run(BOARD, [{
    command: "board.frame.fit",
    input: { ids: ["f"] },
  }]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("frame fit: an empty frame is left as it is; a block that is no frame is refused", async () => {
  const { actor, agent, send } = await setup();
  // An agent adds an empty frame and fits it: nothing changes.
  await send(agent.run(BOARD, [add({ id: "e", kind: "frame", x: 0, y: 3000, w: 400, h: 300 })]));
  const empty = await send(
    agent.run(BOARD, [{ command: "board.frame.fit", input: { ids: ["e"] } }]),
  );
  assert(empty.type === "done");
  assertEquals(empty.seq, null);
  const emptyFrame = actor.board.block("e");
  assertEquals([emptyFrame?.x, emptyFrame?.y, emptyFrame?.w, emptyFrame?.h], [0, 3000, 400, 300]);
  // Each input below is refused whole with its code, and frame f is as it was.
  for (
    const [ids, code] of [
      [["n"], "bad_block"],
      [["f", "s"], "bad_block"],
      [["gone"], "missing"],
      [[], "invalid"],
      [["f", "f"], "invalid"],
      [["__proto__"], "missing"],
      ["f", "invalid"],
    ] as const
  ) {
    const refused = await send(agent.run(BOARD, [{ command: "board.frame.fit", input: { ids } }]));
    assert(refused.type === "refused", JSON.stringify(ids));
    assertEquals(refused.code, code, JSON.stringify(ids));
  }
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
});

Deno.test("frame fit: a frame locked in place refuses it, naming who locked it", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["f"] } }]));
  const refused = await send(
    agent.run(BOARD, [{ command: "board.frame.fit", input: { ids: ["f"] } }]),
  );
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(format(actor.board), ["custom", false, false, 100, 200, 720, 460]);
});
