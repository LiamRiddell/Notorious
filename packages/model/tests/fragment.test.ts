/**
 * @module
 * Tests of the board fragment (#224, ADR-0066): made from a board with every kind, nested frames
 * and connectors, it carries every field and pastes back as the same board under new ids, on the
 * board it came from or another; read from outside it is checked whole, refusing a newer version
 * by name and every hostile shape (prototype keys, oversized text, NaN, look-alike ids, a parent
 * loop) without changing anything; and two pastes give distinct ids.
 */
import "#sticky-kind";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type Block,
  Board,
  type BoardFragment,
  copyBlock,
  copyOperations,
  type CopyPlacement,
  FRAGMENT_FORMAT,
  FRAGMENT_VAULT_FORMAT,
  FRAGMENT_VERSION,
  fragmentOf,
  type FragmentSource,
  isAmong,
  MAX_FRAGMENT_BLOCKS,
  MAX_FRAGMENT_TEXT,
  newCopyId,
  NEWER_FRAGMENT_MESSAGE,
  OLDER_FRAGMENT_MESSAGE,
  parentsFirst,
  plainFragmentSource,
  readFragment,
} from "../module.ts";
import type { BoardOperation } from "@notorious/protocol";

const BOARD_ID = "01JB8Q00000000000000000BRD";

/**
 * A board with one of each kind, styled, a frame inside a frame holding a sticky, and two
 * connectors: one inside what is copied and one leaving it.
 */
function sourceBoard(): Board {
  // The frames first, then what they hold, then the connectors among them.
  const board = Board.create();
  board.addBlock({ id: "outer", kind: "frame", x: 0, y: 0, w: 1000, h: 800, title: "Outer" });
  board.addBlock({
    id: "inner",
    kind: "frame",
    x: 40,
    y: 40,
    w: 600,
    h: 400,
    title: "Inner",
    parent: "outer",
    style: { fill: "light_blue" },
  });
  board.addBlock({
    id: "sticky",
    kind: "sticky",
    x: 80,
    y: 80,
    w: 220,
    h: 200,
    text: "<script>alert(1)</script>",
    parent: "inner",
    style: { fill: "pink", textAlign: "left" },
  });
  board.addBlock({
    id: "note",
    kind: "note",
    x: 700,
    y: 100,
    w: 320,
    h: 180,
    title: "Plan",
    text: "budget = 40\nbudget * 2",
    parent: "outer",
    collapsed: true,
    style: { fill: "#AABBCC", borderStyle: "dashed" },
  });
  board.addBlock({ id: "away", kind: "note", x: 3000, y: 3000, w: 320, h: 180 });
  board.addConnector("c-in", "sticky", "note", "costs");
  board.addConnector("c-out", "note", "away");
  board.commit();
  return board;
}

/**
 * A board as a fragment source, as the board actor reads it.
 */
function boardSource(board: Board): FragmentSource {
  return {
    block: (id) => board.block(id),
    descendantsOf: (ids) => board.descendantsOf(ids),
    connectorsAmong: (ids) => [...board.connectors().values()].filter((line) => isAmong(line, ids)),
  };
}

/**
 * The fragment of `ids` on `board`, which must be made.
 */
function fragmentFrom(board: Board, ids: readonly string[]): BoardFragment {
  const made = fragmentOf(boardSource(board), ids, BOARD_ID);
  if (!made.ok) throw new Error(made.message);
  return made.fragment;
}

/**
 * A placement moving copies by `dx`, `dy`, with ids numbered from 1 and no frame joined.
 */
function placement(dx = 0, dy = 0): CopyPlacement {
  let next = 0;
  return {
    dx,
    dy,
    frameFor: () => null,
    newId: (prefix) => `${prefix}${++next}`,
  };
}

/**
 * Applies a copy's edits to a board, as the board actor applies a change.
 */
function apply(board: Board, operations: readonly BoardOperation[]): void {
  for (const operation of operations) {
    if (operation.action === "add") board.addBlock(operation.block);
    else if (operation.action === "insert") {
      board.insertText(operation.id, operation.at, operation.text);
    } else if (operation.action === "connect") {
      board.addConnector(operation.id, operation.from, operation.to, operation.label ?? "");
    } else throw new Error(`a copy made a ${operation.action} edit`);
  }
  board.commit();
}

/**
 * A board's blocks without their ids, parents named by title, as a round trip compares them.
 */
