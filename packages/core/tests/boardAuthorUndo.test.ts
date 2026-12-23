/**
 * Undoing one author's changes on a board since a time through the core (#456, ADR-0245):
 * `vault.board.writer.undo.plan` counts the changes in the span, the author's among them, and the
 * blocks and connectors taking them back would restore, without changing anything, and
 * `vault.board.writer.undo` runs the commands the history worker plans as the person's one
 * change, keeping every part another writer changed since. An author with no changes, a time in
 * the future or before the board existed, a look-alike name and hostile input give an honest
 * answer or a refusal; another writer's lock refuses it with nothing changed; the person's own
 * undo takes it back.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import { BOARD_AUTHOR_UNDO, type BoardAuthorUndoView, type CommandCall } from "@notorious/protocol";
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
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-author-undo-" }));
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
    await core.createVault("Author undo", join(root, "Documents"));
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
      await removeWithRetry(root);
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

const PLANNER = { kind: "agent", name: "t-planner" };

/**
 * Plans (`plan`) or runs undoing `author`'s changes since `since` through the page's
 * `command.run`, read through its schema.
 */
async function undo(
  bridge: PageBridge,
  board: string,
  author: { kind: string; name: string },
  since: number,
  plan = false,
): Promise<BoardAuthorUndoView> {
  const answer = await ask(bridge, {
    type: "command.run",
    command: plan ? "vault.board.writer.undo.plan" : "vault.board.writer.undo",
    input: { board, kind: author.kind, name: author.name, since },
  });
  return BOARD_AUTHOR_UNDO.read(answer, "undone");
}

/**
 * A board whose history is the person's two notes, then the planner agent's work: it adds a note
 * and moves the person's.
 */
async function worked(core: AppCore, board: string): Promise<void> {
  const person = await writer(core, board, "person");
  const agent = await writer(core, board, "agent", "t-planner");
  try {
    await run(core, person, board, add("mine", 10), add("also", 50));
    await release(core, person, board);
    await run(core, agent, board, add("plan-1", 400), move("mine", 900));
    await release(core, agent, board);
  } finally {
    person.close();
    agent.close();
  }
}

Deno.test("author undo through the core: the plan counts, changes nothing, and the undo takes the author's work back", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const before = await history(core, board);
    const planned = await undo(bridge, board, PLANNER, 0, true);
    assertEquals([planned.changes, planned.blocks, planned.connectors], [1, 2, 0]);
    assertEquals([planned.nothing, planned.undone, planned.refused], [false, false, null]);
    assertEquals(planned.span, before.last + 1);
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
    assertEquals((await history(core, board)).last, before.last, "a plan writes nothing");

    const done = await undo(bridge, board, PLANNER, 0);
    assertEquals([done.undone, done.refused], [true, null]);
    await shows(core, board, { mine: 10, also: 50 });
    // It is one new change by the person, with a note naming the author.
    const after = await history(core, board);
    assertEquals(after.last, before.last + 1);
    const entry = after.entries.at(-1);
    assertEquals(entry?.author, { kind: "person", name: "Sam" });
    assert(entry?.note?.startsWith("Undid t-planner's changes since"), entry?.note ?? "");
  });
});

Deno.test("author undo through the core: the person's own undo takes it back, and redo does it again", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    await undo(bridge, board, PLANNER, 0);
    await shows(core, board, { mine: 10, also: 50 });
    assert((await core.history(board, "undo")).ok);
    await shows(core, board, { mine: 900, also: 50, "plan-1": 400 });
    assert((await core.history(board, "redo")).ok);
    await shows(core, board, { mine: 10, also: 50 });
  });
});

Deno.test("author undo through the core: another writer's edit of the same block since is kept", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const person = await writer(core, board, "person");
    try {
      await run(core, person, board, move("mine", 123));
      await release(core, person, board);
    } finally {
      person.close();
    }
    const planned = await undo(bridge, board, PLANNER, 0, true);
    assertEquals([planned.blocks, planned.kept], [1, 1]);
    const done = await undo(bridge, board, PLANNER, 0);
    assertEquals([done.undone, done.refused], [true, null]);
    await shows(core, board, { mine: 123, also: 50 });
  });
});

