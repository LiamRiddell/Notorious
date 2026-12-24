/**
 * Taking one thread's work back off a board (threadDiscard.ts, #350): what the thread added
 * goes, what it removed comes back with its text, frame and connectors, and what it changed
 * goes back to how it was, while every other writer's work stays, including a part another
 * writer changed after the thread did. Every plan runs on the board without a refusal, a
 * plan run twice does nothing more, and hostile thread names find nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { MAX_OPERATION_TEXT } from "@notorious/protocol";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";
import { textCalls, textPieces } from "../src/discardWriting.ts";
import type { DiscardPlan } from "../src/discardPlan.ts";
import { planDiscard } from "../src/threadDiscard.ts";

const AGENT = "t-agent-1";
const OTHER_AGENT = "t-agent-2";
const FACE = String.fromCodePoint(0x1f600);

/**
 * A board whose changes are made by named writers, each change its own history step.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  /**
   * One change by the agent working in `thread`, or by the person when `thread` is null.
   */
  by(thread: string | null, edit: (board: Board) => void): this {
    edit(this.board);
    const author = thread === null
      ? { kind: "person" as const, name: "Sam" }
      : { kind: "agent" as const, name: thread };
    this.board.commit(writeCommitMessage(author, null, thread, ++this.#step));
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
   * Plans taking `thread`'s work back and runs the plan as the person, as the core does.
   */
  discard(thread: string): DiscardPlan {
    const plan = planDiscard(this.index(), thread);
    if (plan.calls.length > 0) {
      const operations = planRun(createRegistry(), this.board, plan.calls);
      const author = { kind: "person" as const, name: "Sam" };
      applyOperations(
        this.board,
        operations,
        writeCommitMessage(author, null, null, ++this.#step),
        author,
      );
    }
    // The follow-up run, as the core makes it: the locks put back after the changes they guard.
    if (plan.afterwards.length > 0) {
      const author = { kind: "person" as const, name: "Sam" };
      const operations = planRun(createRegistry(), this.board, plan.afterwards);
      applyOperations(
        this.board,
        operations,
        writeCommitMessage(author, null, null, ++this.#step),
        author,
      );
    }
    return plan;
  }

  /**
   * The board's blocks and connectors as plain data, to compare.
   */
  state(): unknown {
    // The stamps record who last touched a block, so a block taken back names whoever took it
    // back (#227); the rest of the block is compared whole, as the author is in the sticky tests.
    return {
      blocks: Object.fromEntries(
        [...this.board.blocks()].sort().map(([id, block]) => {
          const { created: _created, edited: _edited, ...rest } = block;
          return [id, rest];
        }),
      ),
      connectors: Object.fromEntries([...this.board.connectors()].sort()),
    };
  }
}

/**
 * A note at `x`, 0.
 */
function note(id: string, x = 0, text = "") {
  return { id, kind: "note" as const, x, y: 0, w: 320, h: 120, text };
}

Deno.test("thread discard: the thread's adds, moves, renames, typing and folds are taken back", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("mine", 10, "Flights"));
      board.addBlock(note("kept", 50));
    });
  const before = scenario.state();
  scenario
    .by(AGENT, (board) => {
      board.addBlock(note("theirs", 99));
      board.moveBlock("mine", 400, 400);
    })
    .by(AGENT, (board) => board.setTitle("mine", "Renamed"))
    .by(AGENT, (board) => board.insertText("mine", 7, `: 2 x 640 ${FACE}`))
    .by(AGENT, (board) => board.setCollapsed("mine", true))
    .by(AGENT, (board) => board.resizeBlock("mine", 640, 240));
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
  assertEquals([plan.changes, plan.restored, plan.kept], [5, 2, 0]);
});

Deno.test("thread discard: a part another writer changed since stays, and the rest goes back", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10, "abc")));
  scenario
    .by(AGENT, (board) => {
      board.moveBlock("n1", 200, 200);
      board.setTitle("n1", "Agent title");
      board.insertText("n1", 3, "def");
    })
    .by(null, (board) => board.moveBlock("n1", 300, 300))
    .by(null, (board) => board.insertText("n1", 0, ">"));
  const plan = scenario.discard(AGENT);
  const block = scenario.board.block("n1");
  // The person's move and typing stay; the agent's title goes.
  assertEquals([block?.x, block?.y, block?.title, block?.text], [300, 300, "", ">abcdef"]);
  assertEquals([plan.restored, plan.kept], [1, 1]);
});

