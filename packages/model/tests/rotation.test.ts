/**
 * @module
 * Rotation in the model (ADR-0104): which kinds turn, a block's angle as the board stores, reads
 * and refuses it, the schema step that brought it, two replicas turning one block at once, a
 * fragment and a copy carrying it, the history reading it, and every export writing it.
 */
import "#sticky-kind";
import { KNOWN_KINDS } from "./knownKinds.ts";
// The shape is the shapes plugin's kind (ADR-0385), joined here as a stand-in.
import { STAND_IN_SHAPE } from "./shapeStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { normalizeRotation, readRotation } from "@notorious/protocol";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  boardToMarkdown,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import { BLOCK_KINDS, blockDefinition, TEXT } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import { readArchivedBlock } from "../src/boardHistoryArchive.ts";

/**
 * A board with a shape a, a text block t and a sticky s.
 */
function turnable(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "shape", x: 0, y: 0, w: 200, h: 100, text: "Decide" });
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 300, w: 180, h: 42, text: "Caption" });
  board.addBlock({ id: "s", kind: "sticky", x: 400, y: 0, w: 220, h: 200 });
  return board;
}

/**
 * Block `id`'s angle as read, 0 for none.
 */
function angle(board: Board, id: string): number {
  return board.block(id)?.rotation ?? 0;
}

Deno.test("rotation: shapes and text turn; notes, stickies, board links and frames do not", () => {
  // A shape and an image turn, as the shapes and images plugins' definitions say (ADR-0385,
  // ADR-0388); the shape's stand-in turns as the plugin's does.
  const turns = BLOCK_KINDS.filter((kind) => blockDefinition(kind)?.rotatable === true);
  assertEquals(turns.toSorted(), ["shape", "textBlock"]);
  assertEquals([STAND_IN_SHAPE.rotatable, TEXT.rotatable], [true, true]);
  for (const kind of KNOWN_KINDS) {
    const definition = blockDefinition(kind);
    assert(definition !== undefined);
    assert(!(definition.rotatable && definition.layer === "container"), kind);
  }
});

Deno.test("rotation: normalized to (-180, 180], and anything that is no finite number reads 0", () => {
  // Each angle given and the angle it is stored as.
  const cases: Array<[number, number]> = [
    [0, 0],
    [-0, 0],
    [180, 180],
    [-180, 180],
    [540, 180],
    [-540, 180],
    [360, 0],
    [720, 0],
    [190, -170],
    [-190, 170],
    [45.5, 45.5],
    [1e6, normalizeRotation(1e6)],
  ];
  // Never -0, and always inside the range.
  for (const [given, expected] of cases) {
    const turned = normalizeRotation(given);
    assertEquals(turned, expected, String(given));
    assert(Object.is(turned, -0) === false, String(given));
    assert(turned > -180 && turned <= 180, String(given));
  }
  for (const value of [NaN, Infinity, -Infinity]) assertEquals(normalizeRotation(value), 0);
  for (const value of [...VALUE_EDGES, NaN, "30", 30n]) {
    const read = readRotation(value);
    assert(read > -180 && read <= 180, typeof value);
  }
  assertEquals(readRotation("30"), 0);
  assertEquals(readRotation(-180), 180);
});

Deno.test("rotation: a new block is not turned and stores no key; a turn reads back", () => {
  const board = turnable();
  assertEquals(angle(board, "a"), 0);
  assertEquals(Object.hasOwn(board.block("a") ?? {}, "rotation"), false);
  assertEquals(board.fieldOf("a", "rotation"), null);
  board.rotateBlock("a", 30);
  board.rotateBlock("t", -45.5);
  assertEquals([angle(board, "a"), angle(board, "t")], [30, -45.5]);
  assertEquals(board.fieldOf("a", "rotation"), 30);
  // Place and size are untouched.
  const shape = board.block("a");
  assertEquals([shape?.x, shape?.y, shape?.w, shape?.h], [0, 0, 200, 100]);
  // 540 is stored as 180, -0 and 360 as no key.
  board.rotateBlock("a", 540);
  assertEquals(board.fieldOf("a", "rotation"), 180);
  board.rotateBlock("a", -0);
  assertEquals(board.fieldOf("a", "rotation"), null);
  board.rotateBlock("a", 90);
  board.rotateBlock("a", 360);
  assertEquals(board.fieldOf("a", "rotation"), null);
  // A block added turned reads its angle, turned into the range.
  board.addBlock({ id: "b", kind: "shape", x: 0, y: 0, w: 10, h: 10, rotation: -180 });
  assertEquals(angle(board, "b"), 180);
});

