/**
 * @module
 * A board's view reads its blocks a slice at a time (#1531): opening a view of a large board lets
 * the core's other messages run between slices, every block is in the snapshot, and a change that
 * lands while the blocks are read is in it too. Hostile: ids named like inherited properties, a
 * board that keeps changing while it is read, and a view closed mid-read.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import type { NoteWorkedOut } from "@notorious/solve-engine";
import { InvalidOperationError } from "@notorious/validation/errors";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { BoardView, READ_SLICE_MS, type Solve } from "../src/boardView.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A Solve pool that answers nothing, counting what it is asked.
 */
class QuietSolve implements Solve {
  asked = 0;
  work(): Promise<NoteWorkedOut | null> {
    this.asked += 1;
    return Promise.resolve(null);
  }
  prioritize(): void {}
}

/**
 * A call that adds shape `id` at `x`.
 */
function shape(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 100, h: 60, text: `${x} + 1` } },
  };
}

/**
 * A board of `ids`, a view of it for the person, and an agent that writes to it.
 */
async function withBoard(
  ids: readonly string[],
  run: (view: BoardView, agent: CollaborationClient, solve: QuietSolve) => Promise<void>,
): Promise<void> {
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
  const written = await agent.run(BOARD, ids.map((id, at) => shape(id, at * 120)));
  assert(written.type === "done", written.type === "refused" ? written.message : written.type);
  const person = await connect("person", "Sam");
  const replica = await person.subscribe(BOARD);
  const solve = new QuietSolve();
  const view = new BoardView(BOARD, person, replica, () => {}, solve);
  try {
    await run(view, agent, solve);
  } finally {
    view.close();
    server.close();
  }
}

/**
 * `count` block ids.
 */
function idsOf(count: number): string[] {
  return Array.from({ length: count }, (_value, at) => `b${at.toString().padStart(5, "0")}`);
}

Deno.test("sliced read: other work runs while a large board's blocks are read", async () => {
  await withBoard(idsOf(1500), async (view, _agent, solve) => {
    // A timer chain stands in for the core's other messages: it runs between the slices.
    let turns = 0;
    let longest = 0;
    let last = performance.now();
    let watching = true;
    const tick = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      turns += 1;
      if (watching) setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
    const snapshot = await view.snapshot();
    watching = false;
    assertEquals(snapshot.blocks.length, 1500);
    assert(turns >= 2, `the read let other work run (${turns} turns)`);
    // A slice keeps to its budget, give or take one block and the machine's noise.
    assertFasterThan(longest, READ_SLICE_MS * 25, `the longest wait was ${longest.toFixed(1)} ms`);
    assertEquals(solve.asked, 1500, "every note is worked out once the read is done");
  });
});

Deno.test("sliced read: a change that lands while the blocks are read is in the snapshot", async () => {
  await withBoard(idsOf(800), async (view, agent) => {
    const reading = view.snapshot();
    const moved = await agent.run(BOARD, [{
      command: "board.block.move",
      input: { id: "b00007", x: 9999, y: 50 },
    }]);
    assert(moved.type === "done");
    assert(await view.caughtUp(moved.seq ?? 0));
    await reading;
    const snapshot = await view.snapshot();
    const block = snapshot.blocks.find((each) => each.id === "b00007");
    assertEquals([block?.x, block?.y], [9999, 50]);
    assert(snapshot.seq >= (moved.seq ?? 0));
  });
});

Deno.test("sliced read: a board that keeps changing as it is read still answers, whole", async () => {
  await withBoard(idsOf(600), async (view, agent) => {
    const reading = view.snapshot();
    const writes: Promise<unknown>[] = [];
    for (let step = 0; step < 12; step++) {
      writes.push(agent.run(BOARD, [{
        command: "board.block.move",
        input: { id: "b00001", x: step, y: 0 },
      }]));
    }
    await Promise.all(writes);
    const snapshot = await reading;
    assertEquals(snapshot.blocks.length, 600);
    // An agent's write is answered before its batch reaches the person's replica, a frame later
    // at most: the view answers the last move once it has arrived.
    let x: number | undefined;
    for (let wait = 0; wait < 100 && x !== 11; wait += 1) {
      x = (await view.snapshot()).blocks.find((each) => each.id === "b00001")?.x;
      if (x !== 11) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assertEquals(x, 11);
  });
});

Deno.test("sliced read: ids named like inherited properties are blocks like any other", async () => {
  const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word));
  await withBoard(words, async (view) => {
    const ids = (await view.snapshot()).blocks.map((block) => block.id).sort();
    assertEquals(ids, [...words].sort());
  });
});

Deno.test("sliced read: a view closed while it is read never answers an empty board (#4342)", async () => {
  await withBoard(idsOf(800), async (view) => {
    const reading = view.snapshot();
    view.close();
    await assertRejects(() => reading, InvalidOperationError, "closed while it was read");
  });
});

Deno.test("sliced read: two callers share one read", async () => {
  await withBoard(idsOf(400), async (view) => {
    const [first, second] = await Promise.all([view.snapshot(), view.snapshot()]);
    assert(first.blocks.length === 400 && second.blocks.length === 400);
    assert(first.blocks[0] === second.blocks[0], "the same read's blocks");
  });
});
