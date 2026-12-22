/**
 * @module
 * A collapsed note is worked out at the lowest Solve priority (#1508, ADR-0160 addendum), through
 * a real board view on an in-process collaboration server and a Solve pool that only records what
 * it is asked: a collapsed note is `background` whether or not it lies on the person's screen,
 * when the board opens, when the rates change and when the screen moves; a collapsed note whose
 * text someone else changes is still worked out, at `background`, and its answer reaches the page;
 * a note that expands while it waits moves up as one that came on screen does, and one that
 * collapses while it waits is not moved up. Ids named like inherited properties are notes like any
 * other, and 10,000 collapsed notes are all left behind.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import type { NoteWorkedOut, SolvePriority } from "@notorious/solve-engine";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import {
  type BoardEvent,
  BoardView,
  changedPriority,
  type Solve,
  untypedPriority,
  waitingInArea,
} from "../src/boardView.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The part of the board on the person's screen.
 */
const SCREEN = { x: 0, y: 0, w: 1_000, h: 800 };

/**
 * One request to work a note out.
 */
interface Work {
  readonly note: string;
  readonly text: string;
  readonly priority: SolvePriority;
}

/**
 * A Solve pool that records each request and each move up, and answers a note at once unless the
 * test holds its answers back.
 */
class RecordingSolve implements Solve {
  readonly works: Work[] = [];
  readonly moved: { readonly note: string; readonly priority: SolvePriority }[] = [];
  holding = false;
  readonly #held: (() => void)[] = [];

  work(note: string, text: string, priority: SolvePriority): Promise<NoteWorkedOut | null> {
    this.works.push({ note, text, priority });
    const answer: NoteWorkedOut = { lines: [{ line: 0, text: `answer ${text}`, error: false }] };
    if (!this.holding) return Promise.resolve(answer);
    return new Promise((resolve) => this.#held.push(() => resolve(answer)));
  }

  prioritize(note: string, priority: SolvePriority): void {
    this.moved.push({ note, priority });
  }

  /**
   * Answers every held request.
   */
  release(): void {
    this.holding = false;
    for (const answer of this.#held.splice(0)) answer();
  }

  /**
   * The priorities `note` was asked at, in order.
   */
  prioritiesOf(note: string): SolvePriority[] {
    return this.works.filter((work) => work.note === note).map((work) => work.priority);
  }
}

/**
 * What each test gets.
 */
interface Opened {
  readonly view: BoardView;
  readonly solve: RecordingSolve;
  readonly events: BoardEvent[];
  readonly agent: CollaborationClient;
}

/**
 * A call that adds a note.
 */
function note(id: string, x: number, text: string, collapsed = false): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120, text, collapsed } },
  };
}

/**
 * A board holding `blocks`, a view of it for the person on a recording pool, and an agent that
 * writes to it. The view's pool holds its answers back when `holding` is true.
 */
async function withView(
  blocks: readonly CommandCall[],
  run: (opened: Opened) => Promise<void>,
  holding = false,
): Promise<void> {
  // One server with the board, a connection for the agent that writes and one for the person.
  const server = new CollaborationServer();
  server.openBoard(BOARD, Board.create());
  const connect = async (kind: "person" | "agent", name: string) => {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    await client.hello({ kind, name });
    return client;
  };
  const agent = await connect("agent", "Scout");
  await agent.subscribe(BOARD);
  const written = await agent.run(BOARD, [...blocks]);
  assert(written.type === "done", "the blocks are written");
  const person = await connect("person", "Sam");
  const replica = await person.subscribe(BOARD);
  const solve = new RecordingSolve();
  solve.holding = holding;
  const events: BoardEvent[] = [];
  const view = new BoardView(BOARD, person, replica, (event) => events.push(event), solve);
  // The view reads its blocks a slice at a time (#1531); its notes are sent once that is done.
  await view.snapshot();
  try {
    await run({ view, solve, events, agent });
  } finally {
    view.close();
    server.close();
  }
}

/**
 * Runs `calls` as the agent and waits until the view holds the change.
 */
async function change(opened: Opened, ...calls: CommandCall[]): Promise<void> {
  const reply = await opened.agent.run(BOARD, calls);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  assert(await opened.view.caughtUp(reply.seq ?? 0), "the view hears the change");
}