Deno.test("author undo through the core: an author with no changes has nothing to do and writes no change", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const before = await history(core, board);
    const writers = [{ kind: "agent", name: "nobody" }, { kind: "person", name: "t-planner" }];
    for (const author of writers) {
      const done = await undo(bridge, board, author, 0);
      assertEquals([done.nothing, done.undone, done.refused, done.changes], [true, false, null, 0]);
    }
    assertEquals((await history(core, board)).last, before.last);
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("author undo through the core: a time in the future takes in nothing, one before the board existed takes in everything", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const future = await undo(bridge, board, PLANNER, Date.now() + 1e12);
    assertEquals([future.clamped, future.span, future.changes, future.nothing], [
      true,
      0,
      0,
      true,
    ]);
    const early = await undo(bridge, board, PLANNER, 1, true);
    assertEquals([early.clamped, early.point, early.changes], [true, -1, 1]);
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("author undo through the core: a look-alike name is another writer and changes nothing", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const names = ["t-plаnner", "t-planner​", "T-PLANNER", " t-planner"];
    for (const name of names) {
      const done = await undo(bridge, board, { kind: "agent", name }, 0);
      assertEquals([done.nothing, done.changes, done.undone], [true, 0, false], name);
    }
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("author undo through the core: a lock another writer holds on a block it would change refuses it, with nothing changed", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    const person = await writer(core, board, "person");
    const agent = await writer(core, board, "agent", "t-planner");
    const other = await writer(core, board, "agent", "t-other");
    try {
      await run(core, person, board, add("mine", 10));
      await release(core, person, board);
      await run(core, agent, board, move("mine", 900));
      await release(core, agent, board);
      // Another agent now holds the block while it works on its title, a part the undo leaves be.
      // It takes a held lock, which the server renews while the agent works, rather than
      // leaning on the editing lock the rename takes: that one ends after five seconds with no
      // edit, which a busy machine can spend before the undo looks (#1358).
      assertEquals((await other.lock(board, ["mine"])).type, "done");
      await run(core, other, board, {
        command: "board.block.rename",
        input: { id: "mine", title: "Mine" },
      });
      const refused = await undo(bridge, board, PLANNER, 0);
      assertEquals(refused.undone, false);
      assert(refused.refused !== null && refused.refused.length > 0);
      assertEquals(await blocksOf(core, board), { mine: 900 });
      await release(core, other, board);
      const done = await undo(bridge, board, PLANNER, 0);
      assertEquals([done.undone, done.refused], [true, null]);
      await shows(core, board, { mine: 10 });
    } finally {
      person.close();
      agent.close();
      other.close();
    }
  });
});

Deno.test("author undo through the core: a board the vault does not hold, or has removed meanwhile, is refused", async () => {
  await withBoard(async ({ core, bridge, board, entry }) => {
    await worked(core, board);
    // A board id the vault does not hold is refused by both commands.
    const gone = "01JB8Q0000000000000000XYZ0";
    for (const command of ["vault.board.writer.undo", "vault.board.writer.undo.plan"]) {
      const reply = await send(bridge, {
        type: "command.run",
        command,
        input: { board: gone, kind: "agent", name: "t-planner", since: 0 },
      });
      assertEquals(refusalOf(reply), "no such board");
    }
    await core.runCommand("vault.entry.remove", { entry });
    await assertRejects(
      () =>
        core.runCommand("vault.board.writer.undo", {
          board,
          kind: "agent",
          name: "t-planner",
          since: 0,
        }),
      Error,
      "no such board",
    );
  });
});

Deno.test("author undo through the core: security: hostile boards, kinds, names and times are refused", async () => {
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const reply = await send(bridge, {
          type: "command.run",
          command: "vault.board.writer.undo",
          input: { board: word, kind: "agent", name: "t-planner", since: 0 },
        });
        assert(!reply.ok, word);
        // A prototype word as the writer's name is a plain name that matches no one.
        const named = await undo(bridge, board, { kind: "agent", name: word }, 0);
        assertEquals([named.changes, named.undone], [0, false], word);
      }
    });
    const base = { board, kind: "agent", name: "t-planner", since: 0 };
    const hostile: unknown[] = [
      { ...base, kind: "robot" },
      { ...base, kind: "constructor" },
      { ...base, kind: undefined },
      { ...base, name: "" },
      { ...base, name: "x".repeat(81) },
      { ...base, name: 5 },
      { ...base, since: -1 },
      { ...base, since: Number.NaN },
      { ...base, since: "0" },
      { ...base, since: Number.MAX_SAFE_INTEGER },
      { ...base, board: "<script>alert(1)</script>" },
      { ...base, board: `${board}0` },
      { ...base, board: board.toLowerCase() },
      { ...base, __proto__: { since: 0 } },
      { board, kind: "agent", name: "t-planner" },
    ];
    for (const input of hostile) {
      const reply = await send(bridge, {
        type: "command.run",
        command: "vault.board.writer.undo",
        input,
      });
      assert(!reply.ok, JSON.stringify(input));
    }
    assertEquals(await blocksOf(core, board), { mine: 900, also: 50, "plan-1": 400 });
  });
});

Deno.test("author undo through the core: a board that unloaded meanwhile loads again and is undone from what it saved", async () => {
  const clock = new FakeClock();
  await withBoard(async ({ core, bridge, board }) => {
    await worked(core, board);
    const planned = await undo(bridge, board, PLANNER, 0, true);
    clock.advance(IDLE_UNLOAD_MS * 3);
    await core.residencySettled();
    assert(!core.residency.loaded.includes(board), "the board unloaded");
    const done = await undo(bridge, board, PLANNER, 0);
    assertEquals([done.undone, done.refused], [true, null]);
    assertEquals([done.blocks, done.changes], [planned.blocks, planned.changes]);
    await shows(core, board, { mine: 10, also: 50 });
  }, clock);
});
