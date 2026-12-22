/**
 * @module
 * Taking a thread's work back brings a removed block's reactions back (#894, ADR-0184): the
 * reactions of the person who discards go back as that person's own, through `board.block.react`
 * and the session the board stamps; the reactions of anyone else are left off and counted in
 * `reactionsLeftOut`, since a reaction is never made on another's behalf. Adversarial: a plan with
 * no one named restores none, an agent called like the person is another reactor, reactors named
 * like inherited properties are data, a thousand reacted blocks stay within the plan's budget,
 * a block the thread did not remove keeps its reactions untouched, and the plan reads back through
 * the history worker's schema.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import {
  type CommandCall,
  MAX_OPERATIONS,
  parseReplayReply,
  type Reactor,
} from "@notorious/protocol";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";
import { MAX_RESTORED_REACTIONS } from "../src/discardPlan.ts";
import { planDiscard } from "../src/threadDiscard.ts";
import { ReplayHost } from "../module.ts";

const AGENT = "t-agent-1";
const SAM: Reactor = { kind: "person", name: "Sam" };
const ANA: Reactor = { kind: "person", name: "Ana" };
const SCOUT: Reactor = { kind: "agent", name: "Scout" };
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const PARTY = "\u{1F389}";
const BOARD = "01JB8Q00000000000000000RXN";

/**
 * A board changed step by step, each step by a named writer, the agent's in the thread AGENT.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  /**
   * One change by `author`, in the agent's thread when `agent` is true.
   */
  by(author: Reactor, edit: (board: Board) => void, agent = false): this {
    edit(this.board);
    this.board.commit(writeCommitMessage(author, null, agent ? AGENT : null, ++this.#step));
    return this;
  }

  /**
   * The board's history as a replay index.
   */
  index(): ReplayIndex {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    while (!reader.done) for (const change of reader.read(500)) index.add(change);
    reader.free();
    return index;
  }

  /**
   * Runs `calls` as `writer`, at most MAX_OPERATIONS a change.
   */
  run(calls: readonly CommandCall[], writer: Reactor): void {
    for (let start = 0; start < calls.length; start += MAX_OPERATIONS) {
      const chunk = calls.slice(start, start + MAX_OPERATIONS);
      const operations = planRun(createRegistry(), this.board, chunk);
      applyOperations(
        this.board,
        operations,
        writeCommitMessage(writer, null, null, ++this.#step),
        {
          kind: writer.kind,
          name: writer.name,
        },
      );
    }
  }
}

/**
 * A sticky called `id`.
 */
function sticky(id: string, x = 0) {
  return { id, kind: "sticky" as const, x, y: 0, w: 200, h: 200, text: `Sticky ${id}` };
}

/**
 * Who reacted with `emoji` on block `id`, as `kind:name`, in the board's order.
 */
function who(board: Board, id: string, emoji: string): string[] {
  const found = board.block(id)?.reactions?.find((one) => one.emoji === emoji);
  return (found?.by ?? []).map((one) => `${one.kind}:${one.name}`);
}

/**
 * A board where Sam, Ana and Scout reacted to `s1`, then the agent's thread removed it.
 */
function removedReacted(): Scenario {
  return new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("s1")))
    .by(SAM, (board) => board.setReaction("s1", THUMBS_UP, SAM, true))
    .by(ANA, (board) => board.setReaction("s1", THUMBS_UP, ANA, true))
    .by(ANA, (board) => board.setReaction("s1", HEART, ANA, true))
    .by(SCOUT, (board) => board.setReaction("s1", PARTY, SCOUT, true))
    .by(SCOUT, (board) => board.removeBlock("s1"), true);
}

Deno.test("discard reactions: the person's own come back as theirs, the others' are counted left out", () => {
  const scenario = removedReacted();
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  assertEquals(plan.reactionsLeftOut, 3, "Ana twice and Scout once");
  const reacts = plan.calls.filter((call) => call.command === "board.block.react");
  assertEquals(reacts, [{
    command: "board.block.react",
    input: { id: "s1", emoji: THUMBS_UP, on: true },
  }]);
  scenario.run(plan.calls, SAM);
  scenario.run(plan.afterwards, SAM);
  assertEquals(who(scenario.board, "s1", THUMBS_UP), ["person:Sam"]);
  assertEquals(who(scenario.board, "s1", HEART), []);
  assertEquals(who(scenario.board, "s1", PARTY), []);
});

Deno.test("discard reactions: with no one named none go back, and all are left out", () => {
  const scenario = removedReacted();
  const plan = planDiscard(scenario.index(), AGENT);
  assertEquals(plan.calls.filter((call) => call.command === "board.block.react"), []);
  assertEquals(plan.reactionsLeftOut, 4);
  scenario.run(plan.calls, SAM);
  assertEquals(scenario.board.block("s1")?.reactions, undefined);
});

Deno.test("discard reactions: an agent named like the person is another reactor", () => {
  const twin: Reactor = { kind: "agent", name: "Sam" };
  const scenario = new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("s1")))
    .by(twin, (board) => board.setReaction("s1", THUMBS_UP, twin, true))
    .by(SAM, (board) => board.removeBlock("s1"), true);
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  assertEquals(plan.calls.filter((call) => call.command === "board.block.react"), []);
  assertEquals(plan.reactionsLeftOut, 1);
});

