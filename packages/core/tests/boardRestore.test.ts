/**
 * Restoring a board to a point of its history through the core (#454, ADR-0244):
 * `vault.board.restore.plan` counts what a restore would add, change and remove without changing
 * anything, and `vault.board.restore` runs the commands the history worker plans as the
 * person's one change, with a note naming the point. It restores to before the board existed,
 * does nothing when the board already is as it was, is refused (and changes nothing) while
 * another writer holds a lock on a block it would change, refuses a board the vault does not
 * hold, and is undone by the person's own undo.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { BOARD_RESTORE, type BoardRestoreView, type CommandCall } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { IDLE_UNLOAD_MS } from "../src/boardResidency.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { FakeClock } from "./fakeClock.ts";
import { HISTORY_STAND_INS } from "./historyStandIns.ts";
import { ask, refusalOf, send } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, and the open vault's board.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly board: string;
  readonly entry: string;
}

/**
 * A core with a vault open holding one board, and a page bridge to it.
 */
async function withBoard(
  run: (opened: Opened) => Promise<void>,
  clock: FakeClock | null = null,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-restore-" }));
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      // The history plugin's commands, which its package declares and the app composes.
      pluginCommands: [HISTORY_STAND_INS],
      ...(clock === null ? {} : { residency: { clock } }),
    },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Restore", join(root, "Documents"));
    const made = await boardInProject(core, "Board");
    const board = made.board ?? "";
    const entry = made.created ?? "";
    await run({ core, bridge, board, entry });
  } finally {
    bridge.close();
    // A close that fails fails the test, and the folder goes either way.
    try {
      await core.close();
    } finally {
      await Deno.remove(root, { recursive: true });
    }
  }
}

/**
 * A client of the board, connected as `kind` working in `thread`.
 */
async function writer(
  core: AppCore,
  board: string,
  kind: "person" | "agent",
  thread: string | null = null,
): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  await client.hello(
    { kind, name: kind === "person" ? "Sam" : thread ?? "scout" },
    thread ?? undefined,
  );
  await client.subscribe(board);
  return client;
}

function add(id: string, x = 0): CommandCall {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120 } },
  };
}

function move(id: string, x: number): CommandCall {
  return { command: "board.block.move", input: { id, x, y: 0 } };
}

/**
 * Runs `commands` as `client` and waits until the core's copy of the board holds the change.
 * The writer keeps whatever editing locks the change took, as a writer still working does.
 */
async function run(
  core: AppCore,
  client: CollaborationClient,
  board: string,
  ...calls: CommandCall[]
) {
  const reply = await client.run(board, calls);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  // The core hears the change after the writer's reply, later still on a busy machine (#1260).
  await eventually(
    async () => (await core.openBoard(board)).seq >= (reply.seq ?? 0),
    "the change reaching the core",
  );
}

/**
 * Releases the writer's editing locks on every block of the board.
 */
async function release(core: AppCore, client: CollaborationClient, board: string) {
  await client.unlock(board, (await core.openBoard(board)).blocks.map((block) => block.id));
}

/**
 * The number of the board's latest change in its history, and its timeline.
 */
async function history(core: AppCore, board: string) {
  const session = await core.replayOpen(board);
  try {
    const timeline = await core.replayTimeline(session.session, 0, 1_000, null);
    return { last: timeline.total - 1, entries: timeline.entries };
  } finally {
    await core.replayClose(session.session);
  }
}

/**
 * The board's blocks as id and x, sorted.
 */
async function blocksOf(core: AppCore, board: string): Promise<Record<string, number>> {
  const snapshot = await core.openBoard(board);
  return Object.fromEntries(snapshot.blocks.map((block) => [block.id, block.x] as const).sort());
}

/**
 * Waits until the core's copy of the board shows `expected`.
 */
async function shows(core: AppCore, board: string, expected: Record<string, number>) {
  // Sorted as `blocksOf` sorts, so the order the test names them in does not matter.
  const wanted = JSON.stringify(Object.fromEntries(Object.entries(expected).sort()));
  await eventually(
    async () => JSON.stringify(await blocksOf(core, board)) === wanted,
    `the board showing ${wanted}`,
  ).catch(async (error: unknown) => {
    // Past the wait, the board as it is and as it should be say more than the wait's name.
    assertEquals(await blocksOf(core, board), expected);
    throw error;
  });
}

/**
 * Plans (`plan`) or runs a restore through the page's `command.run`, read through its schema.
 */
