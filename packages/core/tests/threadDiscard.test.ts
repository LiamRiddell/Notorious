/**
 * @module
 * Discarding a thread's work through the core (#350, ADR-0055): `vault.thread.discard`, from
 * the page or from an agent, takes back what one thread changed on every board it changed and
 * leaves every other writer's work, fifteen writers at once included. The discard is the
 * person's own change, so it undoes like one; a second discard does nothing more; a thread
 * found only in the vault's thread index, after the core started again, is discarded too; and
 * hostile thread names, vaults not open and Object.prototype are refused or left alone.
 */
import { STICKY_CORE } from "#sticky-core";
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import {
  type CommandCall,
  THREAD_DISCARDED,
  THREAD_STATE,
  type ThreadDiscardedView,
} from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FULL_ACCESS, startAgentEndpoint } from "../src/agents.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, refusalOf, send } from "../testing.ts";

/**
 * A block without its stamps. The stamps name whoever last touched a block, so a block put back
 * names the one who discarded (#227); the rest of it is compared whole.
 */
function unstamped<Shape extends { created?: unknown; edited?: unknown }>(
  block: Shape,
): Omit<Shape, "created" | "edited"> {
  const { created: _created, edited: _edited, ...rest } = block;
  return rest;
}

/**
 * What each test gets: the core, a page bridge to it, and the open vault's boards.
 */
interface Opened {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly root: string;
  readonly boards: readonly string[];
  /**
   * Closes this core and opens the same vault in a new one, as quitting and starting again.
   */
  readonly restart: () => Promise<AppCore>;
}

/**
 * A core with a vault open holding `boards` boards, and a page bridge to it.
 */
async function withBoards(boards: number, run: (opened: Opened) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-discard-" }));
  const appState = new MemoryAppState();
  const start = () =>
    AppCore.start(
      { ...STICKY_CORE, appState, person: "Sam", defaultLocation: join(root, "Documents") },
      () => newId(),
    );
  const core = await start();
  const started = [core];
  const bridge = new PageBridge(core);
  try {
    await core.createVault("Discard", join(root, "Documents"));
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      made.push((await boardInProject(core, `Board ${index}`)).board ?? "");
    }
    // A restart closes this core and opens the same vault in a new one.
    const restart = async () => {
      const path = (await core.snapshot()).vault?.path ?? "";
      bridge.close();
      await core.close();
      const next = await start();
      started.push(next);
      await next.runCommand("app.vault.open", { path });
      return next;
    };
    await run({ core, bridge, root, boards: made, restart });
  } finally {
    bridge.close();
    for (const each of started) await each.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * An agent connected straight to `board`, working in `thread`, as the gateway connects one.
 */
async function agent(core: AppCore, board: string, thread: string): Promise<CollaborationClient> {
  const client = new CollaborationClient(await core.connectAgent(board));
  await client.hello({ kind: "agent", name: thread }, thread);
  await client.subscribe(board);
  return client;
}

/**
 * The command adding a note called `id` at `x`.
 */
function add(id: string, x = 0) {
  return {
    command: "board.block.add",
    input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120 } },
  };
}

/**
 * The command moving `id` to `x`, 0.
 */
function move(id: string, x: number) {
  return { command: "board.block.move", input: { id, x, y: 0 } };
}

/**
 * Runs `commands` as the person, from a client of their own that closes afterwards.
 */
async function person(core: AppCore, board: string, ...commands: CommandCall[]) {
  const client = new CollaborationClient(await core.connectAgent(board));
  try {
    await client.hello({ kind: "person", name: "Sam" });
    await client.subscribe(board);
    await by(core, client, board, ...commands);
  } finally {
    client.close();
  }
}

/**
 * Runs `commands` as `client`, checks the board took them, and waits until the board has
 * reported the change to the core's activity stream, which happens with the board's next
 * batch. The writer's editing locks on what it changed are let go at once, as when it moves
 * on, so another writer can change those blocks straight after.
 */