Deno.test("hostile: a turn on a kind that does not turn, or an angle that is no number, is refused", () => {
  const board = turnable();
  // A sticky refuses every angle, 0 included, naming its kind.
  for (const id of ["s"]) {
    for (const rotation of [30, 0, -180]) {
      const error = assertThrows(() => board.rotateBlock(id, rotation), BoardError);
      assertEquals(error.problem, "bad_block");
      assert(error.message.includes("a sticky does not turn"), error.message);
    }
  }
  for (const kind of ["note", "sticky", "frame"] as const) {
    const error = assertThrows(
      () => board.addBlock({ id: "x", kind, x: 0, y: 0, w: 320, h: 200, rotation: 10 }),
      BoardError,
    );
    assertEquals(error.problem, "bad_block", kind);
    assertEquals(board.hasBlock("x"), false, "a refused block leaves nothing behind");
  }
  // Angles that are no finite number, or too large, and values that are no number at all.
  for (const rotation of [NaN, Infinity, -Infinity, 1e7, -1e7, Number.MAX_VALUE]) {
    const error = assertThrows(() => board.rotateBlock("a", rotation), BoardError);
    assertEquals(error.problem, "bad_number", String(rotation));
  }
  for (const rotation of [...VALUE_EDGES.filter((value) => typeof value !== "number"), "30"]) {
    const error = assertThrows(
      () => Reflect.apply(board.rotateBlock, board, ["a", rotation]),
      BoardError,
    );
    assertEquals(error.problem, "bad_number", typeof rotation);
  }
  for (const word of PROTOTYPE_WORDS) {
    const error = assertThrows(() => board.rotateBlock(word, 30), BoardError);
    assertEquals(error.problem, "missing", word);
  }
  assertEquals(angle(board, "a"), 0);
  assertEquals(Object.hasOwn(Object.prototype, "rotation"), false);
});

Deno.test("rotation: a stored angle that is hostile reads as near or none, and is never rewritten", () => {
  const board = turnable();
  const blocks = loroOf(board.document).getMap("blocks");
  const shape = blocks.get("a");
  const sticky = blocks.get("s");
  assert(shape instanceof LoroMap && sticky instanceof LoroMap);
  // Each stored value reads as the angle beside it, turned into the range.
  const stored: Array<[number | string | boolean | null, number]> = [
    [900, 180],
    ["30", 0],
    [null, 0],
    [true, 0],
    [-1e300, -1e300 % 360],
  ];
  for (const [value, read] of stored) {
    shape.set("rotation", value);
    board.commit();
    assertEquals(angle(board, "a"), normalizeRotation(read), String(value));
  }
  shape.set("rotation", "30");
  board.commit();
  board.moveBlock("a", 5, 5);
  assertEquals(shape.get("rotation"), "30", "a read and another edit leave it as stored");
  // A sticky that holds one, which a hostile or newer document may write, reads as not turned.
  sticky.set("rotation", 45);
  board.commit();
  assertEquals(Object.hasOwn(board.block("s") ?? {}, "rotation"), false);
});

Deno.test("rotation: two replicas turning one block at once settle on one angle", () => {
  const first = turnable();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.rotateBlock("a", 30);
  first.commit();
  second.rotateBlock("a", -60);
  second.resizeBlock("a", 300, 150);
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.block("a"), second.block("a"));
  assert([30, -60].includes(angle(first, "a")));
  assertEquals(first.block("a")?.w, 300, "the other replica's resize is kept");
});

Deno.test("rotation: a fragment and its copy keep the angle; a fragment without them still reads", () => {
  const board = turnable();
  board.rotateBlock("a", 120);
  // The copy carries the angle, and a sticky's carries none.
  const made = fragmentOf(
    plainFragmentSource([...board.blocks().values()], []),
    ["a", "s"],
    null,
  );
  assert(made.ok);
  assertEquals(made.fragment.blocks.find((block) => block.id === "a")?.rotation, 120);
  assertEquals(made.fragment.blocks.find((block) => block.id === "s")?.rotation, undefined);
  const read = readFragment(JSON.parse(JSON.stringify(made.fragment)));
  assert(read.ok);
  let next = 0;
  const copied = copyOperations(read.fragment, {
    dx: 10,
    dy: 10,
    newId: (letter) => `${letter}${next++}`,
    frameFor: () => null,
  });
  assert(copied.ok);
  // Pasted onto another board, the shape comes in turned.
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const shape = [...target.blocks().values()].find((block) => block.kind === "shape");
  assertEquals(shape?.rotation, 120);
  const blocks = made.fragment.blocks.map(({ rotation: _r, ...rest }) => rest);
  assert(readFragment({ ...made.fragment, blocks }).ok);
});

