/**
 * Taking one author's changes since a time back off a board (boardAuthorUndo.ts, #456,
 * ADR-0245): what the author added goes, what they removed comes back, what they changed goes
 * back, and every other writer's work stays, including a part another writer changed after the
 * author did. The plan counts the changes in the span, the author's among them, and the blocks and
 * connectors it puts back. An author with no change in the span, a time after the last change or
 * before the first, a look-alike name, and hostile names all give an honest answer, and a plan run
 * twice does nothing more.
 */
import { assert, assertEquals } from "@std/assert";
import { MAX_UNDO_SINCE } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { type AuthorUndoPlan, planAuthorUndo, undoAuthorNote } from "../src/boardAuthorUndo.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";

const AGENT = "t-agent-1";
const OTHER_AGENT = "t-agent-2";
const RESEARCH = { kind: "agent" as const, name: AGENT };
const FACE = String.fromCodePoint(0x1f600);
const BASE = Date.UTC(2026, 9, 1, 12);
const MINUTE = 60_000;

/**
 * A board whose changes are made by named writers, each change its own history step. The history
 * is read with a change time of one minute a step, so a time names a step.
 */
class Scenario {
  readonly board = Board.create();
  #step = 0;

  by(thread: string | null, edit: (board: Board) => void): this {
    edit(this.board);
    const author = thread === null
      ? { kind: "person" as const, name: "Sam" }
      : { kind: "agent" as const, name: thread };
    this.board.commit(writeCommitMessage(author, null, thread, ++this.#step));
    return this;
  }

  index(): ReplayIndex {
    const reader = BoardHistoryReader.open(this.board.document.exportSnapshot());
    const index = new ReplayIndex();
    let position = 0;
    while (!reader.done) {
      for (const change of reader.read(500)) {
        index.add({ ...change, time: BASE + position++ * MINUTE });
      }
    }
    reader.free();
    return index;
  }

  /**
   * The time of history change `position`.
   */
  time(position: number): number {
    return BASE + position * MINUTE;
  }

  /**
   * Plans undoing `author`'s changes since `since` and runs the plan as the person.
   */
  undo(author: { kind: "person" | "agent"; name: string }, since: number): AuthorUndoPlan {
    const plan = planAuthorUndo(this.index(), author, since);
    if (plan.calls.length > 0) {
      const operations = planRun(createRegistry(), this.board, plan.calls);
      const person = { kind: "person" as const, name: "Sam" };
      applyOperations(
        this.board,
        operations,
        writeCommitMessage(person, null, null, ++this.#step),
        person,
      );
    }
    return plan;
  }

  state(): unknown {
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

  /**
   * One block's x and title, or null when it is gone.
   */
  block(id: string): { x: number; title: string } | null {
    const block = this.board.block(id);
    return block === undefined ? null : { x: block.x, title: block.title };
  }
}

function note(id: string, x = 0, text = "") {
  return { id, kind: "note" as const, x, y: 0, w: 320, h: 120, text };
}

/**
 * The person's two notes (change 1), then the agent adds a note, moves one and connects them
 * (change 2), then the person types in the first (change 3).
 */
function worked(): Scenario {
  return new Scenario()
    .by(null, (board) => {
      board.addBlock(note("a", 10, "Flights"));
      board.addBlock(note("b", 50));
    })
    .by(AGENT, (board) => {
      board.addBlock(note("c", 99));
      board.moveBlock("a", 400, 400);
      board.addConnector("c1", "a", "b", "then");
    })
    .by(null, (board) => board.insertText("a", 7, ` ${FACE}`));
}

Deno.test("author undo: the author's changes since the time go, and the others' stay", () => {
  const scenario = worked();
  // Change 0 is the board's own, 1 the person's, 2 the agent's, 3 the person's.
  const plan = scenario.undo(RESEARCH, scenario.time(1));
  assertEquals([plan.point, plan.clamped, plan.span, plan.changes], [1, false, 2, 1]);
  assertEquals([plan.blocks, plan.connectors, plan.restored, plan.kept], [2, 1, 3, 0]);
  assertEquals(scenario.block("c"), null);
  assertEquals(scenario.block("a")?.x, 10);
  assertEquals(scenario.board.connector("c1"), undefined);
  // The person's typing after the agent's move stays.
  assertEquals(scenario.board.block("a")?.text, `Flights ${FACE}`);
  assertEquals(plan.afterwards, []);
  assertEquals(plan.note, undoAuthorNote(RESEARCH, scenario.time(1)));
});

Deno.test("author undo: a time after the author's changes leaves them", () => {
  const scenario = worked();
  const plan = scenario.undo(RESEARCH, scenario.time(2));
  assertEquals([plan.span, plan.changes, plan.calls], [1, 0, []]);
  assertEquals(scenario.block("c")?.x, 99);
});

Deno.test("author undo: an author with no changes in the span gets an honest empty plan", () => {
  const scenario = worked();
  for (const author of [{ kind: "agent" as const, name: OTHER_AGENT }, RESEARCH]) {
    const plan = scenario.undo(author, scenario.time(3));
    assertEquals([plan.changes, plan.calls, plan.afterwards, plan.blocks, plan.connectors], [
      0,
      [],
      [],
      0,
      0,
    ]);
  }
  const unknown = planAuthorUndo(
    scenario.index(),
    { kind: "agent", name: OTHER_AGENT },
    scenario.time(0),
  );
  assertEquals([unknown.changes, unknown.restored, unknown.kept, unknown.span], [0, 0, 0, 3]);
});

Deno.test("author undo: a time in the future takes in nothing and says it was clamped", () => {
  const scenario = worked();
  const before = scenario.state();
  for (const since of [Date.now() + 1e9, MAX_UNDO_SINCE]) {
    const plan = scenario.undo(RESEARCH, since);
    assertEquals([plan.clamped, plan.span, plan.changes, plan.calls], [true, 0, 0, []]);
    assertEquals(plan.point, 3);
  }
  assertEquals(scenario.state(), before);
});

Deno.test("author undo: a time before the board existed takes in the whole history", () => {
  const scenario = worked();
  for (const since of [0, 1, scenario.time(0) - 1_000]) {
    const plan = planAuthorUndo(scenario.index(), RESEARCH, since);
    assertEquals([plan.point, plan.clamped, plan.span, plan.changes], [-1, true, 4, 1]);
    assertEquals([plan.blocks, plan.connectors], [2, 1]);
  }
  scenario.undo(RESEARCH, 0);
  assertEquals(scenario.block("c"), null);
  assertEquals(scenario.block("a")?.x, 10);
});

Deno.test("author undo: a look-alike name, a hidden character or the other kind is another writer", () => {
  const scenario = worked();
  const cyrillic = AGENT.replace("a", String.fromCodePoint(0x430));
  const hidden = `${AGENT}${String.fromCodePoint(0x200b)}`;
  const names = [
    { kind: "agent" as const, name: cyrillic },
    { kind: "agent" as const, name: hidden },
    { kind: "agent" as const, name: AGENT.toUpperCase() },
    { kind: "agent" as const, name: ` ${AGENT}` },
    { kind: "person" as const, name: AGENT },
    { kind: "agent" as const, name: "Sam" },
    { kind: "agent" as const, name: "" },
  ];
  assert(cyrillic !== AGENT);
  for (const author of names) {
    const plan = planAuthorUndo(scenario.index(), author, 0);
    assertEquals([plan.changes, plan.calls], [0, []], JSON.stringify(author));
  }
  // The person is a writer too, and is found by their own name only.
  const person = planAuthorUndo(scenario.index(), { kind: "person", name: "Sam" }, 0);
  assertEquals(person.changes, 2);
});

Deno.test("author undo: a part another writer changed since stays, the other parts go back", () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock(note("a", 10)))
    .by(AGENT, (board) => {
      board.moveBlock("a", 400, 0);
      board.setTitle("a", "Agent title");
    })
    // The person moves it again, but leaves the title.
    .by(null, (board) => board.moveBlock("a", 700, 0));
  const plan = scenario.undo(RESEARCH, scenario.time(1));
  assertEquals([plan.changes, plan.restored, plan.kept], [1, 1, 1]);
  assertEquals(scenario.block("a"), { x: 700, title: "" });
});

Deno.test("author undo: bold and ticks the author put on come off, unless someone wrote there since", () => {
  const list = (id: string) => ({ ...note(id), kind: "textBlock" as const, text: "Book\nCall" });
  const scenario = new Scenario()
    .by(null, (board) => {
      for (const id of ["a", "b"]) board.addBlock(list(id));
      board.markText("a", 0, 4, "italic", true);
    })
    .by(AGENT, (board) => {
      board.markText("a", 0, 9, "bold", true);
      board.setList("a", 0, 9, "checked");
      board.markText("b", 0, 4, "bold", true);
    })
    // The person goes on writing in the second, so the agent's bold in it stays.
    .by(null, (board) => board.insertText("b", 9, " Anna"));
  const plan = scenario.undo(RESEARCH, scenario.time(1));
  assertEquals([plan.changes, plan.restored, plan.kept], [1, 1, 1]);
  const [first, second] = ["a", "b"].map((id) => scenario.board.block(id));
  assertEquals([first?.marks, first?.lines], [[{ from: 0, to: 4, mark: "italic" }], undefined]);
  assertEquals([second?.text, second?.marks?.length], ["Book\nCall Anna", 1]);
});

Deno.test("author undo: a block the author added stays when another writer worked on it", () => {
  const scenario = new Scenario()
    .by(AGENT, (board) => {
      board.addBlock(note("c", 5));
      board.addBlock(note("d", 6));
    })
    .by(null, (board) => board.setTitle("c", "Mine now"));
  const plan = scenario.undo(RESEARCH, 0);
  assertEquals([plan.changes, plan.restored, plan.kept], [1, 1, 1]);
  assertEquals(scenario.block("c"), { x: 5, title: "Mine now" });
  assertEquals(scenario.block("d"), null);
});

Deno.test("author undo: a block the author removed comes back whole, with its text", () => {
  const scenario = new Scenario()
    .by(null, (board) => {
      board.addBlock(note("a", 10, `Hotel ${FACE}`));
      board.addBlock(note("b", 50));
      board.addConnector("c1", "a", "b", "then");
    })
    .by(AGENT, (board) => board.removeBlock("a"));
  const before = scenario.state();
  const plan = scenario.undo(RESEARCH, scenario.time(1));
  assertEquals([plan.changes, plan.blocks, plan.connectors], [1, 1, 1]);
  assertEquals(scenario.board.block("a")?.text, `Hotel ${FACE}`);
  assert(scenario.board.connector("c1") !== undefined);
  assert(before !== undefined);
});

Deno.test("author undo: the author's work is undone from the board as it is, whoever else wrote", () => {
  const scenario = new Scenario()
    .by(AGENT, (board) => board.addBlock(note("a", 1)))
    .by(OTHER_AGENT, (board) => board.addBlock(note("b", 2)))
    .by(AGENT, (board) => board.moveBlock("b", 9, 9));
  const plan = scenario.undo(RESEARCH, 0);
  assertEquals(plan.changes, 2);
  assertEquals(scenario.block("a"), null);
  assertEquals(scenario.block("b")?.x, 2);
});

Deno.test("author undo: a plan run twice does nothing more the second time", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const scenario = randomScenario(seed);
    scenario.undo(RESEARCH, 0);
    const again = planAuthorUndo(scenario.index(), RESEARCH, 0);
    // The undo is the person's change, so the author's work that stays was changed by another.
    assertEquals(again.calls, [], `seed ${seed}`);
  }
});

