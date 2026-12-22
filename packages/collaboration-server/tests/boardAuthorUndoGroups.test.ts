/**
 * The groups an undo by author takes back (#2730, ADR-0404 section 5): a change whose commit
 * message names a group is one half of a command that also wrote a content document, and the plan
 * names the group once it takes the change's blocks back whole, so the core steps the document's
 * half with it. A block another writer changed since, a change with no group, a look-alike
 * author and a message that only looks like a group link name none.
 */
import { assertEquals } from "@std/assert";
import { Board, BoardHistoryReader } from "@notorious/model";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { planAuthorUndo } from "../src/boardAuthorUndo.ts";
import { ReplayIndex } from "../src/replayIndex.ts";

const BASE = Date.UTC(2026, 9, 1, 12);
const MINUTE = 60_000;
const AGENT = { kind: "agent" as const, name: "Planner" };
const PERSON = { kind: "person" as const, name: "Sam" };
const GROUP = "a".repeat(32);
const OTHER_GROUP = "b".repeat(32);

/**
 * A board changed step by step, each step committed with its writer and, when given, its group.
 */
class Steps {
  readonly board = Board.create();
  #step = 0;

  by(
    author: { kind: "person" | "agent"; name: string },
    group: string | null,
    edit: (board: Board) => void,
  ): this {
    edit(this.board);
    const link = group === null ? null : { group, deps: [] };
    this.board.commit(writeCommitMessage(author, null, null, ++this.#step, link));
    return this;
  }

  plan(author: { kind: "person" | "agent"; name: string }) {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    let position = 0;
    while (!reader.done) {
      for (const change of reader.read(500)) {
        index.add({ ...change, time: BASE + position++ * MINUTE });
      }
    }
    reader.free();
    return planAuthorUndo(index, author, BASE);
  }
}

function table(id: string) {
  return { id, kind: "note" as const, x: 0, y: 0, w: 320, h: 120, text: "" };
}

Deno.test("author undo groups: an agent's block added with its content names its group", () => {
  const steps = new Steps()
    .by(AGENT, GROUP, (board) => board.addBlock(table("t1")))
    .by(AGENT, OTHER_GROUP, (board) => board.addBlock(table("t2")));
  assertEquals(steps.plan(AGENT).groups.toSorted(), [GROUP, OTHER_GROUP]);
});

Deno.test("author undo groups: a change in no group names none", () => {
  const steps = new Steps().by(AGENT, null, (board) => board.addBlock(table("t1")));
  assertEquals(steps.plan(AGENT).groups, []);
});

Deno.test("author undo groups: a block another writer changed since stays, and so does its group", () => {
  const steps = new Steps()
    .by(AGENT, GROUP, (board) => board.addBlock(table("t1")))
    .by(AGENT, OTHER_GROUP, (board) => board.addBlock(table("t2")))
    .by(PERSON, null, (board) => board.moveBlock("t1", 40, 40));
  const plan = steps.plan(AGENT);
  assertEquals(plan.groups, [OTHER_GROUP]);
  assertEquals(plan.kept > 0, true);
});

Deno.test("author undo groups: another author's groups, and a look-alike name's, are not taken", () => {
  const steps = new Steps().by(AGENT, GROUP, (board) => board.addBlock(table("t1")));
  assertEquals(steps.plan(PERSON).groups, []);
  assertEquals(steps.plan({ kind: "agent", name: "Plаnner" }).groups, []);
});

Deno.test("author undo groups: a group that only changed a block that stays is left out", () => {
  const steps = new Steps()
    .by(PERSON, null, (board) => board.addBlock(table("t1")))
    .by(AGENT, GROUP, (board) => board.moveBlock("t1", 40, 40));
  const plan = steps.plan(AGENT);
  assertEquals(plan.groups, []);
});