Deno.test("collapsed note: when a board opens, a collapsed note is background and an open one too until the screen is known", async () => {
  await withView([note("open", 10, "1 + 1"), note("folded", 20, "2 + 2", true)], ({ solve }) => {
    assertEquals(solve.prioritiesOf("open"), ["background"], "before the screen is known");
    assertEquals(solve.prioritiesOf("folded"), ["background"]);
    return Promise.resolve();
  });
});

Deno.test("collapsed note: working every note out again puts the open ones on screen first and a collapsed one on screen last", async () => {
  const blocks = [
    note("open", 10, "1 + 1"),
    note("folded", 20, "2 + 2", true),
    note("far", 5_000, "3 + 3"),
    note("farFolded", 5_000, "4 + 4", true),
  ];
  await withView(blocks, ({ view, solve }) => {
    view.seen(SCREEN);
    solve.works.length = 0;
    // New exchange rates arrive: every note is worked out again.
    view.recalculate();
    assertEquals(solve.prioritiesOf("open"), ["visible"]);
    assertEquals(solve.prioritiesOf("folded"), ["background"], "on screen, but collapsed");
    assertEquals(solve.prioritiesOf("far"), ["background"]);
    assertEquals(solve.prioritiesOf("farFolded"), ["background"]);
    return Promise.resolve();
  });
});

Deno.test("collapsed note: a screen that reaches a waiting collapsed note does not move it up", async () => {
  const blocks = [note("open", 10, "1 + 1"), note("folded", 20, "2 + 2", true)];
  await withView(blocks, ({ view, solve }) => {
    view.seen(SCREEN);
    assertEquals(solve.moved, [{ note: "open", priority: "visible" }]);
    // The same screen again, and a screen over nothing, move nothing more.
    view.seen(SCREEN);
    view.seen({ x: 9_000, y: 9_000, w: 10, h: 10 });
    assertEquals(solve.moved.map((move) => move.note), ["open", "open"]);
    return Promise.resolve();
  }, true);
});

Deno.test("collapsed note: a collapsed note someone else changes is still worked out at the lowest priority and its answer reaches the page", async () => {
  const blocks = [note("open", 10, "1 + 1"), note("folded", 20, "x = 2\nx * 3", true)];
  await withView(blocks, async (opened) => {
    const { solve, events } = opened;
    opened.view.seen(SCREEN);
    await change(opened, {
      command: "board.text.insert",
      input: { id: "folded", at: 0, text: "y = 1\n" },
    }, { command: "board.text.insert", input: { id: "open", at: 0, text: "9 + " } });
    // The open note is typed into, the collapsed one is not; both get an answer.
    assertEquals(solve.prioritiesOf("open").at(-1), "typing");
    assertEquals(solve.prioritiesOf("folded").at(-1), "background");
    const answered = await eventually(
      () =>
        events.find((event) =>
          event.type === "board.results" && event.results.block === "folded" &&
          event.results.lines[0]?.text === "answer y = 1\nx = 2\nx * 3"
        ),
      "the collapsed note's new answer reaching the page",
    );
    assertEquals(answered.type, "board.results");
    assertEquals(solve.works.filter((work) => work.note === "folded").length, 2);
  });
});

Deno.test("collapsed note: a note that expands while it waits moves up, as one that came on screen does", async () => {
  const blocks = [note("a", 10, "1 + 1", true), note("b", 5_000, "2 + 2", true)];
  await withView(blocks, async (opened) => {
    opened.view.seen(SCREEN);
    assertEquals(opened.solve.moved, [], "both are collapsed");
    await change(opened, { command: "board.block.expand", input: { ids: ["a", "b"] } });
    // Only the one on the person's screen moves up; the one off screen stays behind the rest.
    assertEquals(opened.solve.moved, [{ note: "a", priority: "visible" }]);
  }, true);
});

Deno.test("collapsed note: a note that collapses while it waits is not moved up when the screen reaches it", async () => {
  const blocks = [note("a", 5_000, "1 + 1"), note("b", 5_000, "2 + 2")];
  await withView(blocks, async (opened) => {
    await change(opened, { command: "board.block.collapse", input: { ids: ["a"] } });
    opened.view.seen({ x: 4_900, y: 0, w: 1_000, h: 800 });
    assertEquals(opened.solve.moved, [{ note: "b", priority: "visible" }]);
  }, true);
});

