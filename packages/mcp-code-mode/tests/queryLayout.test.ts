/**
 * The typed query and layout layer (ADR-0413, #1773): `board.query` answers frozen, typed handles
 * from one `board.block.read`, and `board.layout.grid`, `.stack` and `.tree` are calls of the run
 * itself, so scope, the writer's right and the run's one change hold as they do for any call.
 * Hostile: filters and options named like inherited properties, wrong types, lists past their
 * limits, a block named twice, a board outside the key's scope and a read-only key.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { agentCommands, ApiCatalog, IsolateLoader, type RunResult } from "../module.ts";
import { ScriptChecker } from "../src/checker/typeCheck.ts";
import { ARRANGING_REGISTRY } from "#arranging-registry";
import { BOARD, FakeBoard, type FakeScope, OTHER_BOARD, WRITER } from "./fakeBindings.ts";

/**
 * Five blocks of two kinds: three stickies (two with text, one yellow) and two notes, the last on
 * a frame.
 */
const SETUP = `
  await b.block.add({ block: { id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 50, text: "Todo: ship" } });
  await b.block.add({ block: { id: "b", kind: "sticky", x: 300, y: 40, w: 100, h: 60, text: "done", style: { fill: "yellow" } } });
  await b.block.add({ block: { id: "c", kind: "sticky", x: 10, y: 400, w: 100, h: 70, text: "todo again" } });
  await b.block.add({ block: { id: "n1", kind: "note", x: 500, y: 0, w: 240, h: 120, title: "Plan" } });
  await b.block.add({ block: { id: "n2", kind: "note", x: 500, y: 200, w: 240, h: 120, title: "Notes", parent: "f1" } });
`;

/**
 * Runs `source` after SETUP on a fresh board, closed after it.
 */
async function run(
  source: string,
  scope: () => FakeScope = () => WRITER,
): Promise<{ readonly result: RunResult; readonly board: FakeBoard }> {
  const loader = new IsolateLoader({ spare: false });
  const board = new FakeBoard(ARRANGING_REGISTRY);
  try {
    const result = await loader.run(
      `const b = notorious.board("${BOARD}");\n${SETUP}\n${source}`,
      board.bindings(scope),
      {},
    );
    return { result, board };
  } finally {
    await loader.close();
  }
}

/**
 * Runs a script that makes `call` and answers the refusal it threw, as the script reads it, or
 * null when nothing was refused.
 */
async function refusal(
  call: string,
  scope: () => FakeScope = () => WRITER,
): Promise<
  {
    readonly refused: { code: string; name: string; message: string } | null;
    readonly board: FakeBoard;
  }
> {
  const { result, board } = await run(
    `try { await ${call}; return null; } catch (error) { return { code: error.code, name: error.name, message: error.message }; }`,
    scope,
  );
  assert(result.ok, JSON.stringify(result.error));
  return { refused: refusalOf(result.returned), board };
}

/**
 * The refusal a script answered, read from its value: a code, a name and a message, or null for
 * none.
 */
function refusalOf(
  value: unknown,
): { readonly code: string; readonly name: string; readonly message: string } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const { code, name, message } = Object.fromEntries(Object.entries(value));
  if (typeof code !== "string" || typeof name !== "string" || typeof message !== "string") {
    return null;
  }
  return { code, name, message };
}

/**
 * The calls a run made to `name` after the setup.
 */
function callsTo(board: FakeBoard, name: string): unknown[] {
  return board.calls.filter((call) => call.name === name).map((call) => call.input);
}

Deno.test("query: no filter answers every block as a frozen handle", async () => {
  const { result } = await run(`
    const all = await b.query();
    return { count: all.length, frozen: Object.isFrozen(all[0]), first: all[0] };
  `);
  assert(result.ok, JSON.stringify(result.error));
  assertEquals(result.returned, {
    count: 5,
    frozen: true,
    first: {
      id: "a",
      kind: "sticky",
      x: 0,
      y: 0,
      w: 100,
      h: 50,
      title: "",
      text: "Todo: ship",
      frame: null,
      fill: null,
      locked: false,
    },
  });
});