Deno.test("hostile: a fragment's sticky with a rotation, or an angle out of range, is refused", () => {
  const board = turnable();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["a", "s"], null);
  assert(made.ok);
  const sticky = made.fragment.blocks.map((block) =>
    block.kind === "sticky" ? { ...block, rotation: 30 } : block
  );
  const refused = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks: sticky })));
  assert(!refused.ok);
  assertEquals(refused.code, "bad_block");
  for (const rotation of [181, -181, "30", null, 1e300]) {
    const blocks = made.fragment.blocks.map((block) =>
      block.kind === "shape" ? { ...block, rotation } : block
    );
    const read = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks })));
    assert(!read.ok, String(rotation));
    assertEquals(read.code, "invalid", String(rotation));
  }
});

Deno.test("rotation: the history reads a turned block as the board does", () => {
  const archived = {
    kind: "shape",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    parent: null,
    collapsed: false,
    style: {},
  };
  assertEquals(readArchivedBlock("a", { ...archived, rotation: 540 })?.rotation, 180);
  assertEquals(readArchivedBlock("a", archived)?.rotation, undefined);
  assertEquals(
    readArchivedBlock("a", { ...archived, kind: "sticky", rotation: 30 })?.rotation,
    undefined,
  );
});

Deno.test("rotation: JSON Canvas writes the unturned node with its angle; Markdown and CSV carry it", () => {
  const board = turnable();
  board.rotateBlock("a", 30);
  board.rotateBlock("t", -90);
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const node = file.nodes.find((each: { id: string }) => each.id === "a");
  assertEquals([node.x, node.y, node.width, node.height], [0, 0, 200, 100]);
  assertEquals(node.notoriousRotation, 30);
  const sticky = file.nodes.find((each: { id: string }) => each.id === "s");
  assertEquals(Object.hasOwn(sticky, "notoriousRotation"), false);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const byKind = (kind: string) => imported.blocks.find((block) => block.kind === kind);
  assertEquals([byKind("shape")?.rotation, byKind("textBlock")?.rotation], [30, -90]);
  assertEquals(byKind("sticky")?.rotation, undefined);
  // What other tools or hostile files write there reads as not turned, or turned into range.
  for (const value of [...PROTOTYPE_WORDS, "30", null, [], { degrees: 30 }, 900]) {
    node.notoriousRotation = value;
    const read = importJsonCanvas(JSON.stringify(file));
    assert(read.ok);
    const shape = read.blocks.find((block) => block.kind === "shape");
    assertEquals(shape?.rotation, value === 900 ? 180 : undefined, String(value));
  }
  const markdown = boardToMarkdown(exported).map((written) => written.text).join("\n");
  assert(markdown.includes("Caption <!-- turned -90° -->"), markdown);
  // A shape's own Markdown and CSV are the shapes plugin's writers (its exports test).
  const textCsv = TEXT.formats.csv;
  assert("row" in textCsv);
  const text = board.block("t");
  assert(text !== undefined);
  assertEquals(textCsv.row(text), ["Caption", "-90"]);
});

Deno.test("rotation: a block added unturned writes no rotation, one turned writes its angle", () => {
  const board = Board.create();
  const operations = () => loroOf(board.document).opCount();
  const before = operations();
  board.addBlock({ id: "flat", kind: "shape", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  const flat = operations() - before;
  board.addBlock({ id: "turned", kind: "shape", x: 0, y: 0, w: 100, h: 100, rotation: 30 });
  board.commit();
  // The turned one writes one operation more: its angle. No operation takes away what is not there.
  assertEquals(operations() - before - flat, flat + 1);
  assertEquals(board.block("flat")?.rotation, undefined);
  assertEquals(board.block("turned")?.rotation, 30);
  assertEquals(board.fieldOf("flat", "rotation"), null);
});
