/**
 * An agent's `vault.content.add` through a real core is the agent's (#2661, ADR-0505): the board's
 * history names the agent and its thread for the change, where the person's own add names the
 * person; the person's undo does not take an agent's block back, the undo by author does; and the
 * add stays inside the agent's scope, a board it does not reach refused before anything is made.
 */
import "#every-plugin-model";
import { STICKY_CORE } from "#sticky-core";
import { assert, assertEquals } from "@std/assert";
import { eventually } from "#test-kit";
import { join } from "@std/path";
import { ownField } from "@notorious/validation";
import { CollaborationClient } from "@notorious/collaboration-server";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { HISTORY_STAND_INS } from "./historyStandIns.ts";
import { runBoardCommand } from "./projectKit.ts";
import { OPEN_TICKET, SteerableTicket } from "./ticketStandIn.ts";

/**
 * A core with the plugins on and one vault with two boards: the vault's id and the boards'.
 */
async function withBoards(
  run: (core: AppCore, vault: string, board: string, other: string) => Promise<void>,
) {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-as-agent-" }));
  const core = await AppCore.start({
    ...STICKY_CORE,
    pluginCommands: [...STICKY_CORE.pluginCommands, HISTORY_STAND_INS],
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    keyStore: new MemoryKeyStore(),
    // Tables are held in the alpha (ADR-0424); the developer switch turns them on.
    unreleasedPlugins: true,
  }, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "Agents", location: root });
    const vault = ownField(ownField(made, "vault"), "id");
    const board = ownField(await runBoardCommand(core, { name: "Plan" }), "board");
    const other = ownField(await runBoardCommand(core, { name: "Elsewhere" }), "board");
    assert(typeof vault === "string" && typeof board === "string" && typeof other === "string");
    await run(core, vault, board, other);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * An add of a table block `id` on `board` with the first content of a dataset.
 */
function add(board: string, id: string) {
  const block = { id, kind: "table", x: 0, y: 0, w: 400, h: 200 };
  const edits = [{ operation: "set", root: "columns", key: "c1", value: "Name" }];
  return { board, block, type: "dataset", edits };
}

const SCOPE = { groups: null, name: "Planner", thread: "t-plan-1", ticket: OPEN_TICKET } as const;

/**
 * The board's history as its timeline reads it, oldest first.
 */
async function timeline(core: AppCore, board: string) {
  const session = await core.replayOpen(board);
  try {
    return (await core.replayTimeline(session.session, 0, 1_000, null)).entries;
  } finally {
    await core.replayClose(session.session);
  }
}

const blocksOf = async (core: AppCore, board: string) =>
  (await core.openBoard(board)).blocks.map((block) => block.id);

/**
 * Waits until the board the page reads shows block `id`, or no longer shows it.
 */
const shows = (core: AppCore, board: string, id: string, shown: boolean) =>
  eventually(
    async () => (await blocksOf(core, board)).includes(id) === shown,
    `board ${shown ? "shows" : "no longer shows"} ${id}`,
  );

Deno.test("agent content add as the agent: the board's history names the agent and its thread, and the person's own add names the person", async () => {
  await withBoards(async (core, vault, board) => {
    const scope = { ...SCOPE, boards: [board] };
    const answer = await core.agentVaultRunner(
      "vault.content.add",
      add(board, "mine"),
      vault,
      "key-1",
      scope,
    );
    assertEquals(ownField(answer, "ok"), true, JSON.stringify(answer));
    await shows(core, board, "mine", true);
    const own = await core.runCommand("vault.content.add", add(board, "yours"), vault);
    assertEquals(ownField(own, "ok"), true, JSON.stringify(own));
    await shows(core, board, "yours", true);
    const entries = (await timeline(core, board)).slice(-2);
    assertEquals(entries.map((entry) => entry.author), [
      { kind: "agent", name: "Planner" },
      { kind: "person", name: "Sam" },
    ]);
    assertEquals(entries[0]?.thread, "t-plan-1");
    assertEquals(entries[1]?.thread, null);
  });
});

Deno.test("agent content add as the agent: the person's undo leaves it, the undo by author takes the block back", async () => {
  await withBoards(async (core, vault, board) => {
    const scope = { ...SCOPE, boards: [board] };
    await core.agentVaultRunner("vault.content.add", add(board, "mine"), vault, "key-1", scope);
    await shows(core, board, "mine", true);
    // Nothing in the person's undo history is the agent's, so the person's undo has nothing to do.
    const person = await core.history(board, "undo");
    assertEquals(person.ok, false);
    assert((await blocksOf(core, board)).includes("mine"));
    const undone = await core.runCommand("vault.board.writer.undo", {
      board,
      kind: "agent",
      name: "Planner",
      since: 0,
    }, vault);
    assertEquals(ownField(undone, "undone"), true, JSON.stringify(undone));
    await shows(core, board, "mine", false);
  });
});

Deno.test("agent content add as the agent: another agent's name, or the person's, is not this agent's change to undo", async () => {
  await withBoards(async (core, vault, board) => {
    const scope = { ...SCOPE, boards: [board] };
    await core.agentVaultRunner("vault.content.add", add(board, "mine"), vault, "key-1", scope);
    await shows(core, board, "mine", true);
    // Look-alike names and the other kind are other writers: nothing of the agent's is undone.
    for (const name of ["planner", "Planner ", "Plаnner"]) {
      const undone = await core.runCommand("vault.board.writer.undo", {
        board,
        kind: "agent",
        name,
        since: 0,
      }, vault).catch((failure: unknown) => failure);
      assert(ownField(undone, "undone") !== true, name);
    }
    const asPerson = await core.runCommand("vault.board.writer.undo", {
      board,
      kind: "person",
      name: "Planner",
      since: 0,
    }, vault).catch((failure: unknown) => failure);
    assert(ownField(asPerson, "undone") !== true);
    assert((await blocksOf(core, board)).includes("mine"));
  });
});

