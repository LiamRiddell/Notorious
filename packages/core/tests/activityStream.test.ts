/**
 * @module
 * A vault's activity stream end to end (#262): an agent's work across several boards is one
 * thread, every committed change reaches the `activity/<vault>` topic and `activity.list`
 * with who made it and the thread it belongs to, fifteen writers at once give a stream with
 * every change exactly once, and a hostile page or agent cannot reach a vault that is not
 * open, smuggle markup in as anything but text, or touch Object.prototype.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { ACTIVITY_LISTED, ACTIVITY_SNAPSHOT, type ActivityEntry } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FULL_ACCESS, startAgentEndpoint } from "../src/agents.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, cursorNow, follow, nextEvent, refusalOf, send } from "../testing.ts";

/**
 * What each test gets: the core, a page bridge to it, the open vault and its boards.
 */
interface Stream {
  readonly core: AppCore;
  readonly bridge: PageBridge;
  readonly vault: string;
  readonly boards: readonly string[];
}

/**
 * A core with a vault open holding `boards` boards, and a page bridge to it.
 */
async function withVault(boards: number, run: (stream: Stream) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-activity-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const vault = (await core.createVault("Activity", join(root, "Documents"))).vault?.id;
    assert(vault !== undefined);
    const made: string[] = [];
    for (let index = 0; index < boards; index++) {
      const created = await boardInProject(core, `Board ${index}`);
      assert(created.board !== null);
      made.push(created.board);
    }
    await run({ core, bridge, vault, boards: made });
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A note called `id` at the top left, holding `text`.
 */
function note(id: string, text = "1") {
  return { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text };
}

/**
 * A command call that adds `note(id, text)`.
 */
function addNote(id: string, text = "1") {
  return { command: "board.block.add", input: { block: note(id, text) } };
}

/**
 * The `activity.list` request for `vault` with `fields` set and every other filter empty.
 */
function listing(vault: string, fields: Record<string, unknown> = {}) {
  return {
    type: "activity.list",
    vault,
    board: null,
    thread: null,
    writer: null,
    name: null,
    before: null,
    limit: 500,
    ...fields,
  };
}

/**
 * Asks for the vault's activity, read through the reply's schema.
 */
async function list(bridge: PageBridge, vault: string, fields: Record<string, unknown> = {}) {
  return ACTIVITY_LISTED.read(await ask(bridge, listing(vault, fields)), "activity");
}

/**
 * Waits until `ready` holds, or fails after `ms`.
 */
async function until(ready: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  const started = Date.now();
  while (!(await ready())) {
    if (Date.now() - started > ms) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 25));
  }
}

/**
 * One MCP session, kept open across calls as an agent keeps it.
 */
async function mcpSession(endpoint: McpEndpoint, name: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  // A session starts with initialize and the initialized notice, then takes calls by id.
  const post = (body: unknown) =>
    fetch(endpoint.url, { method: "POST", headers, body: JSON.stringify(body) });
  const started = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name } },
  });
  headers["mcp-session-id"] = started.headers.get("mcp-session-id") ?? "";
  await started.body?.cancel();
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel();
  let id = 2;
  return {
    async call(tool: string, args: unknown): Promise<unknown> {
      const params = { name: tool, arguments: args };
      const reply = await post({ jsonrpc: "2.0", id: id++, method: "tools/call", params });
      return (await reply.json())["result"];
    },
    async close(): Promise<void> {
      await (await fetch(endpoint.url, { method: "DELETE", headers })).body?.cancel();
    },
  };
}

/**
 * A writer connected straight to `board` in `thread`, as the gateway connects an agent.
 */
async function writer(core: AppCore, board: string, name: string, thread: string | null) {
  const client = new CollaborationClient(await core.connectAgent(board));
  await client.hello({ kind: "agent", name }, thread);
  await client.subscribe(board);
  return client;
}

