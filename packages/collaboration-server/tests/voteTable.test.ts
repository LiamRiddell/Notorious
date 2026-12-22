/**
 * @module
 * The board's dot vote (#1010, ADR-0243), the table alone: one vote at a time, a person's dots
 * run out, a dot can be taken back, the totals add everyone's dots, and the view one writer is
 * given holds only that writer's own dots. Boundary: the last dot, the first, a vote with one dot.
 * Hostile: block names that are inherited properties, a thousand writers, dots on blocks that
 * are gone.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type Facilitator, VoteTable } from "../src/voteTable.ts";

const ANA: Facilitator = { kind: "person", name: "Ana", session: "s1" };

/**
 * A table with a vote of `dots` dots open, started by Ana.
 */
function opened(dots = 3): VoteTable {
  const table = new VoteTable();
  assert(table.start(ANA, "board", ["sticky", "note"], dots));
  return table;
}

Deno.test("vote table: one vote at a time, and none until one is started", () => {
  const table = new VoteTable();
  assertEquals(table.isOpen, false);
  assertEquals(table.view("s1", 1), null);
  assertEquals(table.tally().size, 0);
  assert(table.start(ANA, "board", ["sticky"], 2));
  assertEquals(table.start({ ...ANA, session: "s2" }, "board", ["note"], 9), false);
  assertEquals(table.facilitator, ANA);
  assertEquals(table.settings, { scope: "board", kinds: ["sticky"] });
  table.close();
  assertEquals(table.isOpen, false);
  assert(table.start(ANA, "f1", ["note"], 1), "a closed vote lets the next start");
});

Deno.test("vote table: dots run out at the number given and a taken dot comes back", () => {
  const table = opened(3);
  assertEquals(table.left("s2"), 3);
  assertEquals(table.place("s2", "a"), "ok");
  assertEquals(table.place("s2", "a"), "ok");
  assertEquals(table.place("s2", "b"), "ok");
  assertEquals(table.left("s2"), 0);
  assertEquals(table.place("s2", "c"), "no_dots");
  assertEquals(table.take("s2", "a"), "ok");
  assertEquals(table.left("s2"), 1);
  assertEquals(table.take("s2", "z"), "no_dot_there");
  assertEquals(table.take("s9", "a"), "no_dot_there");
  assertEquals(table.place("s2", "c"), "ok");
  assertEquals(table.left("s2"), 0);
});

Deno.test("vote table: a vote with one dot lets exactly one be placed", () => {
  const table = opened(1);
  assertEquals(table.place("s2", "a"), "ok");
  assertEquals(table.place("s2", "a"), "no_dots");
  assertEquals(table.left("s1"), 1);
});

Deno.test("vote table: with no vote open nothing can be placed and nothing is left", () => {
  const table = new VoteTable();
  assertEquals(table.place("s1", "a"), "no_dots");
  assertEquals(table.take("s1", "a"), "no_dot_there");
  assertEquals(table.left("s1"), 0);
  assertEquals(table.placed("s1"), 0);
});

Deno.test("vote table: the totals add everyone's dots, and removed blocks are forgotten", () => {
  const table = opened(5);
  table.place("s1", "a");
  table.place("s1", "b");
  table.place("s2", "a");
  table.place("s2", "a");
  table.place("s3", "gone");
  assertEquals([...table.tally()].sort(), [["a", 3], ["b", 1], ["gone", 1]]);
  table.forget((block) => block !== "gone");
  assertEquals([...table.tally()].sort(), [["a", 3], ["b", 1]]);
  table.close();
  assertEquals(table.tally().size, 0);
});

Deno.test("vote table: a writer's view holds its own dots and only counts of the others", () => {
  const table = opened(2);
  table.place("s1", "alpha");
  table.place("s2", "beta");
  table.place("s2", "beta");
  const mine = table.view("s1", 3);
  assert(mine !== null);
  assertEquals(mine.mine, [{ block: "alpha", count: 1 }]);
  assertEquals(mine.facilitator, true);
  assertEquals(mine.dots, 2);
  assertEquals(mine.voters, 3);
  assertEquals(mine.done, 1, "s2 placed both dots");
  assert(!JSON.stringify(mine).includes("beta"), "another person's dots are not in the view");
  const theirs = table.view("s2", 3);
  assert(theirs !== null);
  assertEquals(theirs.facilitator, false);
  assertEquals(theirs.mine, [{ block: "beta", count: 2 }]);
  assert(!JSON.stringify(theirs).includes("alpha"));
  // A writer who has placed nothing sees an empty list, never another's.
  assertEquals(table.view("s9", 3)?.mine, []);
});

Deno.test("vote table: voters never reads fewer than the people who placed dots", () => {
  const table = opened(1);
  table.place("s1", "a");
  table.place("s2", "a");
  assertEquals(table.view("s1", 0)?.voters, 2);
});

Deno.test("vote table: hostile block names and a thousand writers stay plain values", async () => {
  await expectPrototypeUntouched(() => {
    const table = opened(20);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(table.place("s1", word), "ok");
      assertEquals(table.take("s1", word), "ok");
      assertEquals(table.take("s1", word), "no_dot_there");
    }
    for (let at = 0; at < 1_000; at++) table.place(`s${at}`, "a");
    assertEquals(table.tally().get("a"), 1_000);
    assertEquals(table.view("s5", 1_000)?.done, 0);
  });
});