async function by(
  core: AppCore,
  client: CollaborationClient,
  board: string,
  ...commands: CommandCall[]
) {
  const reply = await client.run(board, commands);
  assert(reply.type === "done", reply.type === "refused" ? reply.message : reply.type);
  await reported(core, board, reply.seq ?? 0);
  // The locks to let go are read from the core's copy, so it must hold the change first: the
  // activity stream can hear of it before the copy does, and a lock left behind refuses the
  // next writer (#1260).
  await eventually(
    async () => (await core.openBoard(board)).seq >= (reply.seq ?? 0),
    "the change reaching the core",
  );
  await client.unlock(board, (await core.openBoard(board)).blocks.map((block) => block.id));
}

/**
 * Waits until `board` has reported its change `seq` to the core's activity stream.
 */
async function reported(core: AppCore, board: string, seq: number): Promise<void> {
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board, thread: null, writer: null, name: null, before: null, limit: 500 };
  await eventually(async () => {
    const listed = await core.activityList(vault, filter);
    return listed?.entries.some((entry) => entry.seq >= seq) === true;
  }, "the change reported to the activity stream");
}

/**
 * Discards `thread` through the page's `command.run`, read through the answer's schema.
 */
async function discard(bridge: PageBridge, thread: string): Promise<ThreadDiscardedView> {
  const answer = await ask(bridge, {
    type: "command.run",
    command: "vault.thread.discard",
    input: { thread },
  });
  return THREAD_DISCARDED.read(answer, "discarded");
}

/**
 * The ids of the blocks on `board`, sorted, and each block's x.
 */
async function blocksOf(core: AppCore, board: string): Promise<Record<string, number>> {
  const snapshot = await core.openBoard(board);
  return Object.fromEntries(
    snapshot.blocks.map((block) => [block.id, block.x] as const).sort(),
  );
}