Deno.test("thread discard: a frame the thread removed comes back with its text, children and connectors", () => {
  const scenario = new Scenario().by(null, (board) => {
    board.addBlock({ ...note("frame"), kind: "frame", title: "Trip", w: 2000, h: 2000 });
    board.addBlock({ ...note("a", 10, `Hotel ${FACE}`), parent: "frame" });
    board.addBlock({ ...note("b", 500), parent: "frame" });
    board.addConnector("c1", "a", "b", "then");
    board.addConnector("c2", "frame", "a");
  });
  const before = scenario.state();
  scenario.by(AGENT, (board) => board.removeBlock("frame")).by(
    AGENT,
    (board) => board.removeBlock("a"),
  );
  assertEquals(scenario.board.blocks().size, 1);
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
  assert(plan.restored >= 4, `${plan.restored} restored`);
});

Deno.test("thread discard: a block the thread added stays once another writer takes it up", () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock(note("mine")))
    .by(AGENT, (board) => {
      board.addBlock(note("moved", 10));
      board.addBlock(note("connected", 20));
      board.addBlock({ ...note("frame", 30), kind: "frame", w: 900, h: 900 });
      board.addBlock(note("alone", 40));
      board.setTitle("alone", "Gone soon");
    })
    .by(AGENT, (board) => board.moveBlock("moved", 15, 15))
    .by(null, (board) => {
      board.moveBlock("moved", 500, 500);
      board.addConnector("link", "mine", "connected");
      board.setParent("mine", "frame");
    });
  const plan = scenario.discard(AGENT);
  const left = [...scenario.board.blocks().keys()].sort();
  assertEquals(left, ["connected", "frame", "mine", "moved"]);
  // The person's move of the agent's note stays, and the note is left whole.
  assertEquals(scenario.board.block("moved")?.x, 500);
  assertEquals(scenario.board.parentOf("mine"), "frame");
  assertEquals([plan.restored, plan.kept], [1, 3]);
});

Deno.test("thread discard: another thread's work is untouched, and each thread can go on its own", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("mine", 0, "x")));
  const before = scenario.state();
  scenario
    .by(AGENT, (board) => board.addBlock(note("first", 10)))
    .by(OTHER_AGENT, (board) => board.addBlock(note("second", 20)))
    .by(AGENT, (board) => board.moveBlock("mine", 5, 5))
    .by(OTHER_AGENT, (board) => board.setTitle("mine", "Second's"));
  scenario.discard(AGENT);
  assertEquals([...scenario.board.blocks().keys()].sort(), ["mine", "second"]);
  assertEquals([scenario.board.block("mine")?.x, scenario.board.block("mine")?.title], [
    0,
    "Second's",
  ]);
  scenario.discard(OTHER_AGENT);
  assertEquals(scenario.state(), before);
});

Deno.test("thread discard: a second discard of the same thread has nothing left to do", () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock(note("mine")))
    .by(AGENT, (board) => {
      board.addBlock(note("theirs"));
      board.moveBlock("mine", 9, 9);
    });
  scenario.discard(AGENT);
  const after = scenario.state();
  const again = scenario.discard(AGENT);
  assertEquals(again.calls, []);
  assertEquals(scenario.state(), after);
});

Deno.test("thread discard: a block the thread swapped for another kind comes back as it was", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10, "note text")));
  const before = scenario.state();
  scenario.by(AGENT, (board) => {
    board.removeBlock("n1");
    board.addBlock({ ...note("n1", 70, "sticky text"), kind: "sticky" });
  });
  scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
});

Deno.test("thread discard: a block the thread removed and added back the same is put back part by part", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10, "abc")));
  const before = scenario.state();
  scenario.by(AGENT, (board) => {
    board.removeBlock("n1");
    board.addBlock(note("n1", 70, "xyz"));
  });
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
  assertEquals(plan.calls.map((call) => call.command), [
    "board.block.move",
    "board.text.delete",
    "board.text.insert",
  ]);
});

