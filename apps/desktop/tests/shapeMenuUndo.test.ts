/**
 * @module
 * The shape's menu rows run through the board actor (#1895): Change shape and Reset size are one
 * change and one undo step each, and redo brings them back. The calls are the ones the rows run,
 * which `packages/plugin-shapes/tests/shapeMenu.test.ts` pins (`board.shape.switch` with the
 * shapes' ids and the outline, `board.block.original_size` with the ids); the menu's own order is
 * `apps/desktop/plugins/tests/shapeMenuComposed.test.ts`.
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
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Change shape's Rhombus row, on shape a.
 */
const CHANGE_TO_RHOMBUS: CommandCall = {
  command: "board.shape.switch",
  input: { ids: ["a"], shape: "rhombus" },
};

/**
 * Reset size's row, on shape a.
 */
const RESET_SIZE: CommandCall = { command: "board.block.original_size", input: { ids: ["a"] } };

/**
 * A server with one board and a person on it, holding shape a, 240 by 160.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  const hello = client.hello({ kind: "person", name: "Sam" });
  await settle();
  await hello;
  const subscribed = client.subscribe(BOARD);
  await settle();
  await subscribed;
  const person = present(client, "person");
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  const block = { id: "a", kind: "shape", x: 100, y: 100, w: 240, h: 160, text: "Plan" };
  await send(person.run(BOARD, [{ command: "board.block.add", input: { block } }]));
  return { actor, person, send };
}

/**
 * Shape a's outline and size on the board.
 */
function outlineAndSize(board: Board): unknown[] {
  const shape = board.block("a");
  return [shape?.style.shape, shape?.w, shape?.h];
}

Deno.test("shape menu rows: Change shape and Reset size are one undo step each", async () => {
  const { actor, person, send } = await setup();
  const switched = await send(person.run(BOARD, [CHANGE_TO_RHOMBUS]));
  assert(switched.type === "done" && switched.seq !== null, "a change");
  const reset = await send(person.run(BOARD, [RESET_SIZE]));
  assert(reset.type === "done" && reset.seq !== null, "a change");
  assertEquals(outlineAndSize(actor.board), ["rhombus", 120, 120]);
  // Each row is one step: one undo takes back the size, the next the outline.
  await send(person.history(BOARD, "undo"));
  assertEquals(outlineAndSize(actor.board), ["rhombus", 240, 160]);
  await send(person.history(BOARD, "undo"));
  assertEquals(outlineAndSize(actor.board), [undefined, 240, 160]);
  await send(person.history(BOARD, "redo"));
  assertEquals(outlineAndSize(actor.board), ["rhombus", 240, 160]);
  // Reset size on a shape at its default size already is no change and nothing to undo.
  await send(person.history(BOARD, "redo"));
  const again = await send(person.run(BOARD, [RESET_SIZE]));
  assert(again.type === "done");
  assertEquals(again.seq, null);
});

Deno.test("shape menu rows: hostile: an outline that is no outline is refused, nothing changes", async () => {
  const { actor, person, send } = await setup();
  for (const shape of ["__proto__", "<script>alert(1)</script>", "rhоmbus"]) {
    const refused = await send(
      person.run(BOARD, [{ ...CHANGE_TO_RHOMBUS, input: { ids: ["a"], shape } }]),
    );
    assertEquals(refused.type, "refused", shape);
  }
  assertEquals(outlineAndSize(actor.board), [undefined, 240, 160]);
});
