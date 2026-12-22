/**
 * @module
 * Every cell the line toolbar gains (#1901, ADR-0459) is one undo step: the calls each cell runs,
 * as `packages/app/tests/lineToolbarParity.test.ts` names them, are run once through the board
 * actor on a board of two stickies and four lines, one undo is taken, and the board must read the
 * same, field for field. The color dot, each part of the Line style popover (width, type,
 * pattern, opacity and Line jumps), Add object at the end for each kind, each Add text choice, and
 * Copy style from a dashed red elbowed line pasted onto three lines as one `board.connector.style`.
 * Hostile: a paste that names a width the board refuses writes nothing, half or whole.
 */
import "#sticky-kind";
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { CommandCall, ServerMessage } from "@notorious/protocol";
import { type ActorClient, BoardActor } from "@notorious/collaboration-server";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const REGISTRY = createRegistry(CORE_PLUGIN_PACKAGES);

/**
 * A client that keeps every message the actor sends it.
 */
function client(answers: ServerMessage[]): ActorClient {
  return {
    peer: { kind: "person", name: "Sam", session: "s0" },
    send: (message) => void answers.push(message),
  };
}

/**
 * A sticky 200 square at `x`.
 */
function sticky(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200 } },
  };
}

/**
 * A line from a to b with `style`.
 */
function connect(id: string, style?: object): CommandCall {
  return {
    command: "board.connector.add",
    input: { id, from: "a", to: "b", ...(style === undefined ? {} : { style }) },
  };
}

/**
 * A board of two stickies and four lines: c1 dashed, red, elbowed with a diamond at its start, 6
 * wide with jumps on, and three plain ones, c2 to c4; with a board actor over it.
 */
function seeded() {
  // A board and an actor over it with one client that keeps every answer.
  const board = Board.create();
  const actor = new BoardActor("line-undo", board, {
    registry: REGISTRY,
    clock: { now: () => 0, schedule: () => () => {} },
  });
  const answers: ServerMessage[] = [];
  actor.subscribe(client(answers), 0);
  let id = 0;
  const done = (act: () => void) => {
    answers.length = 0;
    act();
    return answers.some((message) => message.type === "done");
  };
  const run = (calls: readonly CommandCall[]) =>
    done(() => actor.run("s0", ++id, calls, null, null, null, null, []));
  const undo = () => done(() => actor.history("s0", ++id, "undo"));
  const seed = run([
    sticky("a", 0),
    sticky("b", 800),
    connect("c1", {
      stroke: "dashed",
      color: "red",
      shape: "elbowed",
      width: 6,
      startCap: "filled_diamond",
      jumps: "on",
    }),
    connect("c2"),
    connect("c3"),
    connect("c4"),
  ]);
  assert(seed, JSON.stringify(answers).slice(0, 300));
  return { board, run, undo };
}

/**
 * Everything a person can see of the board's blocks and lines, in one comparable text.
 */