Deno.test("author undo: random histories give a plan the board accepts", () => {
  for (let seed = 1; seed <= 6; seed++) {
    for (const step of [0, 20, 59]) {
      const scenario = randomScenario(seed);
      const plan = scenario.undo(RESEARCH, scenario.time(step));
      assert(plan.changes <= plan.span, `seed ${seed}`);
      assert(plan.blocks + plan.connectors === plan.restored);
    }
  }
});

function randomScenario(seed: number): Scenario {
  const random = seededRandom(seed);
  const scenario = new Scenario();
  for (let step = 0; step < 60; step++) {
    const thread = random() < 0.4 ? AGENT : random() < 0.5 ? OTHER_AGENT : null;
    scenario.by(thread, (board) => randomEdit(board, random, step));
  }
  return scenario;
}

function randomEdit(board: Board, random: () => number, step: number): void {
  const ids = [...board.blocks().keys()];
  const id = ids[Math.floor(random() * ids.length)];
  const roll = random();
  if (id === undefined || roll < 0.3) {
    board.addBlock(note(`b${step}`, step));
    return;
  }
  // A refused edit changes nothing; the step still commits an empty change.
  try {
    if (roll < 0.45) board.moveBlock(id, step, step);
    else if (roll < 0.6) board.insertText(id, 0, random() < 0.5 ? FACE : "x");
    else if (roll < 0.7) board.setTitle(id, `T${step}`);
    else if (roll < 0.8) board.addConnector(`c${step}`, id, ids[0] ?? id);
    else board.removeBlock(id);
  } catch {
    return;
  }
}