Deno.test("agent content add as the agent: a board outside the agent's scope is refused, and the board it is scoped to is as it was", async () => {
  await withBoards(async (core, vault, board, other) => {
    const scope = { ...SCOPE, boards: [board] };
    const before = await timeline(core, other);
    const answer = await core.agentVaultRunner(
      "vault.content.add",
      add(other, "intruder"),
      vault,
      "key-1",
      scope,
    ).catch((failure: unknown) => failure);
    assert(
      answer instanceof Error || ownField(answer, "ok") === false,
      "an add outside the scope is refused",
    );
    assertEquals((await timeline(core, other)).length, before.length);
    // The control: an add that is allowed lands on the same board and the same read sees it, so
    // the read would have shown the intruder had it landed (a read straight after an answer can
    // come before the board does).
    const control = await core.runCommand("vault.content.add", add(other, "control"), vault);
    assertEquals(ownField(control, "ok"), true, JSON.stringify(control));
    await shows(core, other, "control", true);
    assert(!(await blocksOf(core, other)).includes("intruder"));
  });
});

/**
 * The agent's own connection to `board`, as the gateway makes it: hello as the agent in `thread`.
 */
async function agentConnection(core: AppCore, board: string): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  await client.hello({ kind: "agent", name: SCOPE.name }, SCOPE.thread);
  await client.subscribe(board);
  return client;
}

Deno.test("agent content add as the agent: the agent's own undo after an add undoes its earlier change, not the add, as the tool says", async () => {
  await withBoards(async (core, vault, board) => {
    const scope = { ...SCOPE, boards: [board] };
    const agent = await agentConnection(core, board);
    try {
      const note = { id: "early", kind: "note", x: 0, y: 0, w: 320, h: 120 };
      const early = await agent.run(board, [{
        command: "board.block.add",
        input: { block: note },
      }]);
      assertEquals(early.type, "done");
      await shows(core, board, "early", true);
      const answer = await core.agentVaultRunner(
        "vault.content.add",
        add(board, "mine"),
        vault,
        "key-1",
        scope,
      );
      assertEquals(ownField(answer, "ok"), true, JSON.stringify(answer));
      await shows(core, board, "mine", true);
      // Its own undo goes to the change before the add: the add ran on the core's connection, whose
      // history is gone with it, and the tool's description says so (contentAddDescription.test.ts).
      const undone = await agent.history(board, "undo");
      assertEquals(undone.type, "done");
      await shows(core, board, "early", false);
      assert(
        (await blocksOf(core, board)).includes("mine"),
        "the add is not an undo step of its own",
      );
    } finally {
      agent.close();
    }
  });
});

Deno.test("agent content add as the agent: a frame the agent locked itself takes its add, and another agent's lock still refuses it", async () => {
  await withBoards(async (core, vault, board) => {
    const agent = await agentConnection(core, board);
    const other = new CollaborationClient(await core.connectAgent(board));
    await other.hello({ kind: "agent", name: "Reviewer" }, "t-review");
    await other.subscribe(board);
    try {
      const frame = (id: string) => ({
        command: "board.block.add",
        input: { block: { id, kind: "frame", x: 0, y: 0, w: 800, h: 600 } },
      });
      assertEquals((await agent.run(board, [frame("own")])).type, "done");
      assertEquals((await other.run(board, [frame("theirs")])).type, "done");
      await shows(core, board, "theirs", true);
      // The agent follows its protocol: lock, work, unlock. The other agent locks its own frame.
      assertEquals((await agent.lock(board, ["own"], "held")).type, "done");
      assertEquals((await other.lock(board, ["theirs"], "held")).type, "done");
      const ticket = new SteerableTicket();
      ticket.holderId = agent.peer?.session ?? null;
      const scope = { ...SCOPE, boards: [board], ticket };
      const inside = (id: string, parent: string) => ({
        ...add(board, id),
        block: { ...add(board, id).block, parent },
      });
      const own = await core.agentVaultRunner(
        "vault.content.add",
        inside("mine", "own"),
        vault,
        "key-1",
        scope,
      );
      assertEquals(ownField(own, "ok"), true, JSON.stringify(own));
      await shows(core, board, "mine", true);
      // The other agent's lock refuses it: the holder names the agent's own session only.
      const theirs = await core.agentVaultRunner(
        "vault.content.add",
        inside("yours", "theirs"),
        vault,
        "key-1",
        scope,
      );
      assertEquals(ownField(theirs, "ok"), false, JSON.stringify(theirs));
      // Told apart by a block made after it: it lands and shows, so a late "yours" would show too.
      const later = await core.agentVaultRunner(
        "vault.content.add",
        inside("later", "own"),
        vault,
        "key-1",
        scope,
      );
      assertEquals(ownField(later, "ok"), true, JSON.stringify(later));
      await shows(core, board, "later", true);
      assert(!(await blocksOf(core, board)).includes("yours"));
    } finally {
      agent.close();
      other.close();
    }
  });
});