async function restore(
  bridge: PageBridge,
  board: string,
  at: { index?: number; time?: number },
  plan = false,
): Promise<BoardRestoreView> {
  const answer = await ask(bridge, {
    type: "command.run",
    command: plan ? "vault.board.restore.plan" : "vault.board.restore",
    input: { board, ...at },
  });
  return BOARD_RESTORE.read(answer, "restored");
}

/**
 * A board whose history is the person's two notes, then an agent's work: it adds a note, moves
 * the person's, and leaves. Answers the number of the person's last change.
 */
async function worked(core: AppCore, board: string): Promise<number> {
  const person = await writer(core, board, "person");
  const agent = await writer(core, board, "agent", "t-planner");
  try {
    await run(core, person, board, add("mine", 10), add("also", 50));
    await release(core, person, board);
    const point = (await history(core, board)).last;
    await run(core, agent, board, add("plan-1", 400), move("mine", 900));
    await release(core, agent, board);
    return point;
  } finally {
    person.close();
    agent.close();
  }
}

Deno.test("board restore through the core: the plan counts, changes nothing, and the restore puts the board back", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    const point = await worked(core, board);
    const before = await history(core, board);
    const planned = await restore(bridge, board, { index: point }, true);
    assertEquals(planned.blocks, { added: 0, changed: 1, removed: 1 });
    assertEquals([planned.nothing, planned.restored, planned.refused], [false, false, null]);
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
    assertEquals((await history(core, board)).last, before.last, "a plan writes nothing");

    const done = await restore(bridge, board, { index: point });
    assertEquals([done.restored, done.refused, done.point], [true, null, point]);
    await shows(core, board, { mine: 10, also: 50 });
    // It is one new change by the person, with a note naming the point.
    const after = await history(core, board);
    assertEquals(after.last, before.last + 1);
    const entry = after.entries.at(-1);
    assertEquals(entry?.author, { kind: "person", name: "Sam" });
    assert(entry?.note?.startsWith(`Restored the board to change ${point + 1}`), entry?.note ?? "");
  });
});

Deno.test("board restore through the core: the writer's own undo takes the restore back, and redo does it again", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    const point = await worked(core, board);
    await restore(bridge, board, { index: point });
    await shows(core, board, { mine: 10, also: 50 });
    const undone = await core.history(board, "undo");
    assert(undone.ok);
    await shows(core, board, { mine: 900, also: 50, "plan-1": 400 });
    const redone = await core.history(board, "redo");
    assert(redone.ok);
    await shows(core, board, { mine: 10, also: 50 });
  });
});

Deno.test("board restore through the core: to before the board existed empties it, and undo brings it back", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const planned = await restore(bridge, board, { index: -1 }, true);
    assertEquals(planned.point, -1);
    assertEquals(planned.blocks, { added: 0, changed: 0, removed: 3 });
    const done = await restore(bridge, board, { index: -1 });
    assertEquals([done.restored, done.note], [
      true,
      "Restored the board to before its first change",
    ]);
    await shows(core, board, {});
    assert((await core.history(board, "undo")).ok);
    await shows(core, board, { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("board restore through the core: to now, or past it, has nothing to do and writes no change", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const before = await history(core, board);
    for (const at of [{ index: before.last }, { index: before.last + 1_000 }]) {
      const done = await restore(bridge, board, at);
      assertEquals([done.nothing, done.restored, done.refused], [true, false, null]);
      assertEquals([done.blocks.added, done.blocks.changed, done.blocks.removed], [0, 0, 0]);
    }
    const late = await restore(bridge, board, { index: before.last + 1_000 });
    assertEquals([late.clamped, late.point], [true, before.last]);
    assertEquals((await history(core, board)).last, before.last);
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("board restore through the core: a point named by time goes to the last change made by then", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const entries = (await history(core, board)).entries;
    const mine = entries.find((entry) => entry.author?.kind === "person" && entry.blocks === 2);
    assert(mine !== undefined);
    // The history records seconds, and the agent's change came less than a second after, so
    // a time can name the person's change only when the agent's is later by a whole second.
    const planned = await restore(bridge, board, { time: 1 }, true);
    assertEquals([planned.clamped, planned.point], [true, -1]);
    const latest = await restore(bridge, board, { time: Date.now() + 60_000 }, true);
    assertEquals([latest.clamped, latest.nothing], [true, true]);
  });
});

Deno.test("board restore through the core: a lock another writer holds on a block it would change refuses it, with nothing changed", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    const person = await writer(core, board, "person");
    const agent = await writer(core, board, "agent", "t-planner");
    try {
      await run(core, person, board, add("mine", 10));
      await release(core, person, board);
      const point = (await history(core, board)).last;
      // The agent holds the block, moves it and keeps working on it. It takes a held lock, which
      // the server renews while the agent works, rather than leaning on the editing lock the
      // move takes: that one ends after five seconds with no edit, which a busy machine can
      // spend before the restore looks (#1358).
      assertEquals((await agent.lock(board, ["mine"])).type, "done");
      await run(core, agent, board, move("mine", 900));
      const refused = await restore(bridge, board, { index: point });
      assertEquals(refused.restored, false);
      assert(refused.refused !== null && refused.refused.length > 0);
      assertEquals(await blocksOf(core, board), { mine: 900 });
      // The agent lets go and the same restore goes through.
      await release(core, agent, board);
      const done = await restore(bridge, board, { index: point });
      assertEquals([done.restored, done.refused], [true, null]);
      await shows(core, board, { mine: 10 });
    } finally {
      person.close();
      agent.close();
    }
  });
});

