/**
 * @module
 * `board.shape.switch` through the board actor (#114): two shapes switch outline in one change
 * and one undo step, keeping their text, size, place, rotation, frame, other style fields and connectors,
 * and every replica agrees; a field the new outline does not draw is kept, so switching back
 * draws it again; a switch to the outline a shape has is no change; a shape someone else holds,
 * or one locked in place, refuses the whole switch; a block that is not a shape is refused with
 * bad_block.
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
 * A server with one board, a person and an agent subscribed, a frame f holding a rectangle a with
 * round corners and text, a star b on the board, a sticky n, and a connector from a to b.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  // A person and an agent, each connected and subscribed before anything is sent.
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Research agent"]) {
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
  // The board the tests switch on, then idle, so the person holds nothing the agent needs.
  await send(person.run(BOARD, [
    add({ id: "f", kind: "frame", x: 0, y: 0, w: 900, h: 600 }),
    add({
      id: "a",
      kind: "shape",
      x: 100,
      y: 100,
      w: 240,
      h: 160,
      parent: "f",
      text: "Plan",
      rotation: 30,
      style: { cornerRadius: 30, fill: "light_blue", borderStyle: "dashed" },
    }),
    add({ id: "b", kind: "shape", x: 1200, y: 600, w: 200, h: 200, style: { shape: "star" } }),
    add({ id: "n", kind: "sticky", x: 2000, y: 0, w: 220, h: 200 }),
    { command: "board.connector.add", input: { id: "c", from: "a", to: "b", label: "next" } },
  ]));
  const idle = () => clock.advance(EDITING_IDLE_MS + 1);
  idle();
  return { actor, person, agent, send, clock, idle };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that switches `ids` to `shape`.
 */
function switchTo(ids: readonly string[], shape: string): CommandCall {
  return { command: "board.shape.switch", input: { ids, shape } };
}

/**
 * What a switch must keep of shape a and the connector, as the board reads them.
 */
function kept(board: Board | undefined): unknown[] {
  const shape = board?.block("a");
  const line = board?.connector("c");
  return [
    shape?.x,
    shape?.y,
    shape?.w,
    shape?.h,
    shape?.rotation,
    shape?.parent,
    shape?.text,
    shape?.style.fill,
    shape?.style.borderStyle,
    shape?.style.cornerRadius,
    line?.from,
    line?.to,
    line?.label,
  ];
}

/**
 * The outlines of a and b.
 */
function outlines(board: Board | undefined): unknown[] {
  return [board?.block("a")?.style.shape, board?.block("b")?.style.shape];
}

const KEPT = [100, 100, 240, 160, 30, "f", "Plan", "light_blue", "dashed", 30, "a", "b", "next"];

Deno.test("shape switch: two shapes in one change and one undo, keeping all else", async () => {
  const { actor, person, agent, send, clock } = await setup();
  const done = await send(person.run(BOARD, [switchTo(["a", "b"], "circle")]));
  assert(done.type === "done");
  assert(done.seq !== null, "a change");
  assertEquals(outlines(actor.board), ["circle", "circle"]);
  assertEquals(kept(actor.board), KEPT);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(outlines(agent.replica(BOARD)), ["circle", "circle"]);
  assertEquals(kept(agent.replica(BOARD)), KEPT);
  await send(person.history(BOARD, "undo"));
  assertEquals(outlines(actor.board), [undefined, "star"]);
  assertEquals(kept(actor.board), KEPT);
  await send(person.history(BOARD, "redo"));
  assertEquals(outlines(actor.board), ["circle", "circle"]);
});

Deno.test("shape switch: a field the oval does not draw is kept, so switching back restores it", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [switchTo(["a"], "circle")]));
  await send(person.run(BOARD, [switchTo(["a"], "round_rectangle")]));
  assertEquals(actor.board.block("a")?.style.cornerRadius, 30);
  // The same outline again is no change and nothing to undo.
  const again = await send(person.run(BOARD, [switchTo(["a"], "round_rectangle")]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("shape switch: a shape someone else holds refuses the whole switch, naming them", async () => {
  const { actor, person, agent, send } = await setup();
  assertEquals((await send(agent.lock(BOARD, ["b"]))).type, "done");
  const refused = await send(person.run(BOARD, [switchTo(["a", "b"], "hexagon")]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked");
  assertEquals(refused.locks.map((held) => held.holder.name), ["Research agent"]);
  assertEquals(outlines(actor.board), [undefined, "star"]);
  assertEquals((await send(agent.unlock(BOARD, ["b"]))).type, "done");
  assertEquals((await send(person.run(BOARD, [switchTo(["a", "b"], "hexagon")]))).type, "done");
  assertEquals(outlines(actor.board), ["hexagon", "hexagon"]);
});

Deno.test("shape switch: a shape locked in place refuses it; a sticky is bad_block", async () => {
  const { actor, person, agent, send, idle } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  idle();
  const locked = await send(agent.run(BOARD, [switchTo(["a", "b"], "cloud")]));
  assert(locked.type === "refused");
  assertEquals(locked.code, "locked_block");
  assertEquals(outlines(actor.board), [undefined, "star"]);
  const sticky = await send(agent.run(BOARD, [switchTo(["b", "n"], "cloud")]));
  assert(sticky.type === "refused");
  assertEquals(sticky.code, "bad_block");
  const frame = await send(agent.run(BOARD, [switchTo(["f"], "cloud")]));
  assert(frame.type === "refused");
  assertEquals(frame.code, "bad_block");
  assertEquals(outlines(actor.board), [undefined, "star"]);
});
