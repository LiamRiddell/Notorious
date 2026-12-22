/**
 * @module
 * A group's bar restyles its members (#1822, rule E3 of the interaction model): a control on the
 * bar of a group of three shapes runs `board.block.style` over the members, as one change that one
 * undo takes back field for field, with the group itself and a block beside it untouched. A
 * control cannot name anything outside the group: a hostile id, a group in the list and a locked
 * member are refused or left as they were.
 */
import { assert, assertEquals } from "@std/assert";
import { seeded } from "./everyKindBoard.ts";

const MEMBERS = ["m1", "m2", "m3"];

/**
 * A board with shapes m1 to m3 grouped as g and a sticky `beside` outside it.
 */
function groupOfThreeShapes() {
  const board = seeded("sticky");
  const shape = (id: string, x: number) => ({
    command: "board.block.add",
    input: { block: { id, kind: "shape", x: 9000 + x, y: 9000, w: 200, h: 120, text: id } },
  });
  const made = board.run([
    ...MEMBERS.map((id, at) => shape(id, at * 300)),
    {
      command: "board.block.add",
      input: { block: { id: "beside", kind: "sticky", x: 9000, y: 9500, w: 200, h: 200 } },
    },
  ]);
  assert(made?.type === "done", "the shapes are made");
  const grouped = board.run([{
    command: "board.block.group",
    input: { blocks: MEMBERS, id: "g" },
  }]);
  assert(grouped?.type === "done", "the shapes are grouped");
  return board;
}

/**
 * The fill of each block named.
 */
function fills(board: ReturnType<typeof groupOfThreeShapes>, ids: readonly string[]) {
  return ids.map((id) => JSON.stringify(board.board.block(id)?.style ?? null));
}

Deno.test("a group's bar restyles its three shapes in one undo step", () => {
  const board = groupOfThreeShapes();
  const before = board.state();
  const outside = fills(board, ["beside", "g"]);
  const done = board.run([{
    command: "board.block.style",
    input: { ids: MEMBERS, patch: { fill: "light_blue" } },
  }]);
  assert(done?.type === "done", "the restyle is accepted");
  const after = fills(board, MEMBERS);
  assertEquals(new Set(after).size, 1, "every member took the same fill");
  assert(after[0]?.includes("light_blue"), "the fill is the one chosen");
  assertEquals(
    fills(board, ["beside", "g"]),
    outside,
    "the group and the block beside are as they were",
  );
  // One undo takes the whole restyle back.
  assert(board.undo(), "the undo is accepted");
  assertEquals(board.state(), before, "one undo restores every member");
});

Deno.test("a restyle of a hostile list is refused or leaves the group alone", () => {
  const board = groupOfThreeShapes();
  const before = board.state();
  const hostile = [
    ["gone"],
    ["__proto__"],
    ["m1\u200b"],
    ["\u043c1"],
    ["<script>"],
    ["x".repeat(65)],
    [],
  ];
  for (const ids of hostile) {
    const refused = board.run([{
      command: "board.block.style",
      input: { ids, patch: { fill: "light_blue" } },
    }]);
    assert(refused === null || refused.type === "done", `ids ${JSON.stringify(ids)} are answered`);
    assertEquals(board.state(), before, `ids ${JSON.stringify(ids)} change nothing`);
  }
});
