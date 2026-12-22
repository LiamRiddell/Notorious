/**
 * @module
 * Many blocks joined to one (#525): `board.connector.add_many` on a real board. Ordinary: one
 * connector from each block, elbowed, with the anchors and style given. Boundary: one block, the
 * cap, one past it, a block already joined. Rules: refused whole naming the pairs, or left out
 * with `skip_refused`. Hostile: blocks named like inherited properties, missing blocks, the
 * target in its own list, 10,000 blocks, and a board that is unchanged after every refusal.
 */
import "#sticky-kind";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import {
  boardMultiConnectSource,
  CONNECTORS_COMMANDS,
  MAX_MULTI_CONNECTIONS,
  MAX_NAMED_REFUSALS,
  planConnectMany,
} from "@notorious/plugin-connectors/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A board with stickies a to e and b feeding a.
 */
function flowBoard(extra: readonly string[] = []): Board {
  const board = Board.create();
  for (const [at, id] of ["a", "b", "c", "d", "e", ...extra].entries()) {
    board.addBlock({ id, kind: "sticky", x: at * 300, y: 0, w: 200, h: 200 });
  }
  board.addConnector("c1", "b", "a");
  board.commit();
  return board;
}

/**
 * The operations `board.connector.add_many` plans for `input`.
 */
function plan(input: unknown, board: Board) {
  const command = createRegistry([CONNECTORS_COMMANDS]).edit("board.connector.add_many");
  assert(command !== undefined);
  return command.plan(command.input.read(input, "input"), board, { board: BOARD });
}

/**
 * The refusal `run` throws.
 */
function refusal(run: () => unknown): CommandError {
  return assertThrows(run, CommandError);
}

Deno.test("add_many: one elbowed connector from each block to the target, in order", () => {
  const operations = plan({ from: ["c", "d", "e"], to: "a", toAnchor: "left" }, flowBoard());
  assertEquals(
    operations.map((each) => each.action === "connect" ? [each.from, each.to, each.toAnchor] : []),
    [["c", "a", "left"], ["d", "a", "left"], ["e", "a", "left"]],
  );
  const ids = operations.flatMap((each) => each.action === "connect" ? [each.id] : []);
  assertEquals(new Set(ids).size, 3);
  assert(ids.every((id) => id !== "c1"));
  for (const each of operations) {
    assertEquals(each.action === "connect" ? each.style : null, { shape: "elbowed" });
  }
});

Deno.test("add_many: a style given is kept and its shape may be overridden", () => {
  const [only] = plan(
    { from: ["c"], to: "a", style: { shape: "straight", width: 4 } },
    flowBoard(),
  );
  assertEquals(only?.action === "connect" ? only.style : null, { shape: "straight", width: 4 });
});

Deno.test("add_many: without refuse a pair already joined is joined again, as add does", () => {
  assertEquals(plan({ from: ["b"], to: "a" }, flowBoard()).length, 1);
});

Deno.test("add_many: refuse holds the whole change and names each pair", () => {
  const board = flowBoard();
  const repeat = refusal(() =>
    plan({ from: ["c", "b", "a"], to: "a", refuse: ["self", "repeat"] }, board)
  );
  assertEquals(repeat.reason, "invalid");
  assert(repeat.message.includes("b to a: refused by repeat"), repeat.message);
  assert(repeat.message.includes("a to a: refused by self"), repeat.message);
  assert(!repeat.message.includes("c to a"), repeat.message);
  // A loop: a feeds nothing yet, but c1 runs b to a, so a to b would close a loop.
  const loop = refusal(() => plan({ from: ["a"], to: "b", refuse: ["loop"] }, board));
  assert(loop.message.includes("a to b: refused by loop"), loop.message);
});

Deno.test("add_many: skip_refused draws the rest, and nothing when every pair is refused", () => {
  const board = flowBoard();
  const partial = plan({
    from: ["c", "b", "a"],
    to: "a",
    refuse: ["self", "repeat"],
    skip_refused: true,
  }, board);
  assertEquals(partial.flatMap((each) => each.action === "connect" ? [each.from] : []), ["c"]);
  assertEquals(
    plan({ from: ["b", "a"], to: "a", refuse: ["self", "repeat"], skip_refused: true }, board),
    [],
  );
});