Deno.test("query: kind, fill, frame, text and limit keep what every one given matches", async () => {
  const { result, board } = await run(`
    const ids = (handles) => handles.map((handle) => handle.id);
    return {
      stickies: ids(await b.query({ kind: "sticky" })),
      both: ids(await b.query({ kind: ["sticky", "note"], limit: 2 })),
      yellow: ids(await b.query({ fill: "yellow" })),
      onFrame: ids(await b.query({ frame: "f1" })),
      onNone: ids(await b.query({ frame: null, kind: "note" })),
      todo: ids(await b.query({ text: "TODO" })),
      title: ids(await b.query({ text: "plan" })),
      none: ids(await b.query({ kind: "sticky", text: "nothing like it" })),
    };
  `);
  assert(result.ok, JSON.stringify(result.error));
  assertEquals(result.returned, {
    stickies: ["a", "b", "c"],
    both: ["a", "b"],
    yellow: ["b"],
    onFrame: ["n2"],
    onNone: ["n1"],
    todo: ["a", "c"],
    title: ["n1"],
    none: [],
  });
  // Each query is one read and writes nothing.
  assertEquals(callsTo(board, "board.block.read").length, 8);
});

Deno.test("query: a filter it does not know, or a value of the wrong type, is refused by name", async () => {
  for (
    const [filter, words] of [
      ['{ shade: "red" }', "no filter named shade; it has kind, fill, frame, text, limit"],
      ["{ kind: 3 }", "kind is a block kind or a list of them"],
      ["{ text: 4 }", "text is text"],
      ["{ frame: 5 }", "frame is a frame's id, or null"],
      ["{ limit: 0 }", "limit is a whole number from 1 to 5000"],
      ["{ limit: 5001 }", "limit is a whole number from 1 to 5000"],
      ["{ limit: 1.5 }", "limit is a whole number from 1 to 5000"],
      ["[]", "board.query takes an object"],
      ['"sticky"', "board.query takes an object"],
    ] as const
  ) {
    const { refused } = await refusal(`b.query(${filter})`);
    assert(refused !== null, `${filter} should be refused`);
    assertStringIncludes(refused.message, words);
    assertEquals([refused.name, refused.code], ["NotoriousError", "invalid"]);
  }
});

Deno.test("query: hostile: prototype words as filters, kinds and text change nothing", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((each) => each.trim() === each && each !== "")) {
      const asKey = await refusal(`b.query({ [${JSON.stringify(word)}]: 1 })`);
      assert(asKey.refused !== null, `${word} as a filter is refused`);
      const asValue = await run(
        `return (await b.query({ kind: ${JSON.stringify(word)}, text: ${
          JSON.stringify(word)
        } })).length;`,
      );
      assert(asValue.result.ok, JSON.stringify(asValue.result.error));
      assertEquals(asValue.result.returned, 0);
    }
  });
});

Deno.test("query: a key may read a board only inside its scope, and a read-only key may query", async () => {
  const outside = await refusal(`notorious.board("${OTHER_BOARD}").query()`);
  assertEquals(outside.refused?.code, "not_allowed");
  // A read-only key cannot add the setup's blocks, so its board is empty; the query still reads.
  const loader = new IsolateLoader({ spare: false });
  try {
    const board = new FakeBoard();
    const read = await loader.run(
      `return (await notorious.board("${BOARD}").query()).length;`,
      board.bindings(() => ({ boards: [BOARD], readOnly: true })),
      {},
    );
    assert(read.ok, JSON.stringify(read.error));
    assertEquals(read.returned, 0);
  } finally {
    await loader.close();
  }
});

Deno.test("layout.stack: one after another from the first block, a column or a row, each move a call of the run", async () => {
  const { result, board } = await run(`
    const handles = await b.query({ kind: "sticky" });
    await b.layout.stack(handles, { gap: 20 });
    await b.layout.stack(["b", "a"], { direction: "row" });
  `);
  assert(result.ok, JSON.stringify(result.error));
  // A column from a (0, 0): b under it at 0 + 50 + 20, c under b at 70 + 60 + 20; a stays.
  const moves = callsTo(board, "board.block.move");
  assertEquals(moves.slice(0, 2), [
    { board: BOARD, id: "b", x: 0, y: 70 },
    { board: BOARD, id: "c", x: 0, y: 150 },
  ]);
  // Then b and a in a row from b's corner (0, 70), 40 apart, a to the right of b.
  assertEquals(moves.slice(2), [{ board: BOARD, id: "a", x: 140, y: 70 }]);
});

