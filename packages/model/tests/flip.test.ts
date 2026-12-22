/**
 * @module
 * Flips in the model (#163, ADR-0218): which kinds flip, a block's flags as the board stores, reads
 * and refuses them, the schema step that brought them, two replicas flipping one block at once, a
 * fragment and a copy carrying them, the history reading them, every export writing them, and a
 * flipped shape's outline mirrored.
 */
import "#sticky-kind";
import { KNOWN_KINDS } from "./knownKinds.ts";
// The shape is the shapes plugin's kind (ADR-0385), joined here as a stand-in.
import { STAND_IN_SHAPE } from "./shapeStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { present, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { flipField, readFlip } from "@notorious/protocol";
import {
  Board,
  BoardError,
  boardToJsonCanvas,
  CrdtDocument,
  fragmentOf,
  importJsonCanvas,
  readFragment,
} from "../module.ts";
import { copyOperations, plainFragmentSource } from "../fragment.ts";
import {
  BLOCK_KINDS,
  blockDefinition,
  flipText,
  outlineHits,
  outlineOf,
  shapeOutline,
} from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import { readArchivedBlock } from "../src/boardHistoryArchive.ts";

/**
 * A board with a shape a, a second shape i, a text block t and a sticky s. The image flips too,
 * as the images plugin's definition says (ADR-0388); its flips are tested with the app's
 * composition (`apps/desktop/plugins/tests/imageModel.test.ts`).
 */
function flippable(): Board {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "shape", x: 0, y: 0, w: 200, h: 100, text: "Decide" });
  board.addBlock({ id: "i", kind: "shape", x: 300, y: 0, w: 400, h: 300 });
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 300, w: 180, h: 42, text: "Caption" });
  board.addBlock({ id: "s", kind: "sticky", x: 800, y: 0, w: 220, h: 200 });
  return board;
}

/**
 * The block's map as stored.
 */
function stored(board: Board, id: string): LoroMap {
  const map = loroOf(board.document).getMap("blocks").get(id);
  assert(map instanceof LoroMap, id);
  return map;
}

Deno.test("flip: no shared kind flips; stickies, notes, frames, text, links, drawings and groups do not", () => {
  // The shape and the image flip, as the shapes and images plugins' definitions say (ADR-0385,
  // ADR-0388); the shape's stand-in flips as the plugin's does.
  const flips = BLOCK_KINDS.filter((kind) => blockDefinition(kind)?.flips === true);
  assertEquals(flips, ["shape"]);
  assertEquals(blockDefinition("shape"), STAND_IN_SHAPE);
  for (const kind of KNOWN_KINDS) {
    const definition = blockDefinition(kind);
    assert(definition !== undefined);
    assert(!(definition.flips && definition.layer === "container"), kind);
  }
});

Deno.test("flip: the protocol reads only a stored true as flipped, and names each axis's flag", () => {
  assertEquals(readFlip(true), true);
  for (const value of [...VALUE_EDGES, false, "true", 1]) {
    if (value === true) continue;
    assertEquals(readFlip(value), false, typeof value);
  }
  assertEquals([flipField("horizontal"), flipField("vertical")], ["flipX", "flipY"]);
});

Deno.test("flip: a new block is not flipped and stores no key; a flip reads back and back again", () => {
  const board = flippable();
  assertEquals([board.block("a")?.flipX, board.block("a")?.flipY], [undefined, undefined]);
  assertEquals(stored(board, "a").get("flipX"), undefined);
  board.flipBlock("a", { flipX: true });
  board.flipBlock("i", { flipX: true, flipY: true });
  assertEquals([board.block("a")?.flipX, board.block("a")?.flipY], [true, undefined]);
  assertEquals([board.block("i")?.flipX, board.block("i")?.flipY], [true, true]);
  // A flag left out stays as it is; false takes the key away.
  board.flipBlock("i", { flipY: false });
  assertEquals([board.block("i")?.flipX, board.block("i")?.flipY], [true, undefined]);
  assertEquals(stored(board, "i").get("flipY"), undefined);
  board.flipBlock("a", { flipX: false });
  assertEquals(Object.hasOwn(board.block("a") ?? {}, "flipX"), false);
  assertEquals(board.block("a")?.x, 0, "its place stays");
  // Added flipped, it reads flipped; added with false, it stores nothing.
  board.addBlock({ id: "b", kind: "shape", x: 0, y: 0, w: 10, h: 10, flipY: true });
  board.addBlock({ id: "c", kind: "shape", x: 0, y: 0, w: 10, h: 10, flipX: false });
  assertEquals(board.block("b")?.flipY, true);
  assertEquals(stored(board, "c").get("flipX"), undefined);
});

