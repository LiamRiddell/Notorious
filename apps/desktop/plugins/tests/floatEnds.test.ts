/**
 * @module
 * Floating ends (#523, ADR-0208): `board.connector.float` turns every pinned end (a side's middle
 * or an exact point) into an `auto` end on the same block, both ends or the one named, as one
 * change; free ends and ends that already float stay; a connector not there refuses the whole
 * change before anything moves; and once floating, the end leaves its block where the line
 * toward the other end crosses the outline, following the blocks as they move.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { connectorPath } from "@notorious/model/blocks";
import type { BoardOperation } from "@notorious/protocol";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { CONNECTORS_COMMANDS, floats, pinnedEnd } from "@notorious/plugin-connectors/commands";

const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * A board with blocks a (left) and b (right), and connectors: `pinned` from a's right to b's
 * left, `half` from a's top to b floating, `floating` floating both ends, and `free` from a's
 * bottom to a point.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 200, h: 100 });
  made.addBlock({ id: "b", kind: "note", x: 600, y: 300, w: 200, h: 100 });
  made.addConnector("pinned", "a", "b", "", undefined, { fromAnchor: "right", toAnchor: "left" });
  made.addConnector("half", "a", "b", "", undefined, { fromAnchor: "top" });
  made.addConnector("floating", "a", "b");
  made.addConnector("free", "a", { x: 300, y: 600 }, "", undefined, { fromAnchor: "bottom" });
  made.commit();
  return made;
}

/**
 * The edits the command plans for `input`, read through its schema first.
 */
function plan(on: Board, input: unknown): readonly BoardOperation[] {
  const command = registry.get("board.connector.float");
  assert(command?.kind === "edit");
  return command.plan(command.input.read(input, "input"), on, { board: null });
}

Deno.test("float: every pinned end of each connector floats on its own block, as one change", () => {
  const on = board();
  const operations = plan(on, { ids: ["pinned", "half", "floating", "free"] });
  assertEquals(operations, [
    { action: "reconnect", id: "pinned", end: "from", block: "a", anchor: "auto" },
    { action: "reconnect", id: "pinned", end: "to", block: "b", anchor: "auto" },
    { action: "reconnect", id: "half", end: "from", block: "a", anchor: "auto" },
    { action: "reconnect", id: "free", end: "from", block: "a", anchor: "auto" },
  ]);
  // Only the end named.
  assertEquals(plan(on, { ids: ["pinned"], end: "to" }), [
    { action: "reconnect", id: "pinned", end: "to", block: "b", anchor: "auto" },
  ]);
  // Nothing pinned: nothing to change.
  assertEquals(plan(on, { ids: ["floating"] }), []);
});

Deno.test("float: a floating end leaves where the line toward the other block crosses its outline", () => {
  const on = board();
  for (const operation of plan(on, { ids: ["pinned"] })) {
    if (operation.action === "reconnect" && operation.block !== undefined) {
      on.reconnect(operation.id, operation.end, operation.block, operation.anchor);
    }
  }
  const connector = on.connector("pinned");
  assert(connector !== undefined);
  assert(floats(connector));
  const left = on.block("a");
  const right = on.block("b");
  assert(left !== undefined && right !== undefined);
  const path = connectorPath(
    { block: { ...left, rotation: 0 }, anchor: connector.fromAnchor },
    { block: { ...right, rotation: 0 }, anchor: connector.toAnchor },
    2,
  );
  assert(path !== null);
  // b lies down and to the right, so the line leaves a's right edge below its middle.
  assertEquals(
    path.lineStart.x > 199 && path.lineStart.y > 50,
    true,
    JSON.stringify(path.lineStart),
  );
});

Deno.test("hostile: a connector not there refuses it whole; odd input is refused by name", async () => {
  const on = board();
  const refused = assertThrows(
    () => plan(on, { ids: ["pinned", "gone"] }),
    CommandError,
    "no connector gone",
  );
  assertEquals(refused.reason, "missing");
  assertThrows(() => plan(on, { ids: [] }), InputError);
  assertThrows(() => plan(on, { ids: ["pinned", "pinned"] }), InputError);
  assertThrows(() => plan(on, { ids: ["pinned"], end: "middle" }), InputError);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => plan(on, { ids: [word] }));
      assertThrows(() => plan(on, { ids: ["pinned"], end: word }), InputError);
    }
  });
});

Deno.test("float: a free end is never pinned, whatever anchor it reads", () => {
  const on = board();
  const free = on.connector("free");
  assert(free !== undefined);
  assertEquals([pinnedEnd(free, "from"), pinnedEnd(free, "to")], [true, false]);
  assertEquals(floats(free, "to"), true);
  assertEquals(floats(free), false);
});
