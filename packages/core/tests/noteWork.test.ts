/**
 * @module
 * The results of a board's notes for whoever writes them down (`noteWork.ts`, #3986): the ones a
 * view has worked out of the very text are lent, waiting for those under way, and every other text
 * is worked out on its own, so an export never leaves out a result because nobody had the board open,
 * writes one of the text before, or loses one to another read of the same note at once. A note Solve
 * fails on, or all of them while it is off, is left out and nothing else is lost.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import type { NoteWorkedOut, SolvePriority } from "@notorious/solve-engine";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { BoardView, type Solve } from "../src/boardView.ts";
import { workNotes } from "../src/noteWork.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * One text a pool was asked to work out.
 */
interface Asked {
  readonly key: string;
  readonly text: string;
  readonly priority: SolvePriority;
}

/**
 * A pool as the real one answers: a newer text of a key overtakes an older one still waiting, whose
 * answer is null. It answers on the next turn, or when `release` is called while `held`.
 */
class Pool implements Solve {
  readonly asked: Asked[] = [];
  held = false;
  readonly #latest = new Map<string, number>();
  #waiting: (() => void)[] = [];

  work(key: string, text: string, priority: SolvePriority): Promise<NoteWorkedOut | null> {
    this.asked.push({ key, text, priority });
    const turn = this.asked.length;
    this.#latest.set(key, turn);
    return new Promise((resolve, reject) => {
      const answer = () => {
        if (this.#latest.get(key) !== turn) return resolve(null);
        if (text.startsWith("fails")) return reject(new TypeError("the worker stopped"));
        resolve({ lines: [{ line: 0, text: `= ${text}`, error: false }] });
      };
      if (this.held) this.#waiting.push(answer);
      else setTimeout(answer, 0);
    });
  }

  prioritize(): void {}

  release(): void {
    this.held = false;
    for (const answer of this.#waiting.splice(0)) answer();
  }
}

/**
 * The results as plain text by note.
 */
function told(worked: ReadonlyMap<string, NoteWorkedOut>): Record<string, string | undefined> {
  return Object.fromEntries([...worked].map(([id, note]) => [id, note.lines[0]?.text]));
}

/**
 * A person's view of a board of `notes` on `pool`, and an agent that types ahead of a note's text.
 */
async function withView(
  notes: Readonly<Record<string, string>>,
  pool: Pool,
  run: (view: BoardView, type: (id: string, text: string) => Promise<void>) => Promise<void>,
): Promise<void> {
  const server = new CollaborationServer();
  server.openBoard(BOARD, Board.create());
  const connect = async (kind: "person" | "agent", name: string) => {
    const [client, end] = inProcessPair();
    server.connect(end);
    const made = new CollaborationClient(client);
    await made.hello({ kind, name });
    return { client: made, replica: await made.subscribe(BOARD) };
  };
  // The board is filled before the person's view opens, as a board from the vault is.
  const agent = await connect("agent", "Writer");
  const change = async (command: string, input: unknown) => {
    const done = await agent.client.run(BOARD, [{ command, input }]);
    assert(done.type === "done", JSON.stringify(done));
  };
  for (const [id, text] of Object.entries(notes)) {
    const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text };
    await change("board.block.add", { block });
  }
  const person = await connect("person", "Sam");
  const view = new BoardView(BOARD, person.client, person.replica, () => {}, pool);
  try {
    await run(view, (id, text) => change("board.text.insert", { id, at: 0, text }));
  } finally {
    view.close();
    server.close();
  }
}

Deno.test("note work: with no board open each note is worked out from the text given", async () => {
  const pool = new Pool();
  const notes = [{ id: "n1", text: "1 + 1" }, { id: "n2", text: "2 + 2" }];
  assertEquals(told(await workNotes(pool, null, notes)), { n1: "= 1 + 1", n2: "= 2 + 2" });
  assertEquals(await workNotes(pool, null, []), new Map());
  assertEquals(pool.asked.length, 2);
});

Deno.test("note work: two reads of one note at once each have its results", async () => {
  const pool = new Pool();
  pool.held = true;
  const reads = ["1 + 1", "1 + 1", "3 + 3"].map((text) =>
    workNotes(pool, null, [{ id: "n1", text }])
  );
  await eventually(() => Promise.resolve(pool.asked.length === 3), "three texts asked for");
  pool.release();
  const results = (await Promise.all(reads)).map(told);
  assertEquals(results, [{ n1: "= 1 + 1" }, { n1: "= 1 + 1" }, { n1: "= 3 + 3" }]);
});

Deno.test("note work: a note goes ahead with those on screen, a board's notes wait behind them", async () => {
  const pool = new Pool();
  const board = Array.from({ length: 9 }, (_unused, index) => ({ id: `n${index}`, text: "1" }));
  await workNotes(pool, null, board.slice(0, 8));
  await workNotes(pool, null, board);
  const priorities = pool.asked.map((asked) => asked.priority);
  assertEquals(new Set(priorities.slice(0, 8)), new Set(["visible"]));
  assertEquals(new Set(priorities.slice(8)), new Set(["background"]));
});

Deno.test("note work: a note Solve fails on is left out and logged, and the rest keep their results", async () => {
  const lines: string[] = [];
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const notes = [{ id: "bad", text: "fails" }, { id: "n1", text: "1 + 1" }];
    assertEquals(told(await workNotes(new Pool(), null, notes)), { n1: "= 1 + 1" });
    assertEquals(lines.length, 1);
  } finally {
    restore();
  }
  // Solve is off: the pool answers nothing for any note.
  const off: Solve = { work: () => Promise.resolve(null), prioritize: () => {} };
  assertEquals(await workNotes(off, null, [{ id: "n1", text: "1 + 1" }]), new Map());
});