Deno.test("board restore through the core: a lock on a block the restore leaves alone does not refuse it", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    const person = await writer(core, board, "person");
    const agent = await writer(core, board, "agent", "t-planner");
    try {
      await run(core, person, board, add("mine", 10), add("also", 50));
      await release(core, person, board);
      const point = (await history(core, board)).last;
      await run(core, agent, board, move("mine", 900));
      await release(core, agent, board);
      // The agent now holds and works on a block that did not change since the point. A held
      // lock keeps the test honest on a busy machine: an editing lock that ran out before the
      // restore looked would let it pass without checking anything (#1358).
      assertEquals((await agent.lock(board, ["also"])).type, "done");
      await run(core, agent, board, move("also", 50));
      const done = await restore(bridge, board, { index: point });
      assertEquals([done.restored, done.refused], [true, null]);
      await shows(core, board, { mine: 10, also: 50 });
    } finally {
      person.close();
      agent.close();
    }
  });
});

Deno.test("board restore through the core: a board the vault does not hold, or has removed meanwhile, is refused", async () => {
  await withBoard(async ({ core, bridge, board, entry }) => {
    await worked(core, board);
    const gone = "01JB8Q0000000000000000XYZ0";
    for (const command of ["vault.board.restore", "vault.board.restore.plan"]) {
      const reply = await send(bridge, {
        type: "command.run",
        command,
        input: { board: gone, index: 0 },
      });
      assertEquals(refusalOf(reply), "no such board");
    }
    // Removing the board from the vault, as another window might meanwhile, refuses it too.
    await core.runCommand("vault.entry.remove", { entry });
    await assertRejects(
      () => core.runCommand("vault.board.restore", { board, index: 0 }),
      Error,
      "no such board",
    );
  });
});

Deno.test("board restore through the core: security: hostile boards and points are refused, and prototype words find nothing", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    // Prototype words are not board ids, so the command's schema refuses each one.
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const reply = await send(bridge, {
          type: "command.run",
          command: "vault.board.restore",
          input: { board: word, index: 0 },
        });
        assert(!reply.ok, word);
      }
    });
    const hostile: unknown[] = [
      { board, index: 0, time: 5 },
      { board },
      { board, index: 1.5 },
      { board, index: -2 },
      { board, index: "0" },
      { board, time: -1 },
      { board, index: Number.MAX_SAFE_INTEGER + 2 },
      { board: "<script>alert(1)</script>", index: 0 },
      { board: `${board}0`, index: 0 },
      { board: board.toLowerCase(), index: 0 },
      { board, index: 0, __proto__: { index: 0 } },
    ];
    for (const input of hostile) {
      const reply = await send(bridge, {
        type: "command.run",
        command: "vault.board.restore",
        input,
      });
      assert(!reply.ok, JSON.stringify(input));
    }
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("board restore through the core: a board that unloaded meanwhile loads again and is restored from what it saved", async () => {
  const clock = new FakeClock();
  await withBoard(async ({ core, bridge, board }) => {
    const point = await worked(core, board);
    const planned = await restore(bridge, board, { index: point }, true);
    // Nobody follows the board and no agent is connected, so it unloads once idle.
    clock.advance(IDLE_UNLOAD_MS * 3);
    await core.residencySettled();
    assert(!core.residency.loaded.includes(board), "the board unloaded");
    const done = await restore(bridge, board, { index: point });
    assertEquals([done.restored, done.refused], [true, null]);
    assertEquals(done.blocks, planned.blocks);
    await shows(core, board, { mine: 10, also: 50 });
  }, clock);
});