Deno.test("author undo: an embed's size waits for a further run only when its view goes back", () => {
  const video = {
    id: "v",
    kind: "linkCard" as const,
    x: 0,
    y: 0,
    w: 322,
    h: 258,
    text: "",
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  };
  const embedded = () =>
    new Scenario()
      .by(null, (board) => board.addBlock(video))
      .by(AGENT, (board) => {
        board.setStyle("v", { linkView: "embed" });
        board.resizeBlock("v", 640, 360);
      });
  const runs = (scenario: Scenario) => {
    const plan = planAuthorUndo(scenario.index(), RESEARCH, 0);
    return [plan.calls, plan.afterwards].map((calls) => calls.map((call) => call.command));
  };
  assertEquals(runs(embedded()), [["board.block.style"], ["board.block.resize"]]);
  // A person's color since keeps the view, so a hold on the card has to refuse the first run.
  const colored = embedded().by(null, (board) => board.setStyle("v", { fill: "#ff0000" }));
  assertEquals(runs(colored), [["board.block.resize"], []]);
});

Deno.test("author undo: the note names the author and the time", () => {
  assertEquals(
    undoAuthorNote(RESEARCH, Date.UTC(2026, 9, 1, 12)),
    `Undid ${AGENT}'s changes since 2026-10-01T12:00:00.000Z`,
  );
});

Deno.test("author undo: prototype words and script-shaped names are plain names that match nothing", async () => {
  const scenario = worked();
  const index = scenario.index();
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "x".repeat(10_000)]) {
      for (const kind of ["person", "agent"] as const) {
        const plan = planAuthorUndo(index, { kind, name: word }, 0);
        assertEquals([plan.changes, plan.calls], [0, []], word);
      }
    }
    return Promise.resolve();
  });
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("author undo: a board with no history has nothing to undo", () => {
  const plan = planAuthorUndo(new Scenario().index(), RESEARCH, 0);
  assertEquals([plan.calls, plan.changes], [[], 0]);
});