Deno.test("add_many: a refusal names at most five pairs and counts the rest", () => {
  const extra = Array.from({ length: 8 }, (_, at) => `x${at}`);
  const board = flowBoard(extra);
  const message = refusal(() => plan({ from: extra, to: "x7", refuse: ["self"] }, board)).message;
  assertEquals(message, "x7 to x7: refused by self: " + message.split("refused by self: ")[1]);
  const many = Array.from({ length: 12 }, (_, at) => `m${at}`);
  const crowded = Board.create();
  crowded.addBlock({ id: "t", kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
  for (const id of many) crowded.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
  for (const id of many) crowded.addConnector(`k${id}`, id, "t");
  crowded.commit();
  const text = refusal(() => plan({ from: many, to: "t", refuse: ["repeat"] }, crowded)).message;
  assertEquals(text.split("refused by repeat").length - 1, MAX_NAMED_REFUSALS);
  assert(text.endsWith("and 7 more pairs"), text);
});

Deno.test("add_many: a missing block, either end, is refused before anything changes", () => {
  const board = flowBoard();
  for (const input of [{ from: ["c", "nope"], to: "a" }, { from: ["c"], to: "nope" }]) {
    const error = refusal(() => plan(input, board));
    assertEquals([error.reason, error.message.startsWith("no block nope")], ["missing", true]);
  }
  assertEquals(board.connectors().size, 1);
});

Deno.test("add_many: the list is bounded and unique, refused by name", () => {
  const board = flowBoard();
  const huge = Array.from({ length: 10_000 }, (_, at) => `h${at}`);
  assertThrows(() => plan({ from: huge, to: "a" }, board), InputError, "from");
  assertThrows(() => plan({ from: [], to: "a" }, board), InputError);
  assertThrows(() => plan({ from: ["c", "c"], to: "a" }, board), InputError);
  // Past the cap for a caller that skips the schema: refused by name before anything is read.
  const over = refusal(() =>
    planConnectMany(boardMultiConnectSource(board), {
      from: huge.slice(0, MAX_MULTI_CONNECTIONS + 1),
      to: "a",
    })
  );
  assertEquals([over.reason, over.message], ["too_large", "1001 blocks to join, more than 1000"]);
});

Deno.test("add_many: the largest list plans in one pass with distinct ids", () => {
  const board = Board.create();
  board.addBlock({ id: "t", kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
  const ids = Array.from({ length: MAX_MULTI_CONNECTIONS }, (_, at) => `s${at}`);
  for (const id of ids) board.addBlock({ id, kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
  board.commit();
  const started = performance.now();
  const operations = plan({ from: ids, to: "t", refuse: ["self", "repeat", "loop"] }, board);
  assertEquals(operations.length, MAX_MULTI_CONNECTIONS);
  assertEquals(
    new Set(operations.map((each) => each.action === "connect" ? each.id : "")).size,
    MAX_MULTI_CONNECTIONS,
  );
  assertFasterThan(performance.now() - started, 2_000, "the time limit");
});

Deno.test("add_many: ids named like inherited properties are ordinary ids", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const board = Board.create();
      board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 10, h: 10 });
      board.commit();
      const from = refusal(() =>
        plan({ from: [word], to: "a", refuse: ["self", "repeat", "loop"] }, board)
      );
      assertEquals(from.reason, "missing", word);
      assertEquals(refusal(() => plan({ from: ["a"], to: word }, board)).reason, "missing", word);
    }
  });
});

Deno.test("add_many: an id that looks like a block but is not a valid id is refused by the schema", () => {
  const board = flowBoard();
  for (const bad of ["a b", "a‮b", "а", "a<script>", "x".repeat(65)]) {
    assertThrows(() => plan({ from: [bad], to: "a" }, board), InputError, undefined, bad);
  }
});

Deno.test("add_many: a frame target is left to the board and a block locked in place takes a join", () => {
  const board = flowBoard();
  board.setLocked("a", true, null);
  assertEquals(plan({ from: ["c"], to: "a" }, board).length, 1);
});