Deno.test("hostile: a flip on a kind that does not flip, or a flag that is not true or false, is refused", () => {
  const board = flippable();
  // A text block and a sticky refuse either flag, false included, naming their kind.
  for (const id of ["t", "s"]) {
    for (const flags of [{ flipX: true }, { flipY: false }]) {
      const error = assertThrows(() => board.flipBlock(id, flags), BoardError);
      assertEquals(error.problem, "bad_block");
      assert(error.message.includes("does not flip"), error.message);
    }
  }
  const sticky = { id: "x", kind: "sticky" as const, x: 0, y: 0, w: 10, h: 10, flipX: true };
  assertEquals(assertThrows(() => board.addBlock(sticky), BoardError).problem, "bad_block");
  assertEquals(board.block("x"), undefined, "a refused add leaves nothing behind");
  for (const value of [...VALUE_EDGES, "true", 1]) {
    if (value === undefined || typeof value === "boolean") continue;
    const error = assertThrows(
      () => Reflect.apply(board.flipBlock, board, ["a", { flipX: value }]),
      BoardError,
    );
    assertEquals(error.problem, "bad_number", typeof value);
  }
  const gone = assertThrows(() => board.flipBlock("gone", { flipX: true }), BoardError);
  assertEquals(gone.problem, "missing");
  for (const word of PROTOTYPE_WORDS) {
    const error = assertThrows(() => board.flipBlock(word, { flipX: true }), BoardError);
    assertEquals(error.problem, "missing", word);
  }
  assertEquals(Object.hasOwn(Object.prototype, "flipX"), false);
  assertEquals(board.block("a")?.flipX, undefined, "nothing refused changed the shape");
});

Deno.test("flip: a stored flag that is hostile reads as not flipped, and is never rewritten", () => {
  const board = flippable();
  const shape = stored(board, "a");
  for (const value of ["true", 1, null, {}, [true]]) {
    shape.set("flipX", value);
    board.commit();
    assertEquals(board.block("a")?.flipX, undefined, String(value));
  }
  shape.set("flipX", "true");
  board.commit();
  board.moveBlock("a", 5, 5);
  assertEquals(shape.get("flipX"), "true", "a read and another edit leave it as stored");
  // A sticky that holds one, which a hostile or newer document may write, reads as not flipped.
  stored(board, "s").set("flipX", true);
  board.commit();
  assertEquals(Object.hasOwn(board.block("s") ?? {}, "flipX"), false);
});

Deno.test("flip: two replicas flipping one block at once settle on one value, keeping the other edits", () => {
  const first = flippable();
  const copy = CrdtDocument.create();
  copy.import(first.document.exportSince(null));
  const second = Board.open(copy);
  first.flipBlock("a", { flipX: true });
  first.commit();
  second.flipBlock("a", { flipY: true });
  second.resizeBlock("a", 300, 150);
  second.commit();
  first.document.import(second.document.exportSince(null));
  second.document.import(first.document.exportSince(null));
  assertEquals(first.block("a"), second.block("a"));
  assertEquals([first.block("a")?.flipX, first.block("a")?.flipY], [true, true]);
  assertEquals(first.block("a")?.w, 300, "the other replica's resize is kept");
});

Deno.test("flip: a fragment and its copy keep the flags; a fragment without them still reads", () => {
  const board = flippable();
  board.flipBlock("a", { flipX: true });
  // The copy carries the shape's flag, and the sticky's none.
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["a", "s"], null);
  assert(made.ok);
  assertEquals(made.fragment.blocks.find((block) => block.id === "a")?.flipX, true);
  assertEquals(made.fragment.blocks.find((block) => block.id === "s")?.flipX, undefined);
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
  const target = Board.create();
  for (const operation of copied.operations) {
    if (operation.action === "add") target.addBlock(operation.block);
  }
  const shape = [...target.blocks().values()].find((block) => block.kind === "shape");
  assertEquals(shape?.flipX, true, "pasted onto another board, the shape comes in flipped");
  const blocks = made.fragment.blocks.map(({ flipX: _x, ...rest }) => rest);
  assert(readFragment({ ...made.fragment, blocks }).ok);
});