/**
 * Waits until `board`, as the core holds it, shows `expected`: a change made outside a
 * discard, such as an undo, reaches the core's copy with the board's next batch.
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

Deno.test("thread discard through the core: an agent's work on two boards goes, and the person's stays", async () => {
  await withBoards(2, async ({ core, bridge, boards: [first = "", second = ""] }) => {
    await person(core, first, add("mine", 10));
    const planner = await agent(core, first, "t-planner");
    const elsewhere = await agent(core, second, "t-planner");
    try {
      await by(core, planner, first, add("plan-1", 400), move("mine", 900));
      await by(core, elsewhere, second, add("plan-2", 50));
      await person(core, second, add("later", 70));
      const result = await discard(bridge, "t-planner");
      assertEquals(await blocksOf(core, first), { mine: 10 });
      assertEquals(await blocksOf(core, second), { later: 70 });
      assertEquals(result.boards.map((board) => board.board).sort(), [first, second].sort());
      assert(result.boards.every((board) => board.refused === null && board.changes === 1));
      assertEquals([result.restored, result.kept], [3, 0]);
    } finally {
      planner.close();
      elsewhere.close();
    }
  });
});

Deno.test("thread discard through the core: a move the person made after the agent's stays, and is counted", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    await person(core, board, add("mine", 10));
    const planner = await agent(core, board, "t-planner");
    try {
      await by(core, planner, board, move("mine", 500));
      await person(core, board, move("mine", 700));
      const result = await discard(bridge, "t-planner");
      assertEquals(await blocksOf(core, board), { mine: 700 });
      assertEquals([result.restored, result.kept], [0, 1]);
    } finally {
      planner.close();
    }
  });
});

Deno.test("thread discard through the core: the discard is the person's change, undone like one", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await agent(core, board, "t-planner");
    try {
      await by(core, planner, board, add("plan-1"), add("plan-2", 400));
      await discard(bridge, "t-planner");
      assertEquals(await blocksOf(core, board), {});
      const undone = await core.history(board, "undo");
      assert(undone.ok);
      await shows(core, board, { "plan-1": 0, "plan-2": 400 });
      // The person brought the blocks back after the discard, so their choice stands: the
      // thread is discarded already (ADR-0058), so a second discard is refused by name.
      const second = await send(bridge, {
        type: "command.run",
        command: "vault.thread.discard",
        input: { thread: "t-planner" },
      });
      assertEquals(refusalOf(second), "this thread's work was already discarded");
      assertEquals(await blocksOf(core, board), { "plan-1": 0, "plan-2": 400 });
    } finally {
      planner.close();
    }
  });
});

Deno.test("thread discard through the core: fifteen writers at once, and one thread's work goes", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    await person(core, board, add("shared", 0));
    const agents = await Promise.all(
      Array.from({ length: 15 }, (_, index) => agent(core, board, `t${index}`)),
    );
    try {
      // Every agent adds three notes of its own at once; agent 3 also moves the shared note,
      // and agent 5 moves it after.
      await Promise.all(agents.map(async (client, index) => {
        for (let step = 0; step < 3; step++) {
          await by(core, client, board, add(`a${index}-${step}`, index));
        }
      }));
      const [, , , third, , fifth] = agents;
      assert(third !== undefined && fifth !== undefined);
      await by(core, third, board, move("shared", 333));
      await by(core, fifth, board, move("shared", 555));
      const result = await discard(bridge, "t3");
      const left = await blocksOf(core, board);
      assertEquals(Object.keys(left).length, 1 + 14 * 3);
      assert(!Object.keys(left).some((id) => id.startsWith("a3-")));
      assertEquals(left["shared"], 555, "the later writer's move stays");
      assertEquals([result.restored, result.kept], [3, 1]);
    } finally {
      for (const client of agents) client.close();
    }
  });
});

Deno.test("thread discard through the core: an agent can discard its own thread through MCP", async () => {
  await withBoards(1, async ({ core, boards: [board = ""] }) => {
    const endpoint = startAgentEndpoint({
      connect: (target, vault) => core.connectAgent(target, vault),
      boards: { list: (vault) => core.agentBoards(vault) },
      vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
      access: () => FULL_ACCESS,
      port: 0,
      newThread: () => "t-mcp",
    });
    try {
      // The agent adds a note in its session's thread, then takes its own thread back.
      const call = mcpCaller(endpoint.url);
      await call.start();
      await call.tool("board_block_add", {
        board,
        block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 },
      });
      await reported(core, board, 1);
      const answer = await call.tool("vault_thread_discard", { thread: "t-mcp" });
      assert(JSON.stringify(answer).includes("t-mcp"), JSON.stringify(answer));
      assertEquals(await blocksOf(core, board), {});
      await call.close();
    } finally {
      await endpoint.close();
    }
  });
});

Deno.test("thread accept through the core: an agent with a whole-vault key is refused accept, its own thread's and another's, and may still discard its own (#4026)", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const other = await agent(core, board, "t-other");
    await by(core, other, board, add("theirs", 400));
    other.close();
    const endpoint = startAgentEndpoint({
      connect: (target, vault) => core.connectAgent(target, vault),
      boards: { list: (vault) => core.agentBoards(vault) },
      vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
      access: () => FULL_ACCESS,
      port: 0,
      newThread: () => "t-mcp",
    });
    try {
      const call = mcpCaller(endpoint.url);
      await call.start();
      await call.tool("board_block_add", {
        board,
        block: { id: "mine", kind: "note", x: 0, y: 0, w: 320, h: 120 },
      });
      await reported(core, board, 2);
      // The tool is not listed, and a call by its name is refused with the reason.
      assert(!(await call.listed()).includes("vault_thread_accept"));
      assert((await call.listed()).includes("vault_thread_discard"));
      for (const thread of ["t-mcp", "t-other", "../..", PROTOTYPE_WORDS[0] ?? "constructor"]) {
        const refused = await call.tool("vault_thread_accept", { thread });
        assert(JSON.stringify(refused).includes('"isError":true'), JSON.stringify(refused));
        assert(
          JSON.stringify(refused).includes("Accepting is for people"),
          JSON.stringify(refused),
        );
      }
      // Where the command runs: the core refuses it for an agent however it was reached.
      for (const thread of ["t-mcp", "t-other"]) {
        const failure = await assertRejects(
          () => core.runAgentCommand("vault.thread.accept", { thread }, null),
          Error,
        );
        assert(failure.message.includes("Accepting is for people"), failure.message);
      }
      // Nothing was decided, so the agent's own thread is still its to discard, and another's too
      // for the person.
      assertEquals((await statesOf(core))["t-mcp"], "open");
      assertEquals((await statesOf(core))["t-other"], "open");
      const discarded = await call.tool("vault_thread_discard", { thread: "t-mcp" });
      assert(JSON.stringify(discarded).includes("t-mcp"), JSON.stringify(discarded));
      assertEquals(await blocksOf(core, board), { theirs: 400 });
      // The person still accepts: the page's own command is not touched.
      await decide(bridge, "vault.thread.accept", "t-other");
      assertEquals((await statesOf(core))["t-other"], "accepted");
      await call.close();
    } finally {
      await endpoint.close();
    }
  });
});

Deno.test("thread discard through the core: a thread found only in the vault's index is discarded too", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-discard-index-" }));
  const appState = new MemoryAppState();
  const start = () =>
    AppCore.start(
      { ...STICKY_CORE, appState, person: "Sam", defaultLocation: join(root, "Documents") },
      () => newId(),
    );
  try {
    let path = "";
    let board = "";
    const first = await start();
    try {
      const vault = (await first.createVault("Index", join(root, "Documents"))).vault;
      assert(vault !== null);
      path = vault.path;
      board = (await boardInProject(first, "Board")).board ?? "";
      const planner = await agent(first, board, "t-planner");
      await by(first, planner, board, add("plan-1"));
      planner.close();
    } finally {
      await first.close();
    }
    // A new start has an empty activity stream; the vault's thread index still names the board.
    const second = await start();
    const bridge = new PageBridge(second);
    try {
      await second.runCommand("app.vault.open", { path });
      const result = await discard(bridge, "t-planner");
      assertEquals(result.boards.map((entry) => entry.board), [board]);
      assertEquals(await blocksOf(second, board), {});
    } finally {
      bridge.close();
      await second.close();
    }
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("thread discard through the core: security: hostile thread names and vaults are refused or find nothing", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    await person(core, board, add("mine"));
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const reply = await send(bridge, {
          type: "command.run",
          command: "vault.thread.discard",
          input: { thread: word },
        });
        // A word outside the thread pattern is refused by the command's schema; one inside it
        // names no thread and takes nothing back.
        if (!reply.ok) continue;
        const result = THREAD_DISCARDED.read(reply.value, "discarded");
        assertEquals([result.boards.length, result.restored], [0, 0], word);
      }
    });
    for (const thread of ["", "<script>alert(1)</script>", "x".repeat(65), "t‮1"]) {
      const reply = await send(bridge, {
        type: "command.run",
        command: "vault.thread.discard",
        input: { thread },
      });
      assert(!reply.ok, thread);
      assert(refusalOf(reply).length > 0);
    }
    await assertRejects(
      () =>
        core.runCommand("vault.thread.discard", { thread: "t-1" }, "01JB8Q0000000000000000XYZ0"),
      Error,
      "not open",
    );
    assertEquals(await blocksOf(core, board), { mine: 0 });
  });
});

/**
 * A small MCP client for one session against the agent endpoint at `url`.
 */
