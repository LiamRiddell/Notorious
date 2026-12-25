/**
 * A picture whose file the vault doesn't have is left out of a restore, an undo of a writer's
 * changes and a thread's discard, and named, while everything else goes back (#4352). A connector
 * to it stays away with it and is not counted as kept, a fold that would lead nowhere is left
 * open, and a picture part on a block still there is left with the size and alt text that go with
 * it. Hostile: more blocks than an answer names, and names of missing files that no picture
 * has.
 */
import "#sticky-kind";
import "./imageStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import { Board, BoardHistoryReader } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import {
  type CommandCall,
  MAX_LEFT_OUT_PICTURES,
  MAX_OPERATIONS,
  parseReplayReply,
} from "@notorious/protocol";
import { ownField } from "@notorious/validation";
import { ReplayHost } from "../module.ts";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";
import { planAuthorUndo } from "../src/boardAuthorUndo.ts";
import { planRestore } from "../src/boardRestore.ts";
import type { DiscardPlan } from "../src/discardPlan.ts";
import { planDiscard } from "../src/threadDiscard.ts";

const AGENT = "t-agent-1";
const BOARD = "01JB8Q00000000000000000BEN";
const PERSON = { kind: "person" as const, name: "Sam" };
const RESEARCH = { kind: "agent" as const, name: AGENT };
const LOST = "01JB8Q00000000000000000AAA.png";
const HELD = "01JB8Q00000000000000000BBB.png";
// The core vouches for a picture it puts back, once the vault has its file.
const HELD_GRANT = [{ asset: HELD.slice(0, 26), type: "image/png" }];
const GONE: ReadonlySet<string> = new Set([LOST]);
const NONE_LEFT_OUT = { count: 0, blocks: [] };

/**
 * A board whose changes are made by the person or by the agent working in AGENT, each change its
 * own history step.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  by(agent: boolean, edit: (board: Board) => void): this {
    edit(this.board);
    const author = agent ? RESEARCH : PERSON;
    this.board.commit(writeCommitMessage(author, null, agent ? AGENT : null, ++this.#step));
    return this;
  }

  index(): ReplayIndex {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    while (!reader.done) for (const change of reader.read(500)) index.add(change);
    reader.free();
    return index;
  }

  /**
   * Plans taking the agent's work back without the files in `gone`, and runs it as the core does.
   */
  discard(gone: ReadonlySet<string> = GONE): DiscardPlan {
    const plan = planDiscard(this.index(), AGENT, null, gone);
    this.run(plan.calls);
    this.run(plan.afterwards);
    return plan;
  }

  run(calls: readonly CommandCall[]): void {
    for (let start = 0; start < calls.length; start += MAX_OPERATIONS) {
      const chunk = calls.slice(start, start + MAX_OPERATIONS);
      const operations = planRun(createRegistry(), this.board, chunk);
      const message = writeCommitMessage(PERSON, null, null, ++this.#step);
      applyOperations(this.board, operations, message, { ...PERSON, grants: HELD_GRANT });
    }
  }
}

function sticky(id: string, x = 0) {
  return { id, kind: "sticky" as const, x, y: 0, w: 200, h: 200, text: `Sticky ${id}` };
}

function picture(id: string, asset: string, x = 800) {
  const image = { asset, width: 640, height: 480 };
  return { id, kind: "image" as const, x, y: 0, w: 320, h: 240, text: "", image };
}

/**
 * The names of the blocks on `board`, in order.
 */
function blocksOf(board: Board): string[] {
  return [...board.blocks().keys()].sort();
}

/**
 * The blocks `calls` add, in order of their ids.
 */
function addedBy(calls: readonly CommandCall[]): unknown[] {
  return calls.filter((call) => call.command === "board.block.add")
    .map((call) => ownField(ownField(call.input, "block"), "id")).sort();
}

/**
 * A board with two pictures and two stickies, where the agent then removed `ids`.
 */
function removed(...ids: string[]): Scenario {
  return new Scenario()
    .by(false, (board) => {
      board.addBlock(sticky("a"));
      board.addBlock(sticky("b", 400));
      board.addBlock(picture("lost", LOST));
      board.addBlock(picture("held", HELD, 1200));
    })
    .by(true, (board) => {
      for (const id of ids) board.removeBlock(id);
    });
}

Deno.test("pictures left out: all three planners bring back the rest and name the picture", () => {
  const index = removed("a", "b", "lost").index();
  const discarded = planDiscard(index, AGENT, null, GONE);
  const undone = planAuthorUndo(index, RESEARCH, 0, null, null, GONE);
  const restored = planRestore(index, { index: index.length - 2 }, null, GONE);
  for (const plan of [discarded, undone, restored]) {
    assertEquals(addedBy(plan.calls), ["a", "b"]);
    assertEquals(plan.picturesLeftOut, { count: 1, blocks: ["lost"] });
    assertEquals(plan.pictures, []);
    assertEquals(plan.kept, 0);
  }
  assertEquals(discarded.restored, 2);
  assertEquals(undone.blocks, 2);
  assertEquals(restored.blocks.added, 2);
});

