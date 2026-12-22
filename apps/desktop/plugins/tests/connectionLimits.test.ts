/**
 * @module
 * Holding a connection to a block's most connectors (#500): `limits` on `board.connector.add`,
 * `board.connector.reconnect` and `board.connector.check`. Ordinary: a block at its limit refuses
 * one more, below it draws. Boundary: a limit of 0, a side left out, a free end, a moved end read
 * without its own connector and only on the side that moves. Hostile: a limit that is negative,
 * fractional, huge, not a number or carries an unknown key, and blocks named like inherited
 * properties.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { BlocksMessage } from "@notorious/protocol";
import {
  checkNewConnection,
  CommandError,
  connectionAnswer,
  createRegistry,
  InputError,
} from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with stickies a, b, c and d, a feeding b and c, and d feeding c.
 */
function fanBoard(): Board {
  const board = Board.create();
  for (const [at, id] of ["a", "b", "c", "d"].entries()) {
    board.addBlock({ id, kind: "sticky", x: at * 300, y: 0, w: 200, h: 200 });
  }
  board.addConnector("c1", "a", "b");
  board.addConnector("c2", "a", "c");
  board.addConnector("c3", "d", "c");
  board.commit();
  return board;
}

/**
 * The plan of edit command `name` for `input` on `board`.
 */