Deno.test("activity: one agent's work on three boards is one thread on every board", async () => {
  await withVault(3, async ({ core, bridge, vault, boards }) => {
    await follow(bridge, `activity/${vault}`);
    const cursor = await cursorNow(bridge);
    const endpoint = startAgentEndpoint({
      connect: (target) => core.connectAgent(target),
      boards: { list: () => core.boards() },
      access: () => FULL_ACCESS,
      port: 0,
    });
    const agent = await mcpSession(endpoint, "Planner");
    try {
      for (const [index, board] of boards.entries()) {
        const result = await agent.call("board_block_add", { board, block: note(`n${index}`) });
        assert(Reflect.get(Object(result), "isError") !== true, JSON.stringify(result));
      }
      await until(async () => (await list(bridge, vault)).entries.length === 3);
      const { entries, threads } = await list(bridge, vault);
      assertEquals(threads.length, 1, "one session is one thread");
      const [thread] = threads;
      assert(thread !== undefined);
      // Each board reports on its own port, so changes on different boards reach the stream in
      // the order they arrive, which is not the order the agent made them: compare as a set.
      assertEquals(entries.map((entry) => entry.board).sort(), [...boards].sort());
      assert(entries.every((entry) => entry.thread === thread && entry.author?.name === "Planner"));
      // Each board's activity names the same thread, and the topic carried every change.
      for (const board of boards) {
        assertEquals((await list(bridge, vault, { board })).threads, [thread]);
      }
      const added = await nextEvent(bridge, cursor, "activity.added");
      assertEquals(added.topic, `activity/${vault}`);
    } finally {
      await agent.close();
      await endpoint.close();
    }
  });
});

Deno.test("activity: the topic's snapshot holds what came before, and a person's edit has no thread", async () => {
  await withVault(1, async ({ core, bridge, vault, boards }) => {
    const [board] = boards;
    assert(board !== undefined);
    const agent = await writer(core, board, "Researcher", "research-1");
    await agent.run(board, [addNote("a"), addNote("b")], "Collect sources");
    await until(async () => (await list(bridge, vault)).entries.length === 1);
    // The person's own edit goes through the same server, in no thread.
    await ask(bridge, { type: "board.open", board });
    await ask(bridge, { type: "board.run", board, commands: [addNote("c")], note: null });
    await until(async () => (await list(bridge, vault)).entries.length === 2);
    const cursor = await cursorNow(bridge);
    await follow(bridge, `activity/${vault}`);
    const event = await nextEvent(bridge, cursor, "activity.snapshot");
    const snapshot = ACTIVITY_SNAPSHOT.read(event.data, "data");
    assertEquals(snapshot.vault, vault);
    assertEquals(snapshot.entries.map((entry) => [entry.thread, entry.note, entry.blockCount]), [
      ["research-1", "Collect sources", 2],
      [null, null, 1],
    ]);
    assertEquals((await list(bridge, vault, { writer: "person" })).entries.length, 1);
    assertEquals((await list(bridge, vault, { thread: "research-1" })).threads, ["research-1"]);
    agent.close();
  });
});

Deno.test("activity: fifteen writers at once give every change exactly once, in order", async () => {
  await withVault(1, async ({ core, bridge, vault, boards }) => {
    const [board] = boards;
    assert(board !== undefined);
    // Fifteen agents, each in its own thread, make three changes each at the same time.
    const writers = await Promise.all(
      Array.from(
        { length: 15 },
        (_unused, index) => writer(core, board, `Agent ${index}`, `t${index}`),
      ),
    );
    for (let round = 0; round < 3; round++) {
      await Promise.all(
        writers.map((client, index) => client.run(board, [addNote(`w${index}r${round}`)])),
      );
    }
    // Every change arrives once, numbered newest first, and each thread holds its own three.
    await until(async () => (await list(bridge, vault)).entries.length === 45);
    const { entries, threads } = await list(bridge, vault);
    assertEquals(new Set(entries.map((entry) => entry.id)).size, 45);
    assertEquals(
      entries.map((entry) => entry.id),
      [...entries.map((entry) => entry.id)].sort((first, second) => second - first),
    );
    assertEquals(threads.length, 15);
    for (let index = 0; index < 15; index++) {
      const own = (await list(bridge, vault, { thread: `t${index}` })).entries;
      assertEquals(own.length, 3, `t${index}`);
      assert(own.every((entry: ActivityEntry) => entry.author?.name === `Agent ${index}`));
    }
    for (const client of writers) client.close();
  });
});

