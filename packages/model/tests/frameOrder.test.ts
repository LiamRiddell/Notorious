/**
 * @module
 * A frame's place in the board's order of frames (#139, ADR-0205): stored as `frameOrder` on a
 * frame only, set and taken away with `setFrameOrder`, read back only when it is a stacking key on
 * a kind that frames, left behind by a copy, and sorted by `inFrameOrder` (keyed frames by key,
 * then the rest in reading order). Schema 29 changes nothing in a board from before. Hostile: a
 * key of 10,000 characters, prototype words and look-alike characters as keys, a non-frame given
 * an order, and two replicas placing frames between one pair at once.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardError, CrdtDocument } from "../module.ts";
import { FRAME, inFrameOrder, inReadingOrder, keyBetween } from "../blocks.ts";
import { loroOf } from "../src/crdt.ts";
import { fragmentOf, plainFragmentSource } from "../src/fragment.ts";

/**
 * A board with frames f1 to f3 down the page and a note n inside f1.
 */
function framesBoard(): Board {
  const board = Board.create();
  for (const [at, id] of ["f1", "f2", "f3"].entries()) {
    board.addBlock({ id, kind: "frame", x: 0, y: at * 1_000, w: 800, h: 600 });
  }
  board.addBlock({ id: "n", kind: "note", x: 20, y: 20, w: 300, h: 200, parent: "f1" });
  board.commit();
  return board;
}

/**
 * The problem a board edit was refused with, or null when it was not.
 */
function refusal(run: () => void): string | null {
  try {
    run();
    return null;
  } catch (error) {
    if (error instanceof BoardError) return error.problem;
    throw error;
  }
}

Deno.test("frame order: a frame takes a key when added and when set, and loses it with null", () => {
  const board = framesBoard();
  board.addBlock({ id: "f4", kind: "frame", x: 0, y: 0, w: 100, h: 100, frameOrder: "V1" });
  assertEquals(board.block("f4")?.frameOrder, "V1");
  assertEquals(board.block("f1")?.frameOrder, undefined, "no key until one is given");
  board.setFrameOrder("f1", "V0");
  assertEquals(board.block("f1")?.frameOrder, "V0");
  assertEquals(board.fieldOf("f1", "frameOrder"), "V0");
  board.setFrameOrder("f1", null);
  assertEquals(board.block("f1")?.frameOrder, undefined);
  // Taking away a key a frame does not have changes nothing.
  board.setFrameOrder("f2", null);
  assertEquals(board.block("f2")?.frameOrder, undefined);
});

Deno.test("frame order: refused on a kind that does not frame, a missing block and a bad key", () => {
  const board = framesBoard();
  assertEquals(refusal(() => board.setFrameOrder("n", "V1")), "bad_block");
  assertEquals(refusal(() => board.setFrameOrder("n", null)), "bad_block");
  assertEquals(refusal(() => board.setFrameOrder("gone", "V1")), "missing");
  assertEquals(
    refusal(() =>
      board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 9, h: 9, frameOrder: "V1" })
    ),
    "bad_block",
  );
  assertEquals(board.block("s"), undefined, "a refused block leaves nothing behind");
  // A key of 10,000 characters, an empty key, spaces, look-alike characters and script.
  for (const key of ["V".repeat(10_000), "", "V 1", "V1​", "В", "<script>", "a/b"]) {
    assertEquals(refusal(() => board.setFrameOrder("f1", key)), "bad_z", JSON.stringify(key));
  }
  // Not a string at all, as a hostile caller sends it.
  const hostile: unknown[] = [1, true, {}, [], undefined];
  for (const key of hostile) {
    assertEquals(refusal(() => Reflect.apply(board.setFrameOrder, board, ["f1", key])), "bad_z");
  }
  assertEquals(board.block("f1")?.frameOrder, undefined);
});

Deno.test("frame order: a stored key is read only on a frame, and only when it is a key", () => {
  const board = framesBoard();
  const blocks = loroOf(board.document).getMap("blocks");
  const note = blocks.get("n");
  const frame = blocks.get("f2");
  assert(note instanceof LoroMap && frame instanceof LoroMap);
  note.set("frameOrder", "V1");
  frame.set("frameOrder", "not a key!");
  board.commit();
  assertEquals(board.block("n")?.frameOrder, undefined, "a note has no place among frames");
  assertEquals(board.block("f2")?.frameOrder, undefined, "a malformed key reads as none");
});

Deno.test("frame order: hostile: prototype words as frame ids sort as any other", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    for (
      const [at, word] of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word))
        .entries()
    ) {
      board.addBlock({ id: word, kind: "frame", x: at, y: 0, w: 100, h: 100, frameOrder: "V1" });
    }
    const sorted = inFrameOrder([...board.blocks().values()]);
    assertEquals(sorted.map((block) => block.id), sorted.map((block) => block.id).toSorted());
  });
});

Deno.test("frame order: keyed frames first by key, ties by id, then the rest in reading order", () => {
  assertEquals(inFrameOrder([]), []);
  const order = inFrameOrder([
    { id: "late", x: 0, y: 0 },
    { id: "b", x: 0, y: 900, frameOrder: "V2" },
    { id: "a", x: 0, y: 500, frameOrder: "V2" },
    { id: "first", x: 900, y: 900, frameOrder: "U9" },
    { id: "left", x: 0, y: 30 },
    { id: "right", x: 500, y: 0 },
  ]);
  assertEquals(order.map((frame) => frame.id), ["first", "a", "b", "late", "left", "right"]);
  // Without a key the order is reading order, as before frame order.
  const unkeyed = [{ id: "x", x: 0, y: 900 }, { id: "y", x: 0, y: 0 }];
  assertEquals(inFrameOrder(unkeyed), inReadingOrder(unkeyed));
});

Deno.test("frame order: a copy of a frame leaves its place with the board it came from", () => {
  const board = framesBoard();
  board.setFrameOrder("f1", "V1");
  const blocks = [...board.blocks().values()];
  const copied = fragmentOf(plainFragmentSource(blocks, []), ["f1"], null);
  assert(copied.ok);
  const frame = copied.fragment.blocks.find((block) => block.id === "f1");
  assert(frame !== undefined);
  assertEquals("frameOrder" in frame, false);
});

Deno.test("frame order: two replicas placing frames between one pair merge to one order", () => {
  const left = framesBoard();
  left.setFrameOrder("f1", "V1");
  left.setFrameOrder("f3", "V3");
  left.commit();
  const document = CrdtDocument.create();
  document.import(left.document.exportSnapshot());
  const right = Board.open(document);
  // Both put a frame between f1 and f3 with the same key, and both move f2 there.
  const middle = keyBetween("V1", "V3");
  assert(middle !== null);
  left.setFrameOrder("f2", middle);
  left.addBlock({ id: "fl", kind: "frame", x: 0, y: 0, w: 9, h: 9, frameOrder: middle });
  left.commit();
  right.setFrameOrder("f2", keyBetween("V1", middle) ?? "");
  right.addBlock({ id: "fr", kind: "frame", x: 0, y: 0, w: 9, h: 9, frameOrder: middle });
  right.commit();
  left.document.import(right.document.exportSince(null));
  right.document.import(left.document.exportSince(null));
  const ids = (board: Board) =>
    inFrameOrder([...board.blocks().values()].filter((block) => block.kind === FRAME.kind)).map((
      block,
    ) => block.id);
  assertEquals(ids(left), ids(right), "both replicas read one order");
  assertEquals(ids(left)[0], "f1");
  assertEquals(ids(left).at(-1), "f3");
});