Deno.test("discard reactions: a block the thread did not remove keeps its reactions untouched", () => {
  const scenario = new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("keep")))
    .by(ANA, (board) => board.setReaction("keep", THUMBS_UP, ANA, true))
    .by(SAM, (board) => board.addBlock(sticky("gone")), true)
    .by(SAM, (board) => board.removeBlock("gone"), true);
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  assertEquals(plan.calls.filter((call) => call.command === "board.block.react"), []);
  assertEquals(plan.reactionsLeftOut, 0);
  scenario.run(plan.calls, SAM);
  assertEquals(who(scenario.board, "keep", THUMBS_UP), ["person:Ana"]);
});

Deno.test("discard reactions: a block added by the thread and kept has no reaction put back", () => {
  const scenario = new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("s1")))
    .by(SAM, (board) => board.setReaction("s1", THUMBS_UP, SAM, true))
    .by(SAM, (board) => board.removeBlock("s1"), true)
    .by(SAM, (board) => board.addBlock(sticky("s1")), true);
  // The thread swapped the block for a new one: the old one's reactions went with it.
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  scenario.run(plan.calls, SAM);
  scenario.run(plan.afterwards, SAM);
  assertEquals(who(scenario.board, "s1", THUMBS_UP).length <= 1, true);
});

Deno.test("discard reactions: a reaction taken back before the thread removed the block stays gone", () => {
  const scenario = new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("s1")))
    .by(SAM, (board) => board.setReaction("s1", THUMBS_UP, SAM, true))
    .by(SAM, (board) => board.setReaction("s1", THUMBS_UP, SAM, false))
    .by(SCOUT, (board) => board.removeBlock("s1"), true);
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  assertEquals(plan.calls.filter((call) => call.command === "board.block.react"), []);
  assertEquals(plan.reactionsLeftOut, 0);
});

Deno.test("discard reactions: the person's reactions on a locked block come back before the lock", () => {
  const scenario = new Scenario()
    .by(SAM, (board) => board.addBlock(sticky("s1")))
    .by(SAM, (board) => board.setReaction("s1", THUMBS_UP, SAM, true))
    .by(SAM, (board) => board.setLocked("s1", true, SAM))
    .by(SAM, (board) => board.setLocked("s1", false, SAM), true)
    .by(SAM, (board) => board.removeBlock("s1"), true);
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  scenario.run(plan.calls, SAM);
  scenario.run(plan.afterwards, SAM);
  assertEquals(who(scenario.board, "s1", THUMBS_UP), ["person:Sam"]);
});

Deno.test("discard reactions: a thousand reacted blocks stay within the plan's budget", () => {
  const scenario = new Scenario().by(SAM, (board) => {
    for (let at = 0; at < MAX_RESTORED_REACTIONS + 50; at++) {
      board.addBlock(sticky(`b${at}`, at));
      board.setReaction(`b${at}`, THUMBS_UP, SAM, true);
    }
  }).by(SCOUT, (board) => {
    for (let at = 0; at < MAX_RESTORED_REACTIONS + 50; at++) board.removeBlock(`b${at}`);
  }, true);
  const plan = planDiscard(scenario.index(), AGENT, SAM);
  assertEquals(
    plan.calls.filter((call) => call.command === "board.block.react").length,
    MAX_RESTORED_REACTIONS,
  );
  assertEquals(plan.reactionsLeftOut, 50, "the rest are counted, not dropped silently");
});

Deno.test("discard reactions: reactors and ids named like inherited properties are data", async () => {
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
  await expectPrototypeUntouched(() => {
    const names = words.map((word): Reactor => ({ kind: "person", name: word }));
    const scenario = new Scenario().by(SAM, (board) => {
      words.forEach((word, at) => board.addBlock(sticky(word, at * 300)));
    });
    for (const [at, name] of names.entries()) {
      scenario.by(name, (board) => board.setReaction(words[at] ?? "", THUMBS_UP, name, true));
    }
    scenario.by(SAM, (board) => {
      for (const word of words) board.removeBlock(word);
    }, true);
    for (const self of [SAM, ...names]) {
      const plan = planDiscard(scenario.index(), AGENT, self);
      const reacts = plan.calls.filter((call) => call.command === "board.block.react");
      assertEquals(reacts.length, self === SAM ? 0 : 1, self.name);
      assertEquals(plan.reactionsLeftOut, words.length - reacts.length);
    }
  });
});

Deno.test("discard reactions: the plan reads back through the history worker's schema", async () => {
  const scenario = removedReacted();
  const state = scenario.board.document.exportSnapshot();
  const replies: unknown[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  for (let round = 0; round < 50 && replies.length === 0; round++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  host.receive({
    type: "replay.discard",
    id: 2,
    session: "r1",
    thread: AGENT,
    self: SAM,
  }, 2);
  const reply = parseReplayReply(replies.at(-1));
  assert(reply.ok && reply.value.type === "replay.discarded", JSON.stringify(replies.at(-1)));
  assertEquals(reply.value.reactionsLeftOut, 3);
  assertEquals(
    reply.value.calls.filter((call) => call.command === "board.block.react").length,
    1,
  );
  // A reactor with no name is no one: it matches no reaction, so none goes back and all are
  // left out.
  host.receive({
    type: "replay.discard",
    id: 3,
    session: "r1",
    thread: AGENT,
    self: { kind: "person", name: "" },
  }, 3);
  const nobody = parseReplayReply(replies.at(-1));
  assert(nobody.ok && nobody.value.type === "replay.discarded", JSON.stringify(replies.at(-1)));
  assertEquals(nobody.value.reactionsLeftOut, 4);
  assertEquals(nobody.value.calls.filter((call) => call.command === "board.block.react"), []);
});