function shapes(board: Board): unknown[] {
  const blocks = board.blocks();
  return [...blocks.values()].map((block) => ({
    ...block,
    id: undefined,
    parent: block.parent === null ? null : blocks.get(block.parent)?.title,
  })).sort((left, right) => (left.x - right.x) || (left.y - right.y));
}

Deno.test("fragment: a frame copies its contents at any depth and the connectors inside", () => {
  const fragment = fragmentFrom(sourceBoard(), ["outer"]);
  assertEquals(fragment.format, FRAGMENT_FORMAT);
  assertEquals(fragment.version, FRAGMENT_VERSION);
  assertEquals(fragment.origin, {
    board: BOARD_ID,
    bounds: { x: 0, y: 0, w: 1020, h: 800 },
    frame: null,
  });
  // A frame copied from inside another remembers that frame's corner, for a paste into a frame.
  assertEquals(fragmentFrom(sourceBoard(), ["inner"]).origin.frame, { x: 0, y: 0 });
  assertEquals(fragmentFrom(sourceBoard(), ["sticky", "note"]).origin.frame, null);
  // Frames first, outer before inner, then the cards in the order they stack (#187).
  assertEquals(fragment.blocks.map((block) => block.id), ["outer", "inner", "sticky", "note"]);
  // The connector leaving the copy stays behind; the one inside comes along with its label.
  assertEquals(fragment.connectors, [{
    id: "c-in",
    from: "sticky",
    to: "note",
    label: "costs",
    labels: [{ id: "label", text: "costs", position: 0.5 }],
  }]);
  const sticky = present(fragment.blocks.find((block) => block.id === "sticky"));
  assertEquals(sticky.style, { fill: "pink", textAlign: "left" });
  assertEquals(sticky.text, "<script>alert(1)</script>", "script-shaped text is kept as text");
});

Deno.test("fragment: a block copied without its frame becomes top-level", () => {
  const fragment = fragmentFrom(sourceBoard(), ["sticky", "note"]);
  assertEquals(fragment.blocks.map((block) => [block.id, block.parent]), [
    ["sticky", null],
    ["note", null],
  ]);
  assertEquals(fragment.connectors.map((line) => line.id), ["c-in"]);
  // Naming a block and the frame that holds it copies the block once.
  const twice = fragmentFrom(sourceBoard(), ["sticky", "inner", "sticky"]);
  assertEquals(twice.blocks.map((block) => block.id).sort(), ["inner", "sticky"]);
});

Deno.test("fragment: every kind round trips through JSON onto another board", () => {
  const from = sourceBoard();
  const fragment = fragmentFrom(from, ["outer", "away"]);
  const read = readFragment(JSON.parse(JSON.stringify(fragment)));
  assert(read.ok, read.ok ? "" : read.message);
  const to = Board.create();
  const plan = copyOperations(read.fragment, placement());
  assert(plan.ok);
  apply(to, plan.operations);
  // The same blocks, fields and nesting, under new ids, and the connectors among them.
  const original = Board.create();
  for (const block of parentsFirst([...from.blocks().values()])) {
    original.addBlock(copyBlock(block, block.id, block, block.parent));
  }
  assertEquals(shapes(to), shapes(original));
  assertEquals(to.connectors().size, 2);
  assertEquals(plan.created.length, 2, "the two top-level copies");
  for (const id of ["outer", "inner", "sticky", "note", "away"]) {
    assertEquals(to.block(id), undefined, `${id} got a new id`);
  }
});

Deno.test("fragment: a paste moves every block and pasting twice gives distinct ids", () => {
  const fragment = fragmentFrom(sourceBoard(), ["inner"]);
  const board = sourceBoard();
  const ids = (dx: number) => {
    const plan = copyOperations(fragment, {
      ...placement(dx, 10),
      newId: (prefix) => newCopyId(prefix, (id) => board.hasBlock(id) || board.hasConnector(id)),
    });
    assert(plan.ok);
    apply(board, plan.operations);
    return plan.created;
  };
  const first = ids(2000);
  const second = ids(4000);
  assertNotEquals(first, second);
  const copy = present(board.block(present(first[0])));
  assertEquals([copy.x, copy.y], [2040, 50]);
  assertEquals(board.descendantsOf(first).length, 1, "the sticky came along inside");
});