Deno.test("thread discard: a frame is not put back where it would make a loop of frames", () => {
  const frame = (id: string) => ({ ...note(id), kind: "frame" as const, w: 900, h: 900 });
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(frame("outer"));
      board.addBlock({ ...frame("inner"), parent: "outer" });
    })
    .by(AGENT, (board) => board.setParent("inner", null))
    .by(null, (board) => board.setParent("outer", "inner"));
  const plan = scenario.discard(AGENT);
  assertEquals(plan.calls, []);
  assertEquals([plan.restored, plan.kept], [0, 1]);
  assertEquals(scenario.board.parentOf("outer"), "inner");
});

Deno.test("thread discard: a block whose frame is gone comes back outside any frame", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock({ ...note("frame"), kind: "frame", w: 900, h: 900 });
      board.addBlock({ ...note("n1", 10), parent: "frame" });
    })
    .by(AGENT, (board) => board.removeBlock("n1"))
    .by(null, (board) => board.removeBlock("frame"));
  scenario.discard(AGENT);
  assertEquals(scenario.board.block("n1")?.parent, null);
});

Deno.test("thread discard: a connector comes back only when both its ends are there", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("a"));
      board.addBlock(note("b"));
      board.addBlock(note("c"));
      board.addConnector("ab", "a", "b", "label");
      board.addConnector("bc", "b", "c");
    })
    .by(AGENT, (board) => {
      board.removeConnector("ab");
      board.removeConnector("bc");
    })
    .by(null, (board) => board.removeBlock("c"));
  const plan = scenario.discard(AGENT);
  assertEquals([...scenario.board.connectors().keys()], ["ab"]);
  assertEquals(scenario.board.connector("ab")?.label, "label");
  assertEquals([plan.restored, plan.kept], [1, 1]);
});

Deno.test("thread discard: what the thread removed comes back at its place in the stacking order", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("low"));
      board.addBlock(note("middle"));
      board.addBlock(note("high"));
      board.addConnector("lh", "low", "high");
      board.addConnector("mh", "middle", "high");
    });
  const before = scenario.state();
  scenario.by(AGENT, (board) => {
    board.removeBlock("middle");
    board.removeConnector("lh");
  });
  scenario.discard(AGENT);
  // Each comes back under its old key, not on top of the board.
  assertEquals(scenario.state(), before);
});

Deno.test("thread discard: a connector stored with no stacking key comes back on top, not refused", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("a"));
      board.addBlock(note("b"));
      board.addConnector("ab", "a", "b");
      board.addConnector("ba", "b", "a");
      board.setZ("connector", "ab", null);
    })
    .by(AGENT, (board) => board.removeConnector("ab"));
  const plan = scenario.discard(AGENT);
  assertEquals(plan.restored, 1);
  const restored = scenario.board.connector("ab")?.z ?? "";
  const other = scenario.board.connector("ba")?.z ?? "";
  assert(restored > other, `${restored} stacks above ${other}`);
});

Deno.test("thread discard: a note far longer than one command holds comes back whole", () => {
  const long = `${"a".repeat(MAX_OPERATION_TEXT - 1)}${FACE}${"b".repeat(150_000)}`;
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("long", 0, long)));
  scenario.by(AGENT, (board) => board.removeBlock("long"));
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.board.block("long")?.text, long);
  assertEquals(plan.calls.length, 3);
});

Deno.test("thread discard: security: hostile and unknown thread names find nothing", async () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock(note("mine")))
    .by(AGENT, (board) => board.addBlock(note("theirs")));
  const index = scenario.index();
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "t-agent", "<script>alert(1)</script>"]) {
      const plan = planDiscard(index, word);
      assertEquals([plan.calls.length, plan.changes, plan.restored, plan.kept], [0, 0, 0, 0]);
    }
    return Promise.resolve();
  });
  // An empty board's history has nothing to take back.
  assertEquals(planDiscard(new Scenario().index(), AGENT).calls, []);
});