Deno.test("layout.grid and layout.tree run board.block.layout with their engine", async () => {
  const { result, board } = await run(`
    const notes = await b.query({ kind: "note" });
    await b.layout.grid(notes, { columns: 2 });
    await b.layout.tree(["n1", "n2"], { direction: "right" });
    await b.layout.grid(["a", "c"]);
  `);
  assert(result.ok, JSON.stringify(result.error));
  assertEquals(callsTo(board, "board.block.layout"), [
    { board: BOARD, ids: ["n1", "n2"], engine: "grid", columns: 2 },
    { board: BOARD, ids: ["n1", "n2"], engine: "tree", direction: "right" },
    { board: BOARD, ids: ["a", "c"], engine: "grid" },
  ]);
});

Deno.test("layout: a list that is wrong is refused before any call", async () => {
  for (
    const [call, words] of [
      ['b.layout.grid(["a"])', "a layout needs 2 or more blocks"],
      ['b.layout.grid(["a", "a"])', "a block is named once in a layout"],
      ['b.layout.grid("a")', "layout takes a list of blocks"],
      ["b.layout.grid([1, 2])", "each block is a handle from board.query or an id"],
      ["b.layout.grid([{}, {}])", "each block is a handle from board.query or an id"],
      ['b.layout.grid(["a", "b"], { gap: 4 })', "no option named gap; it has columns"],
      ['b.layout.stack(["a", "b"], { direction: "diagonal" })', 'direction is "row" or "column"'],
      ['b.layout.stack(["a", "b"], { gap: -1 })', "gap is a number from 0 to 10000"],
      ['b.layout.stack(["a", "zzz"])', "the board has no block zzz"],
      ['b.layout.tree(["a", "b"], { columns: 2 })', "no option named columns; it has direction"],
    ] as const
  ) {
    const { refused, board } = await refusal(call);
    assert(refused !== null, `${call} should be refused`);
    assertStringIncludes(refused.message, words);
    assertEquals(callsTo(board, "board.block.layout").length, 0, call);
  }
});

Deno.test("layout: a read-only key's layout is refused as any write is", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const board = new FakeBoard();
    board.blocks.set("a", { id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 50 });
    board.blocks.set("b", { id: "b", kind: "sticky", x: 9, y: 9, w: 100, h: 50 });
    const read = await loader.run(
      `try { await notorious.board("${BOARD}").layout.stack(["a", "b"]); return null; } catch (error) { return error.code; }`,
      board.bindings(() => ({ boards: [BOARD], readOnly: true })),
      {},
    );
    assert(read.ok, JSON.stringify(read.error));
    assertEquals(read.returned, "not_allowed");
    assertEquals(board.blocks.get("b")?.["x"], 9);
  } finally {
    await loader.close();
  }
});

Deno.test("declarations: the helpers are typed, and a script that uses them checks", () => {
  // The registry holds board.block.layout, so grid and tree are declared (they are not while it is held).
  const declarations = new ApiCatalog(agentCommands(ARRANGING_REGISTRY.list())).declarations();
  for (
    const words of [
      "interface BlockHandle",
      "interface BlockQuery",
      "query(filter?: BlockQuery): Promise<BlockHandle[]>;",
      "readonly layout: {",
      "grid(items: LayoutItems",
    ]
  ) {
    assertStringIncludes(declarations, words);
  }
  const checker = new ScriptChecker();
  const good = `const b = notorious.board("${BOARD}");
const found = await b.query({ kind: "sticky", limit: 10 });
const first: BlockHandle | undefined = found[0];
await b.layout.stack(found, { direction: "row", gap: 8 });`;
  assertEquals(checker.check(good, declarations), []);
  const bad = `const b = notorious.board("${BOARD}");
await b.query({ shade: "red" });
await b.layout.grid(5);`;
  assertEquals(checker.check(bad, declarations).map((error) => error.line), [2, 3]);
});

Deno.test("declarations: without board.block.layout (a held feature) grid and tree are not declared, stack is, and a script naming grid fails the check", () => {
  const declarations = new ApiCatalog(agentCommands(createRegistry().list())).declarations();
  assertStringIncludes(declarations, "stack(");
  assert(!declarations.includes("grid(items"), "grid is not declared");
  assert(!declarations.includes("tree("), "tree is not declared");
  const checker = new ScriptChecker();
  const script = `const b = notorious.board("${BOARD}");
await b.layout.stack(["a", "b"]);
await b.layout.grid(["a", "b"]);`;
  assertEquals(checker.check(script, declarations).map((error) => error.line), [3]);
});