Deno.test("collapsed note: a note answered already is not asked for again when it expands", async () => {
  await withView([note("a", 10, "1 + 1", true)], async (opened) => {
    opened.view.seen(SCREEN);
    await eventually(() => opened.events.length > 0, "the first answer");
    await change(opened, { command: "board.block.expand", input: { ids: ["a"] } });
    assertEquals(opened.solve.works.length, 1, "its summary was current, so nothing is redone");
    assertEquals(opened.solve.moved, [], "and nothing is waiting to move");
  });
});

Deno.test("collapsed note: hostile: ids named like inherited properties are notes like any other", async () => {
  const blocks = [note("constructor", 10, "1 + 1", true), note("toString", 10, "2 + 2")];
  await withView(blocks, async (opened) => {
    opened.view.seen(SCREEN);
    assertEquals(opened.solve.moved, [{ note: "toString", priority: "visible" }]);
    await change(opened, { command: "board.block.expand", input: { ids: ["constructor"] } });
    assertEquals(opened.solve.moved.at(-1), { note: "constructor", priority: "visible" });
  }, true);
});

Deno.test("collapsed note: a collapsed note is background whatever its place, and an open one by where it lies", () => {
  const onScreen = { x: 10, y: 10, w: 100, h: 100 };
  const offScreen = { x: 5_000, y: 10, w: 100, h: 100 };
  assertEquals(untypedPriority({ ...onScreen, collapsed: true }, SCREEN), "background");
  assertEquals(untypedPriority({ ...offScreen, collapsed: true }, SCREEN), "background");
  assertEquals(untypedPriority({ ...onScreen, collapsed: true }, null), "background");
  assertEquals(untypedPriority({ ...onScreen, collapsed: false }, SCREEN), "visible");
  assertEquals(untypedPriority({ ...onScreen }, SCREEN), "visible", "a block that says nothing");
  assertEquals(untypedPriority({ ...offScreen, collapsed: false }, SCREEN), "background");
});

Deno.test("collapsed note: a changed text is typing when open and background when collapsed", () => {
  assertEquals(changedPriority({ ...SCREEN, collapsed: false }), "typing");
  assertEquals(changedPriority({ ...SCREEN }), "typing");
  assertEquals(changedPriority({ ...SCREEN, collapsed: true }), "background");
});

Deno.test("collapsed note: the waiting notes on screen move up without the collapsed ones", () => {
  const blocks = new Map([
    ["open", { x: 0, y: 0, w: 10, h: 10, collapsed: false }],
    ["folded", { x: 0, y: 0, w: 10, h: 10, collapsed: true }],
    ["plain", { x: 0, y: 0, w: 10, h: 10 }],
    ["off", { x: 9_000, y: 0, w: 10, h: 10, collapsed: false }],
  ]);
  const blockOf = (id: string) => blocks.get(id);
  assertEquals(waitingInArea(["open", "folded", "plain", "off", "gone"], blockOf, SCREEN), [
    "open",
    "plain",
  ]);
});

Deno.test("collapsed note: 10,000 collapsed notes on screen are all left behind", () => {
  const ids = Array.from({ length: 10_000 }, (_, index) => `n${index}`);
  const folded = { x: 0, y: 0, w: 10, h: 10, collapsed: true };
  assertEquals(waitingInArea(ids, () => folded, SCREEN), []);
  assertEquals(
    ids.map(() => untypedPriority(folded, SCREEN)).every((priority) => priority === "background"),
    true,
  );
  // Every tenth one is open: exactly those move up.
  const open = { ...folded, collapsed: false };
  const moved = waitingInArea(ids, (id) => Number(id.slice(1)) % 10 === 0 ? open : folded, SCREEN);
  assertEquals(moved.length, 1_000);
});

Deno.test("collapsed note: hostile: prototype words as waiting collapsed notes move nothing", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = new Map(PROTOTYPE_WORDS.map((word) => [word, {
      x: 0,
      y: 0,
      w: 10,
      h: 10,
      collapsed: true,
    }]));
    assertEquals(waitingInArea(PROTOTYPE_WORDS, (id) => blocks.get(id), SCREEN), []);
    // A word the board does not hold is left out, collapsed or not.
    assertEquals(waitingInArea(PROTOTYPE_WORDS, () => undefined, SCREEN), []);
  });
});
