/**
 * @module
 * The board of one group of 5,000 members (../harness/oneGroupFixture.ts, #1822): one group, 5,000
 * blocks that name it, the group's box the box round them, no results, every id distinct.
 */
import { assert, assertEquals } from "@std/assert";
import { ONE_GROUP_MEMBERS, oneGroupBoard } from "../harness/oneGroupFixture.ts";

Deno.test("one group board: a group and 5,000 members, the group's box round them", () => {
  const board = oneGroupBoard();
  assertEquals(board.blocks.length, ONE_GROUP_MEMBERS + 1);
  const groups = board.blocks.filter((block) => block.kind === "group");
  assertEquals(groups.length, 1);
  const group = groups[0];
  assert(group !== undefined);
  const members = board.blocks.filter((block) => block.parent === group.id);
  assertEquals(members.length, ONE_GROUP_MEMBERS);
  for (const member of members) {
    assert(member.x >= group.x && member.y >= group.y, member.id);
    assert(member.x + member.w <= group.x + group.w && member.y + member.h <= group.y + group.h);
  }
  assertEquals(new Set(board.blocks.map((block) => block.id)).size, board.blocks.length);
  assertEquals(board.results, []);
});

Deno.test("one group board: made twice, it is the same board", () => {
  assertEquals(oneGroupBoard().blocks, oneGroupBoard().blocks);
});