Deno.test("fragment: text past one edit's limit is added in parts, never splitting a pair", () => {
  const board = Board.create();
  const long = "a".repeat(99_999) + "\u{1F600}" + "b".repeat(150_000);
  board.addBlock({ id: "big", kind: "note", x: 0, y: 0, w: 320, h: 180, text: long });
  const fragment = fragmentFrom(board, ["big"]);
  const plan = copyOperations(fragment, placement());
  assert(plan.ok);
  assertEquals(plan.operations.map((operation) => operation.action), ["add", "insert", "insert"]);
  const target = Board.create();
  apply(target, plan.operations);
  assertEquals(present(target.block(present(plan.created[0]))).text, long);
});

Deno.test("fragment: a block named that is not there, or too many, is refused by name", () => {
  const board = sourceBoard();
  const missing = fragmentOf(boardSource(board), ["sticky", "gone"], null);
  assertEquals(missing.ok ? null : [missing.code, missing.message], ["missing", "no block gone"]);
  const none = fragmentOf(boardSource(board), [], null);
  assertEquals(none.ok ? null : none.code, "invalid");
  // A frame holding one block more than a fragment takes.
  const block = (id: string, parent: string | null): Block => ({
    id,
    kind: parent === null ? "frame" : "sticky",
    x: 0,
    y: 0,
    w: 10,
    h: 10,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  });
  const stickies = Array.from(
    { length: MAX_FRAGMENT_BLOCKS },
    (_, index) => block(`s${index}`, "f"),
  );
  const plain = plainFragmentSource([block("f", null), ...stickies], []);
  const large = fragmentOf(plain, ["f"], null);
  assertEquals(large.ok ? null : large.code, "too_large");
});

/**
 * A small fragment as plain JSON, to make hostile versions of.
 */
function plainFragment(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(fragmentFrom(sourceBoard(), ["inner"])));
}

Deno.test("fragment: a newer version is refused by name, whatever else it holds", () => {
  const newer = { ...plainFragment(), version: FRAGMENT_VERSION + 1, shapes: [{ kind: "star" }] };
  const read = readFragment(newer);
  assertEquals(read.ok ? null : [read.code, read.message], [
    "newer_fragment",
    NEWER_FRAGMENT_MESSAGE,
  ]);
  for (const version of [0, -1, 1.5, "1", null]) {
    const read = readFragment({ ...plainFragment(), version });
    assertEquals(read.ok ? null : read.code, "invalid", `version ${String(version)}`);
  }
});

Deno.test("fragment: a copy from before vault format 3 is refused by name before its shape is read", () => {
  const made = plainFragment();
  assertEquals(made["vault"], FRAGMENT_VAULT_FORMAT);
  assert(readFragment(made).ok);
  // A copy an earlier build made: no vault, or a lower one, at any version number, even one that
  // reads as this build's own and with blocks this build would read.
  const { vault: _vault, ...unmarked } = made;
  const older = [unmarked, { ...made, vault: 2 }, { ...made, vault: 1 }, {
    ...unmarked,
    version: 30,
  }];
  for (const value of older) {
    const read = readFragment(value);
    assertEquals(read.ok ? null : [read.code, read.message], [
      "older_fragment",
      OLDER_FRAGMENT_MESSAGE,
    ]);
  }
  // A later vault format is newer, whatever its version.
  const newer = readFragment({ ...made, vault: FRAGMENT_VAULT_FORMAT + 1, version: 1 });
  assertEquals(newer.ok ? null : newer.code, "newer_fragment");
  // Hostile vault values are older or invalid, never a crash or a read.
  for (const vault of ["3", 3.5, null, -1, Number.MAX_SAFE_INTEGER + 2, { valueOf: 3 }, [3]]) {
    const read = readFragment({ ...made, vault });
    assert(!read.ok, String(vault));
    assert(read.code === "older_fragment" || read.code === "invalid", String(vault));
  }
  // Something that is no fragment at all is still named for its shape.
  assertEquals(readFragment({ format: "something else", vault: 2 }).ok, false);
  const prototypeNamed = JSON.parse('{"format":"notorious.fragment","__proto__":{"vault":3}}');
  const read = readFragment(prototypeNamed);
  assertEquals(read.ok ? null : read.code, "older_fragment");
});