Deno.test("activity: security: prototype-named threads and markup notes are only ever text", async () => {
  await withVault(1, async ({ core, bridge, vault, boards }) => {
    const [board] = boards;
    assert(board !== undefined);
    await expectPrototypeUntouched(async () => {
      const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
      for (const word of words) {
        const client = await writer(core, board, word, word);
        await client.run(board, [addNote(`n-${word}`)], "<img src=x onerror=alert(1)>");
        client.close();
      }
      await until(async () => (await list(bridge, vault)).entries.length === words.length);
      for (const word of words) {
        const { entries } = await list(bridge, vault, { thread: word, name: word });
        assertEquals(entries.length, 1, word);
        assertEquals(entries[0]?.note, "<img src=x onerror=alert(1)>");
      }
    });
  });
});

Deno.test("activity: hostile: a vault not open and filters outside their bounds are refused", async () => {
  await withVault(1, async ({ bridge, vault }) => {
    const elsewhere = newId();
    assertEquals(refusalOf(await send(bridge, listing(elsewhere))), "that vault is not open");
    const topic = await bridge.receive({
      type: "subscribe",
      id: 1,
      topic: `activity/${elsewhere}`,
      after: null,
    });
    assert(!topic.ok);
    const refused: Record<string, unknown>[] = [
      { limit: 0 },
      { limit: 501 },
      { limit: 1.5 },
      { before: -1 },
      { thread: "a b" },
      { thread: "x".repeat(65) },
      { thread: "t​1" },
      { writer: "admin" },
      { board: "../../etc" },
      { vault: "constructor" },
      { extra: true },
    ];
    for (const fields of refused) {
      assert(!(await send(bridge, listing(vault, fields))).ok, JSON.stringify(fields));
    }
    // An empty stream answers empty, not a refusal.
    assertEquals(await list(bridge, vault), { entries: [], threads: [], states: [] });
  });
});

/**
 * Starts a core on `appState`, with a page bridge, runs `run`, then closes both.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
  }
}

Deno.test("activity: an agent's thread survives closing the core and opening the vault again", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-threads-" }));
  const appState = new MemoryAppState();
  const boards: string[] = [];
  const made = { vault: "", path: "", boards, thread: "" };
  try {
    // The first session: one agent changes three boards in one thread.
    await withCore(appState, root, async (core, bridge) => {
      const vault = (await core.createVault("Threads", join(root, "Documents"))).vault;
      assert(vault !== null);
      Object.assign(made, { vault: vault.id, path: vault.path });
      for (let index = 0; index < 3; index++) {
        made.boards.push((await boardInProject(core, `Board ${index}`)).board ?? "");
      }
      // The agent's session is given a vault id as its thread, as the app's core gives it.
      const endpoint = startAgentEndpoint({
        connect: (target) => core.connectAgent(target),
        boards: { list: () => core.boards() },
        access: () => FULL_ACCESS,
        port: 0,
        newThread: () => newId(),
      });
      const agent = await mcpSession(endpoint, "Planner");
      try {
        for (const [index, board] of made.boards.entries()) {
          await agent.call("board_block_add", { board, block: note(`n${index}`) });
        }
        await until(async () => (await list(bridge, made.vault)).entries.length === 3);
      } finally {
        await agent.close();
        await endpoint.close();
      }
      made.thread = (await list(bridge, made.vault)).threads[0] ?? "";
    });
    // The thread's id is a vault id, so it can name its own document later.
    assert(/^[0-9A-HJKMNP-TV-Z]{26}$/.test(made.thread), made.thread);
    // The second session starts with an empty stream, and the vault still lists the thread on
    // every board it changed.
    await withCore(appState, root, async (core, bridge) => {
      await core.runCommand("app.vault.open", { path: made.path });
      for (const board of made.boards) {
        assertEquals(await list(bridge, made.vault, { board }), {
          entries: [],
          threads: [made.thread],
          states: [{ thread: made.thread, state: "open", stateAt: null }],
        });
      }
      assertEquals((await list(bridge, made.vault)).threads, [made.thread]);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