function look(board: Board): string {
  const byId = <Item>(map: ReadonlyMap<string, Item>) =>
    [...map.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return JSON.stringify({ blocks: byId(board.blocks()), connectors: byId(board.connectors()) });
}

/**
 * Runs `calls` as one request and checks it is one undo step: the board changes, one undo puts it
 * back exactly.
 */
function expectOneUndoStep(
  harness: ReturnType<typeof seeded>,
  calls: readonly CommandCall[],
  what: string,
): void {
  const before = look(harness.board);
  assert(harness.run(calls), `${what} runs`);
  assert(look(harness.board) !== before, `${what} changes the board`);
  assert(harness.undo(), `${what} undoes`);
  assertEquals(look(harness.board), before, `${what}: one undo puts the board back exactly`);
}

/**
 * One `board.connector.style` call.
 */
function style(ids: readonly string[], patch: object): CommandCall {
  return { command: "board.connector.style", input: { ids, patch } };
}

Deno.test("the color dot: one board.connector.style, one undo step", () => {
  expectOneUndoStep(seeded(), [style(["c1", "c2"], { color: "blue" })], "the color dot");
  // A brand or custom color is a hex code, and it is one step too.
  expectOneUndoStep(seeded(), [style(["c2"], { color: "#12ab34" })], "a custom color");
});

Deno.test("the Line style popover: width, type, pattern, opacity and Line jumps are each one undo step", () => {
  const harness = seeded();
  const ids = ["c2", "c3", "c4"];
  const patches: Record<string, object> = {
    width: { width: 12 },
    "width at the limits": { width: 24 },
    type: { shape: "curved" },
    pattern: { stroke: "dotted" },
    opacity: { opacity: 0.4 },
    "Line jumps": { jumps: "on" },
  };
  for (const [what, patch] of Object.entries(patches)) {
    expectOneUndoStep(harness, [style(ids, patch)], what);
  }
  // Turning them off is a step on a line that has them on.
  expectOneUndoStep(harness, [style(["c1"], { jumps: "off" })], "Line jumps off");
});

Deno.test("Add object at the end: each kind is one undo step, a block and the line that reaches it", () => {
  for (const kind of ["sticky", "note", "shape", "textBlock"]) {
    const harness = seeded();
    const blocks = harness.board.blockCount;
    const call: CommandCall = {
      command: "board.connector.insert_block",
      input: { id: "c2", kind, place: "end" },
    };
    expectOneUndoStep(harness, [call], `Add object at the end: ${kind}`);
    // Run again to see what it left: one block more, the line kept, one connector more.
    assert(harness.run([call]));
    assertEquals(harness.board.blockCount, blocks + 1, kind);
    assertEquals(harness.board.connectors().size, 5, kind);
    assertEquals(harness.board.connector("c2")?.to, "b", "the line keeps its end");
  }
});

Deno.test("Add text: Add text writes nothing, and each direction, size and color choice is one undo step", () => {
  const harness = seeded();
  // A label is typed in place; once it is sent, it is a board.connector.label of its own.
  assert(harness.run([{ command: "board.connector.label", input: { id: "c2", text: "yes" } }]));
  const label = harness.board.connector("c2")?.labels?.[0]?.id;
  assert(label !== undefined);
  const choices: Record<string, object> = {
    "Text direction": { id: "c2", label, orientation: "aligned" },
    "Text size": { id: "c2", label, size: 24 },
    "Text color": { id: "c2", label, color: "red" },
  };
  for (const [what, input] of Object.entries(choices)) {
    expectOneUndoStep(harness, [{ command: "board.connector.label", input }], what);
  }
  // A choice for several labels is one request, so one undo step for all of them.
  assert(harness.run([{ command: "board.connector.label", input: { id: "c3", text: "no" } }]));
  const other = harness.board.connector("c3")?.labels?.[0]?.id;
  assert(other !== undefined);
  expectOneUndoStep(harness, [
    { command: "board.connector.label", input: { id: "c2", label, size: 36 } },
    { command: "board.connector.label", input: { id: "c3", label: other, size: 36 } },
  ], "Text size for two lines");
});

Deno.test("Copy style from a dashed red elbowed line pastes onto three lines in one undo step", () => {
  const harness = seeded();
  const before = look(harness.board);
  // The call `pasteStyle` makes for the style `copyStyle` kept from c1.
  const paste = style(["c2", "c3", "c4"], {
    color: "red",
    width: 6,
    stroke: "dashed",
    startCap: "filled_diamond",
    endCap: "stealth",
    shape: "elbowed",
    jumps: "on",
    opacity: 1,
  });
  assert(harness.run([paste]));
  for (const id of ["c2", "c3", "c4"]) {
    const line = harness.board.connector(id)?.style;
    assertEquals(
      [line?.color, line?.stroke, line?.shape, line?.width, line?.startCap, line?.jumps],
      ["red", "dashed", "elbowed", 6, "filled_diamond", "on"],
      id,
    );
  }
  assert(harness.undo(), "one undo");
  assertEquals(look(harness.board), before, "the three lines are back as they were");
});

Deno.test("hostile: a paste the board refuses writes nothing, half or whole", () => {
  const harness = seeded();
  const before = look(harness.board);
  const refused: object[] = [
    { width: 9999 },
    { width: 0 },
    { width: Number.NaN },
    { opacity: 2 },
    { color: "no such color" },
    { jumps: "maybe" },
    { shape: "zigzag" },
    JSON.parse('{"__proto__":{"width":4},"width":4}'),
  ];
  for (const patch of refused) {
    assert(!harness.run([style(["c2", "c3"], patch)]), JSON.stringify(patch));
    assertEquals(look(harness.board), before);
  }
  // A line that is gone refuses the whole paste, the lines that are there too.
  assert(!harness.run([style(["c2", "gone"], { width: 4 })]));
  assertEquals(look(harness.board), before);
});