Deno.test("note work: a board just opened lends the results it is still working out, asked once", async () => {
  const pool = new Pool();
  pool.held = true;
  const words = Object.fromEntries(PROTOTYPE_WORDS.map((word) => [word, `${word} = 1`]));
  const ids = Object.keys(words).filter((id) => /^[A-Za-z0-9_-]+$/.test(id));
  await withView({ n1: "1 + 1", n2: "2 + 2" }, pool, async (view) => {
    await eventually(() => Promise.resolve(pool.asked.length === 2), "the view's notes asked for");
    const notes = [{ id: "n1", text: "1 + 1" }, { id: "n2", text: "2 + 2" }];
    const reading = workNotes(pool, view, notes);
    pool.release();
    assertEquals(told(await reading), { n1: "= 1 + 1", n2: "= 2 + 2" });
    assertEquals(pool.asked.length, 2, "a note the view has is not worked out twice");
    // A name of nothing on the board is worked out like any other text, never read off an object.
    for (const id of ids) {
      assertEquals(
        (await workNotes(pool, view, [{ id, text: "7" }])).get(id)?.lines[0]?.text,
        "= 7",
      );
    }
  });
});

Deno.test("note work: a text the view does not have yet is never answered with the results of the one before", async () => {
  const pool = new Pool();
  await withView({ n1: "1 + 1" }, pool, async (view, type) => {
    await eventually(
      async () => (await view.snapshot()).results.length === 1,
      "the first text worked out",
    );
    // The board took the new text; the view may not hold it yet, or be working it out still.
    await type("n1", "5 + ");
    // A read made before the change is still told the results of the text it holds.
    for (const text of ["5 + 1 + 1", "1 + 1"]) {
      const worked = await workNotes(pool, view, [{ id: "n1", text }]);
      assertEquals(told(worked), { n1: `= ${text}` });
    }
  });
});

Deno.test("note work: a new text Solve fails on leaves the card's old results behind", async () => {
  const pool = new Pool();
  await withView({ n1: "1 + 1" }, pool, async (view, type) => {
    await eventually(
      async () => (await view.snapshot()).results.length === 1,
      "the first text worked out",
    );
    routeErrorLog(() => {})();
    const restore = routeErrorLog(() => {});
    try {
      await type("n1", "fails ");
      const text = "fails 1 + 1";
      await eventually(
        () =>
          Promise.resolve(pool.asked.some((asked) => asked.key === "n1" && asked.text === text)),
        "the view asking for the new text",
      );
      assertEquals(await workNotes(pool, view, [{ id: "n1", text }]), new Map());
    } finally {
      restore();
    }
  });
});
