/**
 * @module
 * A pasted board address makes a board link (#1882, board-link.md §4): `notorious://boards/{id}`,
 * plain or dropped, adds one board link pointing at that board, centered on the point and in the
 * frame there, as `board.block.add` with its `target` would, in one change. As it is (Ctrl+Shift+V)
 * or as lines it stays text; a block link, a look-alike, an extra part, a prototype name, another
 * scheme, a huge paste or a thousand addresses at once are no board address.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { readBoardAddress } from "@notorious/protocol/blockLink";
import { clipboardOperations, type ClipboardPlace, pastedBoard } from "@notorious/commands";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A place with a frame around the middle, making ids in turn.
 */
function place(): ClipboardPlace {
  let next = 0;
  return {
    frameAt: (x, y) => Math.abs(x) < 1000 && Math.abs(y) < 1000 ? "f1" : null,
    newId: () => `b${++next}`,
  };
}

/**
 * The blocks a paste of `input` adds at the middle: kind, place, frame and target.
 */
function added(input: { text?: string; url?: string; asIs?: boolean; as?: "lines" | "text" }) {
  return clipboardOperations({ ...input, at: { x: 0, y: 0 } }, place()).operations.flatMap(
    (operation) =>
      operation.action === "add"
        ? [[operation.block.kind, operation.block.parent ?? null, operation.block.target ?? null]]
        : [],
  );
}

Deno.test("pasted board: a board's address makes one board link at the point, in the frame there", () => {
  assertEquals(added({ text: `  notorious://boards/${BOARD}\n` }), [["boardLink", "f1", BOARD]]);
  assertEquals(added({ url: `notorious://boards/${BOARD}/` }), [["boardLink", "f1", BOARD]]);
  const plan = clipboardOperations(
    { text: `notorious://boards/${BOARD}`, at: { x: 0, y: 0 } },
    place(),
  );
  assertEquals(plan.created, ["b1"], "one block, selected after the paste");
  const add = plan.operations.find((operation) => operation.action === "add");
  // Centered on the point, at the board link's own size.
  assertEquals(add?.action === "add" ? [add.block.x, add.block.y, add.block.w, add.block.h] : [], [
    -160,
    -110,
    320,
    220,
  ]);
});

Deno.test("pasted board: as it is or as lines it stays text, and a block link is not a board", () => {
  assertEquals(added({ text: `notorious://boards/${BOARD}`, asIs: true }).map((row) => row[0]), [
    "note",
  ]);
  assertEquals(added({ text: `notorious://boards/${BOARD}`, as: "lines" }).map((row) => row[0]), [
    "sticky",
  ]);
  assertEquals(
    pastedBoard({ text: `notorious://boards/${BOARD}/blocks/b1`, at: { x: 0, y: 0 } }),
    undefined,
  );
  assertEquals(readBoardAddress(`notorious://boards/${BOARD}/blocks/b1`), undefined);
});

Deno.test("pasted board: hostile addresses are no board, and nothing is made from them", () => {
  for (
    const text of [
      `notorious://boards/${BOARD}?x=1`,
      `notorious://boards/${BOARD}#top`,
      `notorious://boards/${BOARD}/extra`,
      `notorious://boards/${BOARD.toLowerCase()}`,
      `notorious://boards/${BOARD.slice(0, -1)}О`,
      `notorious://boards/${"0".repeat(100_000)}`,
      "notorious://boards/__proto__",
      "notorious://boards/constructor",
      `javascript:notorious://boards/${BOARD}`,
      `file:///notorious://boards/${BOARD}`,
      `https://notorious/boards/${BOARD}`,
      Array.from({ length: 1_000 }, () => `notorious://boards/${BOARD}`).join("\n"),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(readBoardAddress(text), undefined, text.slice(0, 60));
    assertEquals(added({ text }).filter((row) => row[0] === "boardLink"), [], text.slice(0, 60));
  }
  for (const value of [undefined, null, 7, {}, [`notorious://boards/${BOARD}`]]) {
    assertEquals(readBoardAddress(value), undefined, String(value));
  }
});