function plan(name: string, input: unknown, board: Board) {
  const command = createRegistry([CONNECTORS_COMMANDS]).edit(name);
  assert(command !== undefined, name);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * The refusal `run` throws, as a CommandError.
 */
function refusal(run: () => unknown): CommandError {
  return assertThrows(run, CommandError);
}

Deno.test("connection limits: a block below its limit draws, at it is refused as invalid", () => {
  const board = fanBoard();
  assertEquals(
    plan("board.connector.add", { id: "n1", from: "a", to: "d", limits: { outgoing: 3 } }, board)
      .length,
    1,
  );
  const full = refusal(() =>
    plan("board.connector.add", { id: "n1", from: "a", to: "d", limits: { outgoing: 2 } }, board)
  );
  assertEquals(full.reason, "invalid");
  assertEquals(
    full.message,
    "refused by outgoing_limit: a already has 2 connectors leaving it, the most allowed is 2",
  );
  const arriving = refusal(() =>
    plan("board.connector.add", { id: "n1", from: "b", to: "c", limits: { incoming: 2 } }, board)
  );
  assert(
    arriving.message.startsWith("refused by incoming_limit: c already has 2"),
    arriving.message,
  );
});

Deno.test("connection limits: connectors are counted, not blocks, and a limit of 0 takes none", () => {
  const board = fanBoard();
  board.addConnector("c4", "d", "c");
  board.commit();
  // d now has two connectors to c, and a second to c is a third connector.
  refusal(() =>
    plan("board.connector.add", { id: "n1", from: "d", to: "c", limits: { outgoing: 2 } }, board)
  );
  refusal(() =>
    plan("board.connector.add", { id: "n1", from: "b", to: "d", limits: { incoming: 0 } }, board)
  );
  // A side left out is unlimited, and no limits at all is as before.
  assertEquals(
    plan("board.connector.add", { id: "n1", from: "a", to: "d", limits: { incoming: 5 } }, board)
      .length,
    1,
  );
  assertEquals(plan("board.connector.add", { id: "n1", from: "a", to: "d" }, board).length, 1);
  assertEquals(checkNewConnection(board, "a", "b", undefined, {}), undefined);
});

Deno.test("connection limits: a free end joins nothing, so no limit is passed", () => {
  const board = fanBoard();
  const planned = plan("board.connector.add", {
    id: "n1",
    from: "a",
    to: { x: 5, y: 5 },
    limits: { outgoing: 0, incoming: 0 },
  }, board);
  assertEquals(planned.length, 1);
});

Deno.test("connection limits: rules come first and limits are held together with them", () => {
  const board = fanBoard();
  const both = refusal(() =>
    plan("board.connector.add", {
      id: "n1",
      from: "a",
      to: "b",
      refuse: ["repeat"],
      limits: { outgoing: 2 },
    }, board)
  );
  assert(both.message.startsWith("refused by repeat:"), both.message);
});

Deno.test("connection limits: reconnect reads without its own connector and checks the moved side", () => {
  const board = fanBoard();
  // c1 leaves a; moving its end to d leaves a with one other, so a limit of 2 holds.
  assertEquals(
    plan(
      "board.connector.reconnect",
      { id: "c1", end: "to", block: "d", limits: { outgoing: 2, incoming: 1 } },
      board,
    ).length,
    1,
  );
  // Moving c1's start to d: d has one leaving, a limit of 1 refuses.
  refusal(() =>
    plan(
      "board.connector.reconnect",
      { id: "c1", end: "from", block: "d", limits: { outgoing: 1 } },
      board,
    )
  );
  // The side that stays is not held: a is over a limit of 1 already, yet its end is not moved.
  assertEquals(
    plan(
      "board.connector.reconnect",
      { id: "c1", end: "to", block: "d", limits: { outgoing: 1 } },
      board,
    ).length,
    1,
  );
  // A point joins nothing.
  assertEquals(
    plan(
      "board.connector.reconnect",
      { id: "c1", end: "to", point: { x: 1, y: 1 }, limits: { incoming: 0 } },
      board,
    ).length,
    1,
  );
});

Deno.test("connection limits: board.connector.check answers a limit it would pass", () => {
  // Two stickies with one connector from a to b, as the board answers a read of them.
  const reply: BlocksMessage = {
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 3,
    blocks: ["a", "b"].map((id) => ({
      id,
      kind: "sticky" as const,
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      title: "",
      text: "",
      parent: null,
      collapsed: false,
      style: {},
      z: "",
      locked: false,
      lockedBy: null,
    })),
    connectors: [{
      id: "c0",
      from: "a",
      to: "b",
      label: "",
      z: "",
      fromAnchor: "auto" as const,
      toAnchor: "auto" as const,
    }],
  };
  assertEquals(
    connectionAnswer({ from: "a", to: "b", rules: [], limits: { outgoing: 1 } }, reply),
    {
      ok: true,
      value: {
        from: "a",
        to: "b",
        allowed: false,
        broken: [{
          rule: "outgoing_limit",
          message: "a already has 1 connectors leaving it, the most allowed is 1",
        }],
      },
    },
  );
  const loose = connectionAnswer({ from: "a", to: "b", rules: [], limits: { outgoing: 2 } }, reply);
  assert(loose.ok);
  assertEquals(Reflect.get(Object(loose.value), "allowed"), true);
});

Deno.test("connection limits: hostile: limits that are not whole numbers from 0 to 10,000", () => {
  const board = fanBoard();
  const read = (limits: unknown) =>
    plan("board.connector.add", { id: "n1", from: "a", to: "d", limits }, board);
  for (const bad of [-1, 1.5, 10_001, Number.NaN, Infinity, "2", null, [], 1e308]) {
    assertThrows(() => read({ outgoing: bad }), InputError);
    assertThrows(() => read({ incoming: bad }), InputError);
  }
  assertThrows(() => read({ outgoing: 1, sneaky: 1 }), InputError);
  assertThrows(() => read("3"), InputError);
  assertEquals(read({ outgoing: 10_000, incoming: 10_000 }).length, 1);
  assertEquals(read({}).length, 1);
});

Deno.test("connection limits: hostile: blocks named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    // Each word names a block already holding its one connector; a second from it is refused.
    for (const word of PROTOTYPE_WORDS) {
      const board = Board.create();
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
      board.addBlock({ id: "z", kind: "sticky", x: 300, y: 0, w: 200, h: 200 });
      board.addConnector("c1", word, "z");
      board.commit();
      // At its limit of one, the named block refuses another connector leaving it.
      refusal(() =>
        plan("board.connector.add", {
          id: "n1",
          from: word,
          to: "z",
          limits: { outgoing: 1 },
        }, board)
      );
      // Into the named block it takes one, since only its leaving side is limited to one.
      assertEquals(
        plan("board.connector.add", {
          id: "n1",
          from: "z",
          to: word,
          limits: { outgoing: 1, incoming: 2 },
        }, board).length,
        1,
      );
    }
  });
});