function mcpCaller(url: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const post = (body: unknown) =>
    fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  let id = 1;
  // Each call is one JSON-RPC request; the session id from `initialize` rides on the rest.
  return {
    async start(): Promise<void> {
      const started = await post({
        jsonrpc: "2.0",
        id: id++,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Scout" } },
      });
      headers["mcp-session-id"] = started.headers.get("mcp-session-id") ?? "";
      await started.body?.cancel();
      await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel();
    },
    async tool(name: string, args: unknown): Promise<unknown> {
      const params = { name, arguments: args };
      const reply = await post({ jsonrpc: "2.0", id: id++, method: "tools/call", params });
      return (await reply.json())["result"];
    },
    async listed(): Promise<string[]> {
      const reply = await post({ jsonrpc: "2.0", id: id++, method: "tools/list", params: {} });
      const tools = (await reply.json())["result"]?.["tools"];
      return Array.isArray(tools) ? tools.map((one) => String(one?.["name"])) : [];
    },
    async close(): Promise<void> {
      await (await fetch(url, { method: "DELETE", headers })).body?.cancel();
    },
  };
}

/**
 * Asks for `command` on `thread` through the page's `command.run`, answering the reply.
 */
function decide(bridge: PageBridge, command: string, thread: string) {
  return send(bridge, { type: "command.run", command, input: { thread } });
}

