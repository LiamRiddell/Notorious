/**
 * @module
 * Groups on the fake board (#188, ADR-0126): grouping adds a group round blocks that share a
 * frame and stacks them as one run under it, ungrouping lifts the members a level, and after
 * every run a group fits its members or goes with fewer than two, as the core keeps them.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { GROUP } from "@notorious/model/blocks";
import { FakeBoard } from "../harness/fakeBoard/fakeBoard.ts";
import { smallBoard } from "../harness/fixtures/baseBoards.ts";

/**
 * The small board with Budget and Days off grouped as `g`.
 */
function grouped(): FakeBoard {
  const board = new FakeBoard(smallBoard());
  const call = {
    command: "board.block.group",
    input: { blocks: ["note-budget", "note-days"], id: "g" },
  };
  assert(board.run([call]), "the two notes group");
  return board;
}

Deno.test("fake groups: a group holds its members, in their frame, fitted round them", () => {
  const board = grouped();
  const made = board.block("g");
  assertEquals(made?.kind, GROUP.kind);
  assertEquals(made?.parent, "frame-trip");
  assertEquals([made?.x, made?.y, made?.w, made?.h], [40, 60, 660, 260]);
  assertEquals(board.block("note-budget")?.parent, "g");
  assertEquals(board.block("note-days")?.parent, "g");
  // The members stack together, directly under the group's own key.
  const [budget, days, group] = ["note-budget", "note-days", "g"].map((id) => board.block(id)?.z);
  assert(budget !== undefined && days !== undefined && group !== undefined);
  assert(budget < group && days < group, [budget, days, group].join());
});

Deno.test("fake groups: a member moved refits the group; ungrouping lifts the members", () => {
  const board = grouped();
  assert(
    board.run([{
      command: "board.block.move",
      input: { id: "note-days", x: 400, y: 300 },
    }]),
  );
  assertEquals(board.block("g")?.h, 300 + 220 - 60);
  assert(
    board.run([{ command: "board.block.ungroup", input: { groups: ["g"] } }]),
  );
  assertEquals(board.block("g"), undefined);
  assertEquals(board.block("note-budget")?.parent, "frame-trip");
  assertEquals(board.block("note-days")?.parent, "frame-trip");
});

Deno.test("fake groups: a group left with one member goes, its member kept", () => {
  const board = grouped();
  assert(
    board.run([{ command: "board.block.remove", input: { id: "note-days" } }]),
  );
  assertEquals(board.block("g"), undefined);
  assertEquals(board.block("note-budget")?.parent, "frame-trip");
});

Deno.test("fake groups: what the core refuses changes nothing", () => {
  const board = new FakeBoard(smallBoard());
  const refused = [
    { blocks: ["note-budget", "frame-trip"], id: "g" },
    { blocks: ["note-budget"], id: "g" },
    { blocks: ["note-budget", "note-budget"], id: "g" },
    { blocks: ["note-budget", "missing"], id: "g" },
    { blocks: ["note-budget", "note-days"] },
    { blocks: "note-budget", id: "g" },
  ];
  for (const input of refused) {
    assertEquals(
      board.run([{ command: "board.block.group", input }]),
      false,
      JSON.stringify(input),
    );
  }
  for (const groups of [[], ["note-budget"], "g", [7]]) {
    const call = { command: "board.block.ungroup", input: { groups } };
    assertEquals(board.run([call]), false, JSON.stringify(groups));
  }
  assertEquals(board.block("g"), undefined);
  assertEquals(board.block("note-budget")?.parent, "frame-trip");
});

Deno.test("hostile: prototype words as members or groups are blocks that are not there", async () => {
  await expectPrototypeUntouched(() => {
    const board = new FakeBoard(smallBoard());
    for (const word of PROTOTYPE_WORDS) {
      const input = { blocks: ["note-budget", word], id: "g" };
      assertEquals(
        board.run([{ command: "board.block.group", input }]),
        false,
        word,
      );
      const ungroup = {
        command: "board.block.ungroup",
        input: { groups: [word] },
      };
      assertEquals(board.run([ungroup]), false, word);
    }
  });
});

Deno.test("fake groups: a group removed with its contents takes its members", () => {
  const board = grouped();
  assert(
    board.run([{
      command: "board.block.remove",
      input: { id: "g", contents: true },
    }]),
  );
  assertEquals(["g", "note-budget", "note-days"].map((id) => board.block(id)), [
    undefined,
    undefined,
    undefined,
  ]);
});
