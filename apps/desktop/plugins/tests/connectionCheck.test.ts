/**
 * @module
 * Holding a connection to rules (#538): `board.connector.add` and `board.connector.reconnect`
 * with `refuse` on a real board, refused as invalid naming the first rule broken and otherwise
 * planned as before; a moved end read without its own connector; `board.connector.check` and the
 * answer it makes from a read of the whole board. Boundary: no rules, a free end, a missing
 * connector or block. Hostile: unknown, repeated and inherited-property rule names, and blocks
 * named like inherited properties.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { vaultBoardsOf } from "@notorious/model/blocks";
import type { BlocksMessage } from "@notorious/protocol";
import {
  checkMovedEnd,
  checkNewConnection,
  CommandError,
  CONNECTION_RULE_LIST,
  connectionAnswer,
  createRegistry,
  InputError,
} from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with stickies a, b, c and d, a feeding b and b feeding c.
 */
function chainBoard(): Board {
  const board = Board.create();
  for (const [at, id] of ["a", "b", "c", "d"].entries()) {
    board.addBlock({ id, kind: "sticky", x: at * 300, y: 0, w: 200, h: 200 });
  }
  board.addConnector("c1", "a", "b");
  board.addConnector("c2", "b", "c");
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

Deno.test("connection check: add with refuse plans as before when no rule is broken", () => {
  const board = chainBoard();
  const fresh = plan("board.connector.add", {
    id: "n1",
    from: "a",
    to: "d",
    refuse: ["self", "repeat", "loop"],
  }, board);
  assertEquals(fresh, [{
    action: "connect",
    id: "n1",
    from: "a",
    to: "d",
    style: { shape: "elbowed" },
  }]);
  // Without refuse, a loop is drawn as it always was.
  assertEquals(plan("board.connector.add", { id: "n2", from: "c", to: "a" }, board).length, 1);
});

Deno.test("connection check: add refuses as invalid naming the first rule broken", () => {
  const board = chainBoard();
  const loop = refusal(() =>
    plan("board.connector.add", { id: "n1", from: "c", to: "a", refuse: ["loop"] }, board)
  );
  assertEquals(loop.reason, "invalid");
  assertEquals(
    loop.message,
    "refused by loop: a connector from c to a would close a loop: a flow already runs from a to c",
  );
  const self = refusal(() =>
    plan("board.connector.add", { id: "n1", from: "d", to: "d", refuse: ["loop", "self"] }, board)
  );
  assert(self.message.startsWith("refused by self:"), self.message);
  const repeat = refusal(() =>
    plan("board.connector.add", { id: "n1", from: "a", to: "b", refuse: ["repeat"] }, board)
  );
  assertEquals(repeat.message, "refused by repeat: a already has a connector to b");
  // A rule not asked is not held: a to b again is no loop.
  assertEquals(
    plan("board.connector.add", { id: "n1", from: "a", to: "b", refuse: ["loop"] }, board).length,
    1,
  );
});

Deno.test("connection check: a free end keeps every rule", () => {
  const board = chainBoard();
  const loose = plan("board.connector.add", {
    id: "n1",
    from: "c",
    to: { x: 0, y: 0 },
    refuse: ["self", "repeat", "loop"],
  }, board);
  assertEquals(loose.length, 1);
});

Deno.test("connection check: reconnect reads the graph without the connector it moves", () => {
  const board = chainBoard();
  // Moving c2's start from b to a makes a to c: no loop, and c2 itself is not a repeat.
  assertEquals(
    plan("board.connector.reconnect", {
      id: "c2",
      end: "from",
      block: "a",
      refuse: ["repeat", "loop"],
    }, board),
    [{ action: "reconnect", id: "c2", end: "from", block: "a", anchor: "auto" }],
  );
  // Moving c2's end from c to a makes b to a, closing a loop with c1.
  const loop = refusal(() =>
    plan("board.connector.reconnect", { id: "c2", end: "to", block: "a", refuse: ["loop"] }, board)
  );
  assertEquals(loop.reason, "invalid");
  // Moving c1's end to b again is c1 as it was, so no repeat.
  assertEquals(
    plan(
      "board.connector.reconnect",
      { id: "c1", end: "to", block: "b", refuse: ["repeat"] },
      board,
    ).length,
    1,
  );
  // A point breaks nothing, and a connector the board lacks is the board's to refuse.
  assertEquals(
    plan("board.connector.reconnect", {
      id: "c2",
      end: "to",
      point: { x: 5, y: 5 },
      refuse: ["loop"],
    }, board).length,
    1,
  );
  assertEquals(
    plan("board.connector.reconnect", { id: "zz", end: "to", block: "a", refuse: ["loop"] }, board)
      .length,
    1,
  );
});

Deno.test("connection check: the helpers do nothing with no rules", () => {
  const board = chainBoard();
  checkNewConnection(board, "c", "a", undefined);
  checkNewConnection(board, "c", "a", []);
  checkMovedEnd(board, { id: "c2", end: "to", target: "a" }, []);
  assertThrows(() => checkNewConnection(board, "c", "a", ["loop"]), CommandError);
  assertThrows(
    () => checkMovedEnd(board, { id: "c2", end: "to", target: "a" }, ["loop"]),
    CommandError,
  );
});

Deno.test("connection check: hostile: rule names are three known words, each once", () => {
  assertEquals(CONNECTION_RULE_LIST.read(["loop", "self"], "refuse"), ["loop", "self"]);
  for (
    const bad of [["cycle"], ["loop", "loop"], ["__proto__"], ["constructor"], "loop", [1], null]
  ) {
    assertThrows(() => CONNECTION_RULE_LIST.read(bad, "refuse"), InputError, "refuse");
  }
  const add = createRegistry([CONNECTORS_COMMANDS]).edit("board.connector.add");
  assert(add !== undefined);
  assertThrows(
    () =>
      add.input.read(
        { id: "n", from: "a", to: "b", refuse: ["self", "repeat", "loop", "self"] },
        "input",
      ),
    InputError,
  );
});

/**
 * A sticky as a read answers it.
 */
function sticky(id: string) {
  return {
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
  };
}

/**
 * A reply to a read of the whole board: blocks `ids`, and connectors given as "from>to".
 */
function replyOf(ids: readonly string[], pairs: readonly string[]): BlocksMessage {
  const connectors = pairs.map((pair, at) => {
    const [from = "", to = ""] = pair.split(">");
    return {
      id: `c${at}`,
      from,
      to,
      label: "",
      z: "",
      fromAnchor: "auto" as const,
      toAnchor: "auto" as const,
    };
  });
  return { type: "blocks", id: 1, board: BOARD, seq: 3, blocks: ids.map(sticky), connectors };
}

Deno.test("connection check: board.connector.check reads the whole board and answers every rule", () => {
  const command = createRegistry([CONNECTORS_COMMANDS]).get("board.connector.check");
  assert(command?.kind === "request" && command.answer !== undefined);
  assertEquals(command.effect, "read");
  const input = command.input.read({ from: "b", to: "a" }, "input");
  assertEquals(command.request(input), { type: "read", blocks: null });
  const reply = replyOf(["a", "b"], ["a>b"]);
  assertEquals(command.answer(input, reply, vaultBoardsOf([])), {
    ok: true,
    value: {
      from: "b",
      to: "a",
      allowed: false,
      broken: [{
        rule: "loop",
        message: "a connector from b to a would close a loop: a flow already runs from a to b",
      }],
    },
  });
  assertEquals(connectionAnswer({ from: "a", to: "b", rules: ["loop"] }, reply), {
    ok: true,
    value: { from: "a", to: "b", allowed: true, broken: [] },
  });
});

Deno.test("connection check: a missing block is refused; a free end is allowed", () => {
  const reply = replyOf(["a"], []);
  assertEquals(connectionAnswer({ from: "a", to: "zz" }, reply), {
    ok: false,
    code: "missing",
    message: "no block zz",
  });
  assertEquals(connectionAnswer({ from: { x: 1, y: 2 }, to: "a" }, reply), {
    ok: true,
    value: { from: { x: 1, y: 2 }, to: "a", allowed: true, broken: [] },
  });
});

Deno.test("connection check: hostile: blocks named like inherited properties", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const reply = replyOf([word, "x"], [`${word}>x`]);
      const answer = connectionAnswer({ from: "x", to: word }, reply);
      assert(answer.ok, word);
      assertEquals(answer.value, {
        from: "x",
        to: word,
        allowed: false,
        broken: [{
          rule: "loop",
          message:
            `a connector from x to ${word} would close a loop: a flow already runs from ${word} to x`,
        }],
      });
      assertEquals(connectionAnswer({ from: word, to: "nope" }, reply).ok, false);
    }
  });
});