Deno.test("thread discard: random histories always give a plan the board runs, and leave the others' work", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = seededRandom(seed);
    const scenario = new Scenario();
    const touchedByAgent = new Set<string>();
    for (let step = 0; step < 60; step++) {
      const writer = random() < 0.4 ? AGENT : random() < 0.5 ? OTHER_AGENT : null;
      scenario.by(writer, (board) => {
        const id = randomEdit(board, random, step);
        if (writer === AGENT && id !== null) touchedByAgent.add(id);
      });
    }
    // Blocks the agent never touched, and that no block the agent touched could have changed.
    const untouched = [...scenario.board.blocks()].filter(([id]) => !touchedByAgent.has(id));
    scenario.discard(AGENT);
    for (const [id, block] of untouched) {
      const now = scenario.board.block(id);
      assertEquals(now?.x, block.x, `seed ${seed}: ${id} moved`);
      assertEquals(now?.text, block.text, `seed ${seed}: ${id} text`);
    }
  }
});

/**
 * One random edit; answers the block it edited, or null.
 */
function randomEdit(board: Board, random: () => number, step: number): string | null {
  const ids = [...board.blocks().keys()];
  const id = ids[Math.floor(random() * ids.length)];
  const roll = random();
  if (id === undefined || roll < 0.3) {
    const fresh = `b${step}`;
    const frame = random() < 0.2;
    board.addBlock(frame ? { ...note(fresh, step), kind: "frame", w: 900, h: 900 } : note(fresh));
    return fresh;
  }
  // The rest of the roll picks one edit to the chosen block; a refused one does nothing.
  try {
    if (roll < 0.45) board.moveBlock(id, step, step);
    else if (roll < 0.6) board.insertText(id, 0, random() < 0.5 ? FACE : "x");
    else if (roll < 0.7) board.setTitle(id, `T${step}`);
    else if (roll < 0.8) board.addConnector(`c${step}`, id, ids[0] ?? id);
    else if (roll < 0.9) board.setParent(id, ids.find((other) => other.startsWith("b")) ?? null);
    else board.removeBlock(id);
  } catch {
    return null;
  }
  return id;
}

Deno.test("text pieces: cut at the command's limit, never through a surrogate pair", () => {
  assertEquals(textPieces(""), []);
  assertEquals(textPieces("abc"), ["abc"]);
  const exact = "a".repeat(MAX_OPERATION_TEXT);
  assertEquals(textPieces(exact), [exact]);
  const straddling = `${"a".repeat(MAX_OPERATION_TEXT - 1)}${FACE}`;
  const pieces = textPieces(straddling);
  assertEquals(pieces.map((piece) => piece.length), [MAX_OPERATION_TEXT - 1, 2]);
  assertEquals(pieces.join(""), straddling);
});

Deno.test("text calls: the smallest delete and insert between two texts", () => {
  assertEquals(textCalls("n", "same", "same"), []);
  assertEquals(textCalls("n", "abcdef", "abXYef"), [
    { command: "board.text.delete", input: { id: "n", at: 2, length: 2 } },
    { command: "board.text.insert", input: { id: "n", at: 2, text: "XY" } },
  ]);
  assertEquals(textCalls("n", "", `${FACE}`), [
    { command: "board.text.insert", input: { id: "n", at: 0, text: FACE } },
  ]);
  assertEquals(textCalls("n", "gone", ""), [
    { command: "board.text.delete", input: { id: "n", at: 0, length: 4 } },
  ]);
});

Deno.test("replay index: each change's thread and what it touched, and a connector as stored", () => {
  // The key the board gives the connector, which the index must answer as stored.
  let stored = "";
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("a"));
      board.addBlock(note("b"));
      board.addConnector("ab", "a", "b");
      stored = board.connector("ab")?.z ?? "";
    })
    .by(AGENT, (board) => board.removeBlock("b"));
  assert(stored !== "", "the board keyed the connector");
  const index = scenario.index();
  const last = index.length - 1;
  assertEquals(index.changeAt(last)?.thread, AGENT);
  assertEquals(index.changeAt(last)?.connectors, ["ab"]);
  assertEquals(index.changeAt(last - 1)?.thread, null);
  assertEquals([index.changeAt(-1), index.changeAt(index.length)], [null, null]);
  assertEquals(index.connectorFieldsAt("ab", last - 1), {
    from: "a",
    to: "b",
    label: "",
    z: stored,
    fromAnchor: "auto",
    toAnchor: "auto",
  });
  assertEquals(index.connectorFieldsAt("ab", last), null);
  assertEquals(index.connectorFieldsAt("constructor", last), null);
});