/**
 * Where each thread of the vault's activity log stands, by thread.
 */
async function statesOf(core: AppCore): Promise<Record<string, string>> {
  const vault = (await core.snapshot()).vault?.id ?? "";
  const filter = { board: null, thread: null, writer: null, name: null, before: null, limit: 50 };
  const listed = await core.activityList(vault, filter);
  return Object.fromEntries((listed?.states ?? []).map((state) => [state.thread, state.state]));
}

Deno.test("thread accept through the core: accepting keeps the work, and refuses a discard after", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await agent(core, board, "t-planner");
    try {
      await by(core, planner, board, add("plan-1"), add("plan-2", 400));
      assertEquals(await statesOf(core), { "t-planner": "open" });
      const accepted = await decide(bridge, "vault.thread.accept", "t-planner");
      assert(accepted.ok, refusalOf(accepted));
      const state = THREAD_STATE.read(accepted.value, "accepted");
      assertEquals(state.state, "accepted");
      assert(state.stateAt !== null && state.stateAt > 0);
      assertEquals(await blocksOf(core, board), { "plan-1": 0, "plan-2": 400 });
      assertEquals(await statesOf(core), { "t-planner": "accepted" });
      // Accepting again answers it as it stands; discarding it is refused by name.
      const again = await decide(bridge, "vault.thread.accept", "t-planner");
      assert(again.ok);
      assertEquals(THREAD_STATE.read(again.value, "again").stateAt, state.stateAt);
      const refused = await decide(bridge, "vault.thread.discard", "t-planner");
      assertEquals(refusalOf(refused), "this thread's work was accepted, so it stays as it is");
      assertEquals(await blocksOf(core, board), { "plan-1": 0, "plan-2": 400 });
    } finally {
      planner.close();
    }
  });
});

Deno.test("thread accept through the core: a discarded thread cannot be accepted, and both last a restart", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""], restart }) => {
    const planner = await agent(core, board, "t-planner");
    const writer = await agent(core, board, "t-writer");
    // One thread is discarded and the other accepted; after a restart both are remembered.
    try {
      await by(core, planner, board, add("plan-1"));
      await by(core, writer, board, add("note-1", 400));
      await discard(bridge, "t-planner");
      const accepted = await decide(bridge, "vault.thread.accept", "t-writer");
      assert(accepted.ok, refusalOf(accepted));
      const refused = await decide(bridge, "vault.thread.accept", "t-planner");
      assertEquals(refusalOf(refused), "this thread's work was already discarded");
    } finally {
      planner.close();
      writer.close();
    }
    const next = await restart();
    assertEquals(await statesOf(next), { "t-planner": "discarded", "t-writer": "accepted" });
    const nextBridge = new PageBridge(next);
    try {
      const refused = await decide(nextBridge, "vault.thread.discard", "t-writer");
      assertEquals(refusalOf(refused), "this thread's work was accepted, so it stays as it is");
    } finally {
      nextBridge.close();
    }
  });
});