Deno.test("pictures left out: only the picture whose file is gone stays away", () => {
  const scenario = removed("a", "lost", "held");
  const plan = scenario.discard();
  assertEquals(blocksOf(scenario.board), ["a", "b", "held"]);
  assertEquals(plan.pictures, [HELD]);
  assertEquals(plan.picturesLeftOut, { count: 1, blocks: ["lost"] });
});

Deno.test("pictures left out: two blocks of one file are both named, and the file once", () => {
  const scenario = new Scenario()
    .by(false, (board) => {
      board.addBlock(picture("one", LOST));
      board.addBlock(picture("two", LOST, 1200));
    })
    .by(true, (board) => {
      board.removeBlock("two");
      board.removeBlock("one");
    });
  const whole = planDiscard(scenario.index(), AGENT);
  assertEquals(whole.pictures, [LOST]);
  assertEquals(whole.picturesLeftOut, NONE_LEFT_OUT);
  assertEquals(scenario.discard().picturesLeftOut, { count: 2, blocks: ["one", "two"] });
  assertEquals(blocksOf(scenario.board), []);
});

Deno.test("pictures left out: a connector to the picture stays away, and is not counted as kept", () => {
  const drawn = () =>
    new Scenario().by(false, (board) => {
      board.addBlock(sticky("a"));
      board.addBlock(picture("lost", LOST));
      board.addConnector("c", "a", "lost");
    });
  const scenario = drawn().by(true, (board) => board.removeBlock("lost"));
  const plan = scenario.discard();
  assertEquals([...scenario.board.connectors().keys()], []);
  assertEquals(plan.kept, 0);
  assertEquals(plan.connectorsRestored, 0);

  // One that leads to a block another writer removed since is still counted.
  const kept = new Scenario()
    .by(false, (board) => {
      board.addBlock(sticky("a"));
      board.addBlock(sticky("b", 400));
      board.addConnector("c", "a", "b");
    })
    .by(true, (board) => board.removeConnector("c"))
    .by(false, (board) => board.removeBlock("b"));
  assertEquals(kept.discard().kept, 1);
});

Deno.test("pictures left out: a block folded over only the picture comes back open", () => {
  const folded = (alsoToSticky: boolean) =>
    new Scenario()
      .by(false, (board) => {
        board.addBlock(sticky("a"));
        board.addBlock(sticky("b", 400));
        board.addBlock(picture("lost", LOST));
        board.addConnector("c", "a", "lost");
        if (alsoToSticky) board.addConnector("d", "a", "b");
        board.setFolded("a", true);
      })
      .by(true, (board) => {
        board.removeBlock("a");
        board.removeBlock("lost");
      });
  const alone = folded(false);
  alone.discard();
  assertEquals(blocksOf(alone.board), ["a", "b"]);
  assertEquals(alone.board.block("a")?.folded ?? false, false);

  const both = folded(true);
  both.discard();
  assertEquals(both.board.block("a")?.folded, true);
  assertEquals([...both.board.connectors().keys()], ["d"]);
});

Deno.test("pictures left out: once the file is back, a restore brings the picture and the fold over it", () => {
  const away = new Set([HELD]);
  const first = {
    restore: (index: ReplayIndex) => planRestore(index, { index: index.length - 2 }, null, away),
    undo: (index: ReplayIndex) => planAuthorUndo(index, RESEARCH, 0, null, null, away),
  };
  for (const [name, plan] of Object.entries(first)) {
    const scenario = new Scenario()
      .by(false, (board) => {
        board.addBlock(sticky("a"));
        board.addBlock(picture("one", HELD));
        board.addConnector("c", "a", "one");
        board.setFolded("a", true);
      })
      .by(true, (board) => {
        board.removeBlock("a");
        board.removeBlock("one");
      });
    const { board } = scenario;
    const index = scenario.index();
    const point = index.length - 2;
    const without = plan(index);
    scenario.run(without.calls);
    scenario.run(without.afterwards);
    assertEquals(without.picturesLeftOut, { count: 1, blocks: ["one"] }, name);
    assertEquals([blocksOf(board), board.block("a")?.folded ?? false], [["a"], false], name);

    // The file is there again, and `a` is still on the board, open.
    const whole = planRestore(scenario.index(), { index: point });
    scenario.run(whole.calls);
    scenario.run(whole.afterwards);
    assertEquals([blocksOf(board), board.block("a")?.folded], [["a", "one"], true], name);
    assertEquals([...board.connectors().keys()], ["c"], name);
  }
});

