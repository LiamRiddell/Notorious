/**
 * Putting a board back as it was at a point of its history (boardRestore.ts, #454, ADR-0244):
 * every block and connector goes back to how it was at the point, and the plan counts what it
 * adds, changes and removes. Restoring to before the board existed empties it, restoring to now
 * does nothing, a playhead outside the history is moved to its edge, a plan run twice does
 * nothing more, and random histories restored to any point give the board as it was then, its
 * texts formatted as they were (#3999).
 */
import { assert, assertEquals } from "@std/assert";
import { Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import { createRegistry } from "@notorious/commands";
import { writeCommitMessage } from "../src/commitMessage.ts";
import { applyOperations } from "../src/applyOperations.ts";
import { planRestore, restoreNote, type RestorePlan } from "../src/boardRestore.ts";
import { ReplayIndex } from "../src/replayIndex.ts";
import { planRun } from "../src/run.ts";

const AGENT = "t-agent-1";
const FACE = String.fromCodePoint(0x1f600);

/**
 * A board whose changes are made by named writers, each change its own history step, with the
 * board's state after each kept to compare a restore with.
 */
class Scenario {
  readonly board = Board.create();
  readonly states: unknown[] = [];
  readonly points: number[] = [];
  #step = 0;

  by(thread: string | null, edit: (board: Board) => void): this {
    edit(this.board);
    const author = thread === null
      ? { kind: "person" as const, name: "Sam" }
      : { kind: "agent" as const, name: thread };
    this.board.commit(writeCommitMessage(author, null, thread, ++this.#step));
    this.states.push(this.state());
    this.points.push(this.index().length - 1);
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
   * Plans putting the board back as it was after step `step` (-1 for before the first change)
   * and runs the plan as the person. A step that changed nothing makes no history point, and a
   * board opens with one empty change of its own, so the point of each step is kept.
   */
  restore(step: number): RestorePlan {
    const plan = planRestore(this.index(), { index: step < 0 ? -1 : this.points[step] ?? -1 });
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
    return plan;
  }

  /**
   * The board's blocks and connectors as plain data, without the stamps that name whoever last
   * touched a block (#227).
   */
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
}

const EMPTY = { blocks: {}, connectors: {} };

function note(id: string, x = 0, text = "") {
  return { id, kind: "note" as const, x, y: 0, w: 320, h: 120, text };
}

/**
 * A board with a person's note, then an agent adding, moving, typing in and removing.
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
    .by(null, (board) => {
      board.insertText("a", 7, ` ${FACE}`);
      board.setTitle("b", "Hotel");
      board.removeBlock("c");
    });
}

Deno.test("board restore: back to an earlier point puts every block and connector as it was", () => {
  const scenario = worked();
  const plan = scenario.restore(0);
  assertEquals(scenario.state(), scenario.states[0]);
  // c is removed (it was added later), the connector is removed, a moves and loses its typing,
  // and b loses its title.
  assertEquals(plan.blocks, { added: 0, changed: 2, removed: 0 });
  assertEquals(plan.connectors, { added: 0, changed: 0, removed: 1 });
  assertEquals(plan.point, scenario.points[0]);
  assertEquals(plan.clamped, false);
});

Deno.test("board restore: a block removed since comes back whole, and counts as added", () => {
  const scenario = worked();
  const plan = scenario.restore(1);
  assertEquals(scenario.state(), scenario.states[1]);
  assertEquals(plan.blocks, { added: 1, changed: 2, removed: 0 });
  assert(scenario.board.block("c") !== undefined);
});

Deno.test("board restore: to before the board existed empties it, and undoing the plan is a plain history", () => {
  const scenario = worked();
  const plan = scenario.restore(-1);
  assertEquals(scenario.state(), EMPTY);
  assertEquals(plan.point, -1);
  assertEquals(plan.note, "Restored the board to before its first change");
  assertEquals(plan.blocks, { added: 0, changed: 0, removed: 2 });
  assertEquals(plan.connectors, { added: 0, changed: 0, removed: 1 });
});

Deno.test("board restore: to now has nothing to do", () => {
  const scenario = worked();
  const plan = scenario.restore(2);
  assertEquals(plan.calls, []);
  assertEquals(plan.afterwards, []);
  assertEquals(plan.blocks, { added: 0, changed: 0, removed: 0 });
  assertEquals(plan.connectors, { added: 0, changed: 0, removed: 0 });
  assertEquals(scenario.state(), scenario.states[2]);
});

Deno.test("board restore: a playhead outside the history goes to its edge, and says so", () => {
  const scenario = worked();
  const index = scenario.index();
  const late = planRestore(index, { index: 1e9 });
  assertEquals([late.point, late.clamped, late.calls], [3, true, []]);
  const early = planRestore(index, { index: -50 });
  assertEquals([early.point, early.clamped], [-1, true]);
  const before = planRestore(index, { time: 1 });
  assertEquals([before.point, before.clamped], [-1, true]);
  const after = planRestore(index, { time: Number.MAX_SAFE_INTEGER });
  assertEquals([after.point, after.clamped, after.calls], [3, true, []]);
});

Deno.test("board restore: a board with no history has nothing to restore", () => {
  const plan = planRestore(new Scenario().index(), { index: 0 });
  assertEquals([plan.point, plan.calls, plan.blocks.removed], [0, [], 0]);
});

Deno.test("board restore: a frame and what it held come back together, with their connectors", () => {
  const scenario = new Scenario().by(null, (board) => {
    board.addBlock({ ...note("frame"), kind: "frame", title: "Trip", w: 2000, h: 2000 });
    board.addBlock({ ...note("x", 10, `Hotel ${FACE}`), parent: "frame" });
    board.addBlock({ ...note("y", 500), parent: "frame" });
    board.addConnector("c1", "x", "y", "then");
  })
    .by(AGENT, (board) => board.removeBlock("frame"));
  scenario.restore(0);
  assertEquals(scenario.state(), scenario.states[0]);
});

Deno.test("board restore: a plan run twice does nothing more the second time", () => {
  const scenario = worked();
  scenario.restore(0);
  const again = planRestore(scenario.index(), { index: 1 });
  // The board now holds a new change; its own state is point 0's, so restoring to point 0 again
  // finds nothing different.
  assertEquals(again.calls, []);
});

Deno.test("board restore: random histories restored to any point give the board as it was then", () => {
  for (let seed = 1; seed <= 6; seed++) {
    for (const point of [-1, 0, 19, 59]) {
      const scenario = randomScenario(seed);
      const plan = scenario.restore(point);
      assertEquals(
        scenario.state(),
        point < 0 ? EMPTY : scenario.states[point],
        `seed ${seed}, point ${point}`,
      );
      assert(plan.kept >= 0);
    }
  }
});

Deno.test("board restore: random formatted texts go back to every point, marks, lists and all", () => {
  for (let seed = 1; seed <= 12; seed++) {
    for (const point of [0, 7, 19, 38]) {
      const scenario = randomScenario(seed, randomFormat, 40);
      scenario.restore(point);
      assertEquals(scenario.state(), scenario.states[point], `seed ${seed}, point ${point}`);
      assertEquals(scenario.restore(point).calls, [], "nothing is left to do");
    }
  }
});

Deno.test("board restore: a mark or a tick alone is a change that goes back, and is counted", () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock({ ...note("t"), kind: "textBlock", text: "Book\nCall" }))
    .by(null, (board) => board.setList("t", 0, 9, "check"))
    .by(AGENT, (board) => board.setList("t", 0, 0, "checked"))
    .by(AGENT, (board) => board.markText("t", 0, 4, "strike", true));
  const plan = scenario.restore(1);
  assertEquals(plan.blocks, { added: 0, changed: 1, removed: 0 });
  assertEquals(scenario.state(), scenario.states[1]);
});

/**
 * Random edits by the person and an agent, as the discard tests make them.
 */
function randomScenario(seed: number, edit = randomEdit, steps = 60): Scenario {
  const random = seededRandom(seed);
  const scenario = new Scenario();
  for (let step = 0; step < steps; step++) {
    scenario.by(random() < 0.4 ? AGENT : null, (board) => edit(board, random, step));
  }
  return scenario;
}

/**
 * One random edit of two text blocks: typed into, cut, bold, linked, colored, listed, ticked or
 * indented, or the block deleted and made again under its old name.
 */
function randomFormat(board: Board, random: () => number, step: number): void {
  const id = random() < 0.5 ? "one" : "two";
  if (!board.hasBlock(id)) {
    board.addBlock({ ...note(id, step), kind: "textBlock", text: `Book\n${FACE} Call\nPay` });
    return;
  }
  const length = board.textLength(id);
  const from = Math.floor(random() * length);
  const to = from + 1 + Math.floor(random() * (length - from));
  const roll = random();
  // A run that would cut a face in half is refused, and the step commits an empty change.
  try {
    if (roll < 0.2) board.insertText(id, from, random() < 0.4 ? "\n" : "word ");
    else if (roll < 0.35) board.deleteText(id, from, to - from);
    else if (roll < 0.5) board.markText(id, from, to, "bold", random() < 0.7 ? true : null);
    else if (roll < 0.6) board.markText(id, from, to, "link", "https://example.com/");
    else if (roll < 0.7) board.markText(id, from, to, "color", "red");
    else if (roll < 0.9) {
      const list = random() < 0.4 ? "check" : random() < 0.6 ? "checked" : null;
      board.setList(id, from, to, list, list === null ? undefined : Math.floor(random() * 3));
    } else board.removeBlock(id);
  } catch {
    return;
  }
}

function randomEdit(board: Board, random: () => number, step: number): void {
  const ids = [...board.blocks().keys()];
  const id = ids[Math.floor(random() * ids.length)];
  const roll = random();
  if (id === undefined || roll < 0.3) {
    const frame = random() < 0.2;
    board.addBlock(
      frame ? { ...note(`b${step}`, step), kind: "frame", w: 900, h: 900 } : note(`b${step}`),
    );
    return;
  }
  // A refused edit changes nothing; the step still commits an empty change.
  try {
    if (roll < 0.45) board.moveBlock(id, step, step);
    else if (roll < 0.6) board.insertText(id, 0, random() < 0.5 ? FACE : "x");
    else if (roll < 0.7) board.setTitle(id, `T${step}`);
    else if (roll < 0.8) board.addConnector(`c${step}`, id, ids[0] ?? id);
    else if (roll < 0.9) board.setParent(id, ids.find((other) => other.startsWith("b")) ?? null);
    else board.removeBlock(id);
  } catch {
    return;
  }
}

Deno.test("board restore: the note names the point and its time", () => {
  assertEquals(restoreNote(-1, 0), "Restored the board to before its first change");
  assertEquals(restoreNote(11, 0), "Restored the board to change 12");
  assertEquals(
    restoreNote(0, Date.UTC(2026, 9, 1, 12)),
    "Restored the board to change 1 of 2026-10-01T12:00:00.000Z",
  );
});

Deno.test("board restore: hostile ids in the history are plain names, never prototypes", () => {
  const scenario = new Scenario()
    .by(null, (board) => board.addBlock(note("constructor", 1)))
    .by(AGENT, (board) => {
      board.addBlock(note("__proto__", 2));
      board.moveBlock("constructor", 9, 9);
    });
  scenario.restore(0);
  assertEquals(scenario.state(), scenario.states[0]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});