Deno.test("thread discard: a restyle, a turn and a link the thread made go back (the person's last word)", () => {
  const scenario = new Scenario().by(null, (board) => {
    board.addBlock(note("n1", 10, "Flights"));
    board.addBlock({ ...note("n2", 60), kind: "shape" });
    board.setStyle("n2", { fill: "light_blue" });
  });
  const before = scenario.state();
  scenario
    .by(AGENT, (board) => board.setStyle("n1", { fill: "light_pink", fontSize: 40 }))
    .by(AGENT, (board) => board.setStyle("n2", { fill: null }))
    .by(AGENT, (board) => board.setHref("n1", "https://example.com/"))
    .by(AGENT, (board) => board.rotateBlock("n2", 45));
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
  assertEquals([plan.changes, plan.restored, plan.kept], [4, 2, 0]);
  // Running the plan again finds nothing more to take back.
  assertEquals(scenario.discard(AGENT).calls.length, 0);
});

Deno.test("thread discard: a style field a person changed since stays, the thread's other fields go", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10)));
  scenario
    .by(AGENT, (board) => board.setStyle("n1", { fill: "light_pink" }))
    .by(null, (board) => board.setStyle("n1", { fill: "light_green" }))
    .by(AGENT, (board) => board.moveBlock("n1", 300, 300));
  const plan = scenario.discard(AGENT);
  const block = scenario.board.block("n1");
  // The person's color stays and the thread's move goes back.
  assertEquals([block?.style.fill, block?.x, block?.y], ["light_green", 10, 0]);
  assertEquals(plan.kept, 1);
});

Deno.test("thread discard: a block the thread restyled and removed comes back as it was", () => {
  const scenario = new Scenario().by(null, (board) => {
    board.addBlock(note("n1", 10, "Flights"));
    board.setStyle("n1", { fill: "light_blue" });
  });
  const before = scenario.state();
  scenario
    .by(AGENT, (board) => board.setStyle("n1", { fill: "light_pink" }))
    .by(AGENT, (board) => board.removeBlock("n1"));
  scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
});

const AGENT_LOCK = { kind: "agent" as const, name: AGENT };
const PERSON_LOCK = { kind: "person" as const, name: "Sam" };

Deno.test("thread discard: a block the thread moved and locked is unlocked, moved back and left unlocked", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10, "Plan")));
  const before = scenario.state();
  scenario.by(AGENT, (board) => {
    board.moveBlock("n1", 500, 500);
    board.setLocked("n1", true, AGENT_LOCK);
  });
  const plan = scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
  assertEquals([plan.restored, plan.kept], [1, 0]);
});

Deno.test("thread discard: a block the thread added and locked is removed", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("mine")));
  const before = scenario.state();
  scenario.by(AGENT, (board) => {
    board.addBlock(note("theirs", 99));
    board.setLocked("theirs", true, AGENT_LOCK);
  });
  scenario.discard(AGENT);
  assertEquals(scenario.state(), before);
});

Deno.test("thread discard: a block locked before the thread, unlocked and moved by it, goes back locked", () => {
  const scenario = new Scenario().by(null, (board) => {
    board.addBlock(note("n1", 10));
    board.setLocked("n1", true, PERSON_LOCK);
  });
  scenario
    .by(AGENT, (board) => board.setLocked("n1", false, null))
    .by(AGENT, (board) => board.moveBlock("n1", 300, 300))
    .by(AGENT, (board) => board.setLocked("n1", true, AGENT_LOCK));
  scenario.discard(AGENT);
  const block = scenario.board.block("n1");
  assertEquals([block?.x, block?.locked], [10, true]);
  // The lock is back; it is now the person's who discarded, so only who holds it differs.
  assertEquals(scenario.board.block("n1")?.lockedBy?.kind, "person");
  assertEquals(scenario.discard(AGENT).calls.length, 0);
});

Deno.test("thread discard: a lock a person put on since keeps what it guards, and says so", () => {
  const scenario = new Scenario().by(null, (board) => board.addBlock(note("n1", 10)));
  scenario
    .by(AGENT, (board) => board.moveBlock("n1", 500, 500))
    .by(null, (board) => board.setLocked("n1", true, PERSON_LOCK));
  const plan = scenario.discard(AGENT);
  const block = scenario.board.block("n1");
  assertEquals([block?.x, block?.locked], [500, true]);
  assertEquals([plan.restored, plan.kept], [0, 1]);
});
