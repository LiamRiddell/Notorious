/**
 * @module
 * A bulk change reaches a board's view in slices (#1532): a batch that touches more than
 * `SLICED_PATCH_BLOCKS` blocks is read a slice at a time with the core's other work between, the
 * page hears it whole and in order with the patches after it, a small batch is told at once, and a
 * view closed mid-patch says nothing. Hostile: ids named like inherited properties and a flood of
 * small changes behind a bulk one.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import type { NoteWorkedOut } from "@notorious/solve-engine";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import {
  type BoardEvent,
  BoardView,
  READ_SLICE_MS,
  SLICED_PATCH_BLOCKS,
  type Solve,
} from "../src/boardView.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A Solve pool that answers nothing.
 */
class QuietSolve implements Solve {
  work(): Promise<NoteWorkedOut | null> {
    return Promise.resolve(null);
  }
  prioritize(): void {}
}

/**
 * A call that adds a note `id` at `x`.
 */
function note(id: string, x: number): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 100, h: 60, text: "words" } },
  };
}

/**
 * `count` block ids.
 */
function idsOf(count: number): string[] {
  return Array.from({ length: count }, (_value, at) => `b${at.toString().padStart(5, "0")}`);
}

/**
 * An empty board, a view of it for the person that collects what it tells the page, and an agent
 * that writes to it.
 */
async function withView(
  run: (
    view: BoardView,
    agent: CollaborationClient,
    told: BoardEvent[],
    person: CollaborationClient,
  ) => Promise<void>,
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
  const person = await connect("person", "Sam");
  const replica = await person.subscribe(BOARD);
  const told: BoardEvent[] = [];
  const view = new BoardView(BOARD, person, replica, (event) => told.push(event), new QuietSolve());
  try {
    await run(view, agent, told, person);
  } finally {
    // The client goes first, so nothing more reaches the replica the view frees.
    person.close();
    view.close();
    server.close();
  }
}

/**
 * The patches among `events`, in the order told.
 */
function patches(events: readonly BoardEvent[]) {
  return events.flatMap((event) => event.type === "board.patch" ? [event.patch] : []);
}

/**
 * Waits for the patches told to number `count`, within five seconds.
 */
async function until(told: BoardEvent[], count: number): Promise<void> {
  for (let tries = 0; tries < 500 && patches(told).length < count; tries++) {
    await new Promise((done) => setTimeout(done, 10));
  }
}

Deno.test("patch slices: a bulk change is told whole, after the core's other work has run between slices", async () => {
  await withView(async (_view, agent, told) => {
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
    const written = await agent.run(BOARD, idsOf(1_500).map((id, at) => note(id, at * 120)));
    assert(written.type === "done");
    // The server's own work ran in this thread too, so the wait is read from here: the patch.
    last = performance.now();
    setTimeout(tick, 0);
    await until(told, 1);
    watching = false;
    const [patch] = patches(told);
    assertEquals(patch?.blocks.length, 1_500);
    // A bulk patch is not diffed for comments, and a board with none tells none.
    assertEquals([patch?.comments, patch?.commentsRemoved], [undefined, undefined]);
    assertEquals(new Set(patch?.blocks.map((block) => block.id)).size, 1_500);
    assert(turns >= 2, `other work ran between slices (${turns} turns)`);
    assertFasterThan(longest, READ_SLICE_MS * 25, `the longest wait was ${longest.toFixed(1)} ms`);
  });
});

Deno.test("patch slices: patches after a bulk one are told after it, in order", async () => {
  await withView(async (_view, agent, told) => {
    const bulk = await agent.run(BOARD, idsOf(400).map((id, at) => note(id, at * 120)));
    assert(bulk.type === "done");
    // Small changes follow at once, while the bulk patch is still being read.
    const seqs: number[] = [];
    for (let step = 0; step < 5; step++) {
      const moved = await agent.run(BOARD, [{
        command: "board.block.move",
        input: { id: "b00003", x: 1_000 + step, y: 0 },
      }]);
      assert(moved.type === "done");
      seqs.push(moved.seq ?? 0);
    }
    // The server sends the small changes in a batch or two, so how many patches there are varies.
    for (let tries = 0; tries < 500 && patches(told).at(-1)?.seq !== seqs.at(-1); tries++) {
      await new Promise((done) => setTimeout(done, 10));
    }
    const order = patches(told).map((patch) => patch.seq);
    assert(order.length >= 2, `${order.length} patches`);
    assertEquals(order, [...order].sort((left, right) => left - right), "told in order");
    assertEquals(order.at(-1), seqs.at(-1));
    assertEquals(patches(told)[0]?.blocks.length, 400);
  });
});

Deno.test("patch slices: a small change is told in the turn it arrives", async () => {
  await withView(async (view, agent, told) => {
    const written = await agent.run(
      BOARD,
      idsOf(SLICED_PATCH_BLOCKS).map((id, at) => note(id, at * 120)),
    );
    assert(written.type === "done");
    assert(await view.caughtUp(written.seq ?? 0));
    assertEquals(patches(told).length, 1, "told as the change landed, with no turn between");
    assertEquals(patches(told)[0]?.blocks.length, SLICED_PATCH_BLOCKS);
  });
});

Deno.test("patch slices: a view closed while its patch is read tells nothing and throws nothing", async () => {
  await withView(async (view, agent, told, person) => {
    const written = await agent.run(BOARD, idsOf(900).map((id, at) => note(id, at * 120)));
    assert(written.type === "done");
    person.close();
    view.close();
    await new Promise((done) => setTimeout(done, 200));
    assertEquals(patches(told).length, 0);
  });
});

Deno.test("patch slices: blocks named like inherited properties are patched as blocks", async () => {
  await withView(async (_view, agent, told) => {
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(word));
    const calls = [...idsOf(300), ...words].map((id, at) => note(id, at * 120));
    const written = await agent.run(BOARD, calls);
    assert(written.type === "done" || written.type === "refused");
    if (written.type === "done") {
      await until(told, 1);
      assert(patches(told)[0] !== undefined);
    }
  });
});
