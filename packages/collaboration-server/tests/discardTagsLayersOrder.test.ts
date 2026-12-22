/**
 * Taking a thread's work back puts back what the thread changed on a block that is still there
 * (#3925, ADR-0671): the tags it carries, its layer and its place in the stacking order, and the
 * board's own tags and layers the thread made, renamed, recolored, hid or locked. What another
 * writer changed since stays and is counted as kept; a tag or layer the thread removed is named
 * and not brought back. The plan is read as commands (the end-to-end run, with the real plugin
 * commands, is `apps/desktop/tests/discardTagsLayersOrder.test.ts`). Hostile: tags and layers
 * named like inherited properties, and the Default layer, which is never claimed.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import type { DiscardPlan } from "../src/discardPlan.ts";
import { planDiscard } from "../src/threadDiscard.ts";

const AGENT = "t-agent-1";
const PERSON = { kind: "person" as const, name: "Sam" };

/**
 * A board whose changes are made by the person or by the agent working in AGENT.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  /**
   * One change by the agent when `agent` is true, or by the person.
   */
  by(agent: boolean, edit: (board: Board) => void): this {
    // The change is made, then committed as one history step with its author and thread.
    edit(this.board);
    const author = agent ? { kind: "agent" as const, name: AGENT } : PERSON;
    this.board.commit(writeCommitMessage(author, null, agent ? AGENT : null, ++this.#step));
    return this;
  }

  /**
   * The plan that takes the agent's work back, planned as the person who discards.
   */
  plan(): DiscardPlan {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    while (!reader.done) for (const change of reader.read(500)) index.add(change);
    reader.free();
    return planDiscard(index, AGENT, PERSON);
  }
}

/**
 * A sticky called `id`.
 */
function sticky(id: string) {
  return { id, kind: "sticky" as const, x: 0, y: 0, w: 200, h: 200, text: id };
}

/**
 * A layer called `name` under `id`.
 */
function layer(id: string, name: string, flags: { hidden?: boolean; locked?: boolean } = {}) {
  return { id, name, z: "V1", hidden: flags.hidden ?? false, locked: flags.locked ?? false };
}

/**
 * A board with stickies a and b, a tag Risk and a layer Notes, all made by the person.
 */
function seeded(): Scenario {
  return new Scenario().by(false, (board) => {
    board.addBlock(sticky("a"));
    board.addBlock(sticky("b"));
    board.setTag({ id: "t1", name: "Risk", color: "red" });
    board.setLayer(layer("l1", "Notes"));
    board.setBlockTag("a", "t1", true);
    board.setBlockLayer("a", "l1");
    board.setZ("block", "a", "V1");
    board.setZ("block", "b", "V2");
  });
}

Deno.test("discard parts: a tag the agent took off comes back by name, one it added comes off", () => {
  const scenario = seeded().by(true, (board) => {
    board.setBlockTag("a", "t1", false);
    board.setTag({ id: "t2", name: "Idea", color: "blue" });
    board.setBlockTag("b", "t2", true);
  });
  const plan = scenario.plan();
  assertEquals(
    plan.calls.filter((call) =>
      call.command.startsWith("board.block.") && call.command.endsWith("tag")
    ),
    [
      { command: "board.block.tag", input: { ids: ["a"], name: "Risk" } },
      { command: "board.block.untag", input: { ids: ["b"], name: "Idea" } },
    ],
  );
  assertEquals(plan.calls.some((call) => call.command === "board.tag.remove"), true);
});

Deno.test("discard parts: a block the agent moved to a layer goes back to where it was, by name", () => {
  const plan = seeded().by(true, (board) => board.setBlockLayer("a", null)).plan();
  assertEquals(plan.calls, [
    { command: "board.block.move_to_layer", input: { ids: ["a"], layer: "Notes" } },
  ]);
  assertEquals(plan.restored, 1);
});

Deno.test("discard parts: a layer locked or gone since is left out and named, not guessed at", () => {
  const scenario = seeded().by(true, (board) => board.setBlockLayer("a", null));
  scenario.by(false, (board) => board.setLayer(layer("l1", "Notes", { locked: true })));
  const locked = scenario.plan();
  assertEquals(locked.calls.some((call) => call.command === "board.block.move_to_layer"), false);
  assertEquals(locked.layersLeftOut, ["Notes"]);
});

Deno.test("discard parts: the stacking key goes back exactly, and a later key of the person stays", () => {
  const scenario = seeded().by(true, (board) => {
    board.setZ("block", "a", "V9");
    board.setZ("block", "b", "V8");
  });
  scenario.by(false, (board) => board.setZ("block", "b", "V7"));
  const plan = scenario.plan();
  assertEquals(plan.calls, [
    { command: "board.block.restack", input: { blocks: [{ id: "a", z: "V1" }] } },
  ]);
  assertEquals(plan.kept, 1);
});

Deno.test("discard parts: a block the agent first stacked goes back to no key", () => {
  const scenario = new Scenario().by(false, (board) => {
    board.addBlock(sticky("a"));
    board.setZ("block", "a", null);
  });
  scenario.by(true, (board) => board.setZ("block", "a", "V3"));
  assertEquals(scenario.plan().calls, [
    { command: "board.block.restack", input: { blocks: [{ id: "a", z: null }] } },
  ]);
});

Deno.test("discard definitions: a tag or layer the agent made goes unless the person used it", () => {
  const scenario = seeded().by(true, (board) => {
    board.setTag({ id: "t2", name: "Idea", color: "blue" });
    board.setLayer(layer("l2", "Plan"));
    board.setTag({ id: "t3", name: "Shared", color: "green" });
  });
  scenario.by(false, (board) => board.setBlockTag("b", "t3", true));
  const plan = scenario.plan();
  assertEquals(plan.calls.filter((call) => call.command.endsWith(".remove")), [
    { command: "board.tag.remove", input: { name: "Idea" } },
    { command: "board.layer.remove", input: { name: "Plan" } },
  ]);
  assertEquals(plan.kept, 1);
});

Deno.test("discard definitions: a rename, recolor, hide and lock go back part by part", () => {
  const scenario = seeded().by(true, (board) => {
    board.setTag({ id: "t1", name: "Danger", color: "blue" });
    board.setLayer(layer("l1", "Ideas", { hidden: true, locked: true }));
  });
  const plan = scenario.plan();
  // Unlocking goes first, so the rest of the plan can reach the layer's blocks.
  assertEquals(plan.calls[0]?.command, "board.layer.set_locked");
  assertEquals(plan.calls.map((call) => call.command).sort(), [
    "board.layer.rename",
    "board.layer.set_hidden",
    "board.layer.set_locked",
    "board.tag.recolor",
    "board.tag.rename",
  ]);
});

Deno.test("discard definitions: a part the person changed since stays, and a name now taken is kept", () => {
  const scenario = seeded().by(true, (board) => {
    board.setTag({ id: "t1", name: "Danger", color: "blue" });
  });
  scenario.by(false, (board) => {
    board.setTag({ id: "t1", name: "Danger", color: "green" });
    board.setTag({ id: "t9", name: "Risk", color: "red" });
  });
  const plan = scenario.plan();
  assertEquals(plan.calls.some((call) => call.command === "board.tag.rename"), false);
  assertEquals(plan.calls.some((call) => call.command === "board.tag.recolor"), false);
  assertEquals(plan.kept, 1);
});

Deno.test("discard definitions: a tag or layer the agent removed is named, not brought back", () => {
  const scenario = seeded().by(true, (board) => {
    board.removeTag("t1");
    board.removeLayer("l1");
  });
  const plan = scenario.plan();
  assertEquals(plan.tagsLeftOut, ["Risk"]);
  assertEquals(plan.layersLeftOut, ["Notes"]);
  assertEquals(plan.calls.some((call) => call.command === "board.tag.add"), false);
});

Deno.test("discard definitions: hostile names are data, and Default is never claimed", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const scenario = new Scenario().by(true, (board) => {
        board.setTag({ id: "t1", name: word.slice(0, 60) || "x", color: "red" });
        board.setLayer(layer("l1", word.slice(0, 100) || "x"));
      });
      const names = scenario.plan().calls.map((call) => call.command);
      assertEquals(names.includes("board.tag.remove"), true);
      assertEquals(names.includes("board.layer.remove"), true);
    }
    const none = new Scenario().by(true, (board) => board.addBlock(sticky("a"))).plan();
    assertEquals(none.layersLeftOut, []);
    assertEquals(none.tagsLeftOut, []);
  });
});