Deno.test("thread accept through the core: a discard a board refused leaves the thread open", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const planner = await agent(core, board, "t-planner");
    try {
      await by(core, planner, board, add("plan-1"));
      // The person holds the note, so the discard is refused there and can be tried again.
      const sam = new CollaborationClient(await core.connectAgent(board));
      try {
        await sam.hello({ kind: "person", name: "Sam" });
        await sam.subscribe(board);
        await sam.lock(board, ["plan-1"]);
        const result = await discard(bridge, "t-planner");
        assert(result.boards.every((each) => each.refused !== null));
      } finally {
        sam.close();
      }
      assertEquals(await statesOf(core), { "t-planner": "open" });
    } finally {
      planner.close();
    }
  });
});

Deno.test("thread accept through the core: a thread that changed nothing, and hostile ids, are refused", async () => {
  await withBoards(1, async ({ core, bridge }) => {
    const nothing = await decide(bridge, "vault.thread.accept", "t-idle");
    assertEquals(refusalOf(nothing), "that thread changed nothing in this vault");
    await expectPrototypeUntouched(async () => {
      for (const word of [...PROTOTYPE_WORDS, "", "a b", "../t", "t".repeat(65)]) {
        const reply = await decide(bridge, "vault.thread.accept", word);
        assert(!reply.ok, word);
      }
    });
    assertEquals(await statesOf(core), {});
  });
});

/**
 * A board link's target that names no board of the vault: one removed since, or never made.
 */
const GONE_BOARD = "01JB8Q00000000000000000GNE";

// Removed stickies coming back with their tags in a further run, and on their layers, are tested
// through a core composed with the tags and layers plugins (ADR-0364, ADR-0377):
// apps/desktop/tests/tagsThroughCore.test.ts and layersThroughCore.test.ts.
Deno.test("thread discard through the core: removed blocks come back whole", async () => {
  await withBoards(1, async ({ core, bridge, boards: [board = ""] }) => {
    const sticky = (id: string, x: number) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x, y: 0, w: 200, h: 200, style: { fill: "blue" } } },
    });
    // The person adds two stickies, a link to a board that is gone and a turned text block.
    await person(
      core,
      board,
      sticky("a", 0),
      sticky("b", 300),
      {
        command: "board.block.add",
        input: {
          block: { id: "l", kind: "boardLink", x: 600, y: 0, w: 320, h: 220, target: GONE_BOARD },
        },
      },
      {
        command: "board.block.add",
        input: {
          block: { id: "s", kind: "textBlock", x: 0, y: 400, w: 200, h: 200, rotation: 30 },
        },
      },
    );
    const before = new Map(
      (await core.openBoard(board)).blocks.map((block) => [block.id, unstamped(block)]),
    );
    const planner = await agent(core, board, "t-planner");
    try {
      const removes = ["a", "b", "l", "s"].map((id) => ({
        command: "board.block.remove",
        input: { id },
      }));
      await by(core, planner, board, ...removes);
    } finally {
      planner.close();
    }
    await expectPrototypeUntouched(async () => {
      const result = await discard(bridge, "t-planner");
      assertEquals(result.boards.map((each) => [each.refused, each.restored]), [[null, 4]]);
      assertEquals(result.boards[0]?.tagsLeftOut ?? [], [], "no tag to leave out");
      assertEquals(result.boards[0]?.layersLeftOut ?? [], [], "no layer to leave out");
    });
    const after = new Map(
      (await core.openBoard(board)).blocks.map((block) => [block.id, unstamped(block)]),
    );
    assertEquals(after.get("l"), before.get("l"));
    assertEquals(after.get("s"), before.get("s"));
    assertEquals(after.get("a"), before.get("a"));
    assertEquals(after.get("b"), before.get("b"));
    assertEquals([after.get("l")?.target, after.get("s")?.rotation], [GONE_BOARD, 30]);
  });
});