Deno.test("hostile: a fragment's sticky with a flip, or a flag that is not true or false, is refused", () => {
  const board = flippable();
  const made = fragmentOf(plainFragmentSource([...board.blocks().values()], []), ["a", "s"], null);
  assert(made.ok);
  const sticky = made.fragment.blocks.map((block) =>
    block.kind === "sticky" ? { ...block, flipY: false } : block
  );
  const refused = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks: sticky })));
  assert(!refused.ok);
  assertEquals(refused.code, "bad_block");
  for (const flipX of ["true", 1, null, {}]) {
    const blocks = made.fragment.blocks.map((block) =>
      block.kind === "shape" ? { ...block, flipX } : block
    );
    const read = readFragment(JSON.parse(JSON.stringify({ ...made.fragment, blocks })));
    assert(!read.ok, String(flipX));
    assertEquals(read.code, "invalid", String(flipX));
  }
});

Deno.test("flip: the history reads a flipped block as the board does", () => {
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
  assertEquals(readArchivedBlock("a", { ...archived, flipX: true })?.flipX, true);
  assertEquals(readArchivedBlock("a", archived)?.flipX, undefined);
  assertEquals(readArchivedBlock("a", { ...archived, flipY: false })?.flipY, undefined);
  assertEquals(
    readArchivedBlock("a", { ...archived, kind: "sticky", flipX: true })?.flipX,
    undefined,
  );
});

Deno.test("flip: JSON Canvas writes the box as stored with its flags, read back; CSV carries them", () => {
  const board = flippable();
  board.flipBlock("a", { flipX: true });
  board.flipBlock("i", { flipX: true, flipY: true });
  const exported = {
    name: "Board",
    blocks: [...board.blocks().values()],
    connectors: [],
    results: new Map(),
  };
  const file = JSON.parse(boardToJsonCanvas(exported));
  const node = file.nodes.find((each: { id: string }) => each.id === "a");
  assertEquals([node.x, node.y, node.width, node.height], [0, 0, 200, 100]);
  assertEquals([node.notoriousFlipX, node.notoriousFlipY], [true, undefined]);
  const sticky = file.nodes.find((each: { id: string }) => each.id === "s");
  assertEquals(sticky.notoriousFlipX, undefined);
  const imported = importJsonCanvas(JSON.stringify(file));
  assert(imported.ok);
  const shape = imported.blocks.find((block) => block.kind === "shape");
  assertEquals([shape?.flipX, shape?.flipY], [true, undefined]);
  // A flag on a node of a kind that does not flip is not read.
  sticky.notoriousFlipX = true;
  const again = importJsonCanvas(JSON.stringify(file));
  assert(again.ok);
  assertEquals(again.blocks.find((block) => block.kind === "sticky")?.flipX, undefined);
  // A kind's CSV writes its flips as `flipText` says; the shape's own column is the shapes
  // plugin's writer (its exports test).
  assertEquals(flipText(present(board.block("a"), "the shape")), "horizontal");
  assertEquals(flipText(present(board.block("i"), "the second shape")), "both");
  assertEquals(
    [flipText({}), flipText({ flipY: true }), flipText({ flipX: true, flipY: true })],
    ["", "vertical", "both"],
  );
});

Deno.test("flip: a flipped shape's outline, text box and hits mirror inside the same box", () => {
  const triangle = { kind: "shape", x: 0, y: 0, w: 100, h: 100, style: { shape: "triangle" } };
  const upright = outlineOf(triangle);
  const down = outlineOf({ ...triangle, flipY: true });
  // The triangle's apex is at the top upright and at the bottom flipped.
  assertEquals(Math.min(...upright.polygon.map((point) => point.y)), 0);
  assert(down.polygon.every((point, at) => point.y === 100 - (upright.polygon[at]?.y ?? 0)));
  assertEquals(down.textBox.y, 100 - upright.textBox.y - upright.textBox.h);
  // A point inside near the base hits upright, and the mirrored one hits flipped.
  assert(outlineHits(triangle, { x: 10, y: 95 }, 0));
  assert(!outlineHits({ ...triangle, flipY: true }, { x: 10, y: 95 }, 0));
  assert(outlineHits({ ...triangle, flipY: true }, { x: 10, y: 5 }, 0));
  // An arrow mirrored left to right points the other way.
  const right = shapeOutline("right_arrow", 200, 100);
  const left = shapeOutline("right_arrow", 200, 100, 0, true, false);
  assert(left.polygon.every((point, at) => point.x === 200 - (right.polygon[at]?.x ?? 0)));
  assert(left !== right, "kept apart from the upright outline");
  assertEquals(shapeOutline("right_arrow", 200, 100, 0, true, false), left, "and kept");
  // Any other kind is its rectangle, flipped or not.
  assertEquals(outlineOf({ kind: "sticky", x: 0, y: 0, w: 10, h: 10, flipX: true }).polygon, [
    ...outlineOf({ kind: "sticky", x: 0, y: 0, w: 10, h: 10 }).polygon,
  ]);
});