Deno.test("pictures left out: a fold that is all a block would get back restores nothing", () => {
  const scenario = new Scenario()
    .by(false, (board) => {
      board.addBlock(sticky("a"));
      board.addBlock(picture("lost", LOST));
      board.addConnector("c", "a", "lost");
      board.setFolded("a", true);
    })
    .by(true, (board) => {
      board.setFolded("a", false);
      board.removeBlock("lost");
    });
  const plan = scenario.discard();
  assertEquals(plan.calls, []);
  assertEquals(plan.restored, 0);
  assertEquals(plan.kept, 0);
  assertEquals(plan.picturesLeftOut, { count: 1, blocks: ["lost"] });
});

Deno.test("pictures left out: a replaced picture is left with its size, and its place goes back", () => {
  const scenario = new Scenario()
    .by(false, (board) => {
      board.addBlock({ ...picture("p", LOST), text: "Alt" });
    })
    .by(true, (board) => {
      board.setPicture("p", { asset: HELD, width: 100, height: 100 });
      board.resizeBlock("p", 320, 320);
      board.moveBlock("p", 10, 20);
    });
  const whole = planDiscard(scenario.index(), AGENT);
  assertEquals(whole.pictures, [LOST]);
  assert(whole.calls.some((call) => call.command === "board.image.replace"));

  const plan = scenario.discard();
  assertEquals(plan.calls.map((call) => call.command), ["board.block.move"]);
  assertEquals(plan.picturesLeftOut, { count: 1, blocks: ["p"] });
  assertEquals([plan.restored, plan.kept], [1, 0]);
  assertEquals(scenario.board.block("p")?.x, 800);
  assertEquals(scenario.board.block("p")?.image?.asset, HELD);
});

Deno.test("pictures left out: a picture swapped for another kind stays the kind it is now", () => {
  const scenario = new Scenario()
    .by(false, (board) => board.addBlock(picture("p", LOST)))
    .by(true, (board) => {
      board.removeBlock("p");
      board.addBlock(sticky("p", 30));
    });
  const plan = scenario.discard();
  assertEquals(plan.calls, []);
  assertEquals(scenario.board.block("p")?.kind, "sticky");
  assertEquals(plan.picturesLeftOut, { count: 1, blocks: ["p"] });
});

Deno.test("pictures left out: all are counted, and the first hundred named in order", () => {
  const ids = Array.from({ length: MAX_LEFT_OUT_PICTURES + 1 }, (_, at) => `p${1000 + at}`);
  const scenario = new Scenario()
    .by(false, (board) => {
      for (const id of ids) board.addBlock(picture(id, LOST));
    })
    .by(true, (board) => {
      for (const id of ids.toReversed()) board.removeBlock(id);
    });
  const { count, blocks } = scenario.discard().picturesLeftOut;
  assertEquals(count, MAX_LEFT_OUT_PICTURES + 1);
  assertEquals(blocks, ids.slice(0, MAX_LEFT_OUT_PICTURES));
});

Deno.test("pictures left out: a plan with no picture names none", () => {
  const plan = removed("a", "b").discard(new Set());
  assertEquals(plan.pictures, []);
  assertEquals(plan.picturesLeftOut, NONE_LEFT_OUT);
});

Deno.test("pictures left out: hostile: names no picture has leave nothing out", () => {
  const index = removed("a", "held").index();
  const hostile = new Set([
    "../../x.png",
    "__proto__",
    "constructor",
    "",
    "held",
    HELD.slice(0, 26),
  ]);
  assertEquals(planDiscard(index, AGENT, null, hostile), planDiscard(index, AGENT));
});

Deno.test("pictures left out: the history worker reads the files gone, and answers what it left", async () => {
  const state = removed("a", "lost").board.document.exportSnapshot();
  const replies: unknown[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  // The host reads the history in the background, and answers once it has.
  for (let round = 0; round < 50 && replies.length === 0; round++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const requests = [
    { type: "replay.discard" as const, thread: AGENT },
    { type: "replay.undoAuthor" as const, author: RESEARCH, since: 0 },
    { type: "replay.restore" as const, at: { index: 1 } },
  ];
  for (const [at, request] of requests.entries()) {
    const asked = { ...request, id: at + 2, session: "r1" };
    host.receive(asked, 2);
    const whole = parseReplayReply(replies.at(-1));
    assert(whole.ok && "pictures" in whole.value, JSON.stringify(replies.at(-1)));
    assertEquals(whole.value.pictures, [LOST], request.type);
    assertEquals(whole.value.picturesLeftOut, NONE_LEFT_OUT);

    // The same request again, now told that the file is gone.
    host.receive({ ...asked, gonePictures: [LOST] }, 2);
    const without = parseReplayReply(replies.at(-1));
    assert(without.ok && "pictures" in without.value, JSON.stringify(replies.at(-1)));
    assertEquals(without.value.pictures, [], request.type);
    assertEquals(without.value.picturesLeftOut, { count: 1, blocks: ["lost"] });
  }
});