Deno.test("fragment: hostile fragments are refused whole and change nothing", async () => {
  const base = plainFragment();
  // Each case changes one thing of a good fragment, so the refusal is that thing's.
  const block = (change: Record<string, unknown>) => {
    const blocks = structuredClone(base["blocks"]);
    if (!Array.isArray(blocks)) throw new Error("no blocks");
    blocks[0] = { ...blocks[0], ...change };
    return { ...base, blocks };
  };
  const hostile: [string, unknown, string][] = [
    ["a prototype key", JSON.parse(`{"__proto__":{"polluted":true},"format":"x"}`), "invalid"],
    ["an unknown field", { ...base, extra: 1 }, "invalid"],
    ["NaN", block({ x: Number.NaN }), "invalid"],
    ["an infinite size", block({ w: Number.POSITIVE_INFINITY }), "invalid"],
    ["past the edge", block({ x: 2e9 }), "invalid"],
    ["a look-alike id", block({ id: "аdmin" }), "invalid"],
    ["a broken character", block({ text: "\uD800" }), "invalid"],
    ["50 MB of text", block({ text: "x".repeat(50 * 1024 * 1024) }), "too_large"],
    ["a kind nobody knows", block({ kind: "star" }), "invalid"],
    [
      "a sticky in a color it has not",
      block({ kind: "sticky", style: { fill: "white" } }),
      "bad_style",
    ],
    ["a parent outside", block({ parent: "nowhere" }), "invalid"],
    ["not a fragment", "fragment", "invalid"],
    ["no blocks", { ...base, blocks: [] }, "invalid"],
  ];
  await expectPrototypeUntouched(() => {
    for (const [what, value, code] of hostile) {
      const read = readFragment(value);
      assertEquals(read.ok ? null : read.code, code, what);
    }
  });
  for (const word of PROTOTYPE_WORDS) {
    const read = readFragment(block({ id: word }));
    assertEquals(read.ok ? null : read.code, "invalid", word);
  }
});

Deno.test("fragment: a parent loop, a block twice and too much text in all are refused", () => {
  // Fragments written by hand, each breaking one rule of the whole.
  const frame = (id: string, parent: string | null) => ({
    id,
    kind: "frame",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent,
    collapsed: false,
    style: {},
  });
  const fragment = (blocks: unknown[]) => ({
    format: FRAGMENT_FORMAT,
    vault: 3,
    version: 1,
    origin: { board: null, bounds: { x: 0, y: 0, w: 100, h: 100 } },
    blocks,
    connectors: [],
  });
  const loop = readFragment(fragment([frame("a", "b"), frame("b", "a")]));
  assertEquals(
    loop.ok ? null : loop.message,
    "fragment.blocks[0].parent: frames cannot contain each other in a loop",
  );
  const self = readFragment(fragment([frame("a", "a")]));
  assertEquals(self.ok ? null : self.code, "invalid");
  const twice = readFragment(fragment([frame("a", null), frame("a", null)]));
  assertEquals(twice.ok ? null : twice.message, "fragment.blocks[1].id: a is there twice");
  const note = { ...frame("n", null), kind: "note", text: "x".repeat(1_000_000) };
  const many = Array.from({ length: 11 }, (_, index) => ({ ...note, id: `n${index}` }));
  const heavy = readFragment(fragment(many));
  assertEquals(
    heavy.ok ? null : heavy.message,
    `a fragment holds at most ${MAX_FRAGMENT_TEXT} characters`,
  );
});

Deno.test("fragment: a connector with an end outside is left out, a fragment's own bounds ignored", () => {
  const base = plainFragment();
  const read = readFragment({
    ...base,
    connectors: [{ id: "c1", from: "sticky", to: "elsewhere", label: "" }],
    origin: { board: null, bounds: { x: -5, y: -5, w: 1, h: 1 } },
  });
  assert(read.ok);
  assertEquals(read.fragment.connectors, []);
});

Deno.test("fragment: a copy past the board's edge is refused with the board's limits", () => {
  const fragment = fragmentFrom(sourceBoard(), ["sticky"]);
  const plan = copyOperations(fragment, placement(1e9, 0));
  assertEquals(plan.ok ? null : plan.code, "invalid");
  assert(!plan.ok && plan.message.includes("1000000000"));
});

Deno.test("fragment: new ids skip taken ones and keep to the id pattern", () => {
  const values = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1];
  let at = 0;
  const id = newCopyId("b", (taken) => taken === "baaaaaaaaaaaa", () => values[at++] ?? 2);
  assertEquals(id, "bbbbbbbbbbbbb");
});
