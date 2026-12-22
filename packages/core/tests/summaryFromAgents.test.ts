/**
 * A board's card summary follows every change, whoever made it (#255): an agent working
 * through the MCP endpoint on a board the person never opened updates its card, a burst of
 * changes gives one summary once the board rests, and a board removed before its summary is
 * written leaves nothing behind.
 */
import { runBoardCommand } from "./projectKit.ts";
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { CollaborationClient } from "@notorious/collaboration-server";
import type { McpEndpoint } from "@notorious/mcp-gateway";
import { MemoryAppState, newId } from "@notorious/vault";
import { SUMMARY_DELAY_MS } from "@notorious/collaboration-server";
import { eventually, EVENTUALLY_LIMIT_MS } from "#test-kit";
import { AppCore } from "../src/appCore.ts";
import { type AppEvent } from "../src/appCoreTypes.ts";
import { FULL_ACCESS, startAgentEndpoint } from "../src/agents.ts";
import { readSummary, summaryKey } from "../src/boardSummary.ts";

/**
 * A core with a vault holding one board nobody opened, the events it sends, and its app state.
 */
async function withBoard(
  run: (
    core: AppCore,
    board: string,
    events: AppEvent[],
    state: MemoryAppState,
    entry: string,
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-summary-" }));
  const appState = new MemoryAppState();
  const core = await AppCore.start(
    { appState, person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  const events: AppEvent[] = [];
  const stop = core.listen((event) => events.push(event));
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const created = await runBoardCommand(core, { name: "Budget" });
    await run(core, textOf(created, "board"), events, appState, textOf(created, "created"));
  } finally {
    stop();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The text field `key` of a command's answer, failing the test when it has none.
 */
function textOf(value: unknown, key: string): string {
  const field = typeof value === "object" && value !== null ? Reflect.get(value, key) : null;
  if (typeof field !== "string") throw new Error(`no ${key} in ${JSON.stringify(value)}`);
  return field;
}

/**
 * Whether a tool's result is a refusal.
 */
function refused(result: unknown): boolean {
  return typeof result === "object" && result !== null && Reflect.get(result, "isError") === true;
}

/**
 * The summaries the core sent for `board`.
 */
function summariesOf(events: readonly AppEvent[], board: string) {
  return events.flatMap((event) =>
    event.type === "vault.summary" && event.board === board ? [event.summary] : []
  );
}

/**
 * Waits until `ready` holds, however long a busy machine takes (#1223).
 */
async function until(ready: () => boolean): Promise<void> {
  await eventually(ready, "the summary", EVENTUALLY_LIMIT_MS, 25);
}

/**
 * Waits past a board's rest and a little more: what has not come by then was not sent for the
 * changes so far. Only ever used to prove that nothing more came, so a slow machine can make
 * the proof weaker but never fail it.
 */
function pastRest(): Promise<void> {
  return new Promise((done) => setTimeout(done, SUMMARY_DELAY_MS + 800));
}

/**
 * Calls one MCP tool as an agent would, over HTTP, in a fresh session.
 */
async function callTool(endpoint: McpEndpoint, name: string, args: unknown): Promise<unknown> {
  // A session starts with initialize and the initialized notice, then the call, then ends.
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  const post = (body: unknown) =>
    fetch(endpoint.url, { method: "POST", headers, body: JSON.stringify(body) });
  const started = await post({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "Planner" } },
  });
  headers["mcp-session-id"] = started.headers.get("mcp-session-id") ?? "";
  await started.body?.cancel();
  await (await post({ jsonrpc: "2.0", method: "notifications/initialized" })).body?.cancel();
  const reply = await post({
    jsonrpc: "2.0",
    id: 2,
    method: "tools/call",
    params: { name, arguments: args },
  });
  const result = (await reply.json())["result"];
  await (await fetch(endpoint.url, { method: "DELETE", headers })).body?.cancel();
  return result;
}

Deno.test("summary: an agent's notes on a board the person never opened update its card", async () => {
  await withBoard(async (core, board, events, state) => {
    const endpoint = startAgentEndpoint({
      connect: (target) => core.connectAgent(target),
      boards: { list: () => core.boards() },
      access: () => FULL_ACCESS,
      port: 0,
    });
    try {
      for (const id of ["n1", "n2", "n3"]) {
        const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text: "2 + 2" };
        const result = await callTool(endpoint, "board_block_add", { board, block });
        assert(!refused(result), JSON.stringify(result));
      }
      await until(() => summariesOf(events, board).some((summary) => summary.notes === 3));
      const summary = summariesOf(events, board).at(-1);
      assertEquals([summary?.blocks, summary?.notes], [3, 3]);
      assert(summary?.editedAt !== null, "an agent's change records when it happened");
      assertEquals((await core.snapshot()).summaries[board]?.notes, 3);
      assert(typeof (await state.getSetting(summaryKey(board))) === "string");
    } finally {
      await endpoint.close();
    }
  });
});

/**
 * A hundred commands, each adding one note, for batch number `batch`.
 */
function hundredNotes(batch: number) {
  return Array.from({ length: 100 }, (_unused, index) => ({
    command: "board.block.add",
    input: { block: { id: `n${batch}x${index}`, kind: "note", x: index, y: batch, w: 50, h: 50 } },
  }));
}

Deno.test("summary: a burst of a thousand agent changes gives one summary once it rests", async () => {
  await withBoard(async (core, board, events) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Bulk agent" });
    await agent.subscribe(board);
    // Ten batches of a hundred changes each, as fast as the agent's budget allows.
    for (let batch = 0; batch < 10; batch++) await agent.run(board, hundredNotes(batch));
    await until(() => summariesOf(events, board).some((summary) => summary.notes === 1_000));
    // Wait past another rest: nothing more arrives without another change.
    await pastRest();
    const edited = summariesOf(events, board).filter((summary) => summary.editedAt !== null);
    const counts = JSON.stringify(edited.map((summary) => summary.notes));
    // A thousand changes never cost a summary each. A machine too busy to send the next batch
    // within a rest gives the board a rest between batches, and each rest one summary, so the
    // count depends on the machine; at most one a batch, the last for the whole board (#1223).
    assert(edited.length >= 1 && edited.length <= 10, counts);
    assertEquals(edited.at(-1)?.blocks, 1_000, counts);
    assertEquals(
      edited.filter((summary) => summary.blocks === 1_000).length,
      1,
      `one summary once it rests: ${counts}`,
    );
    agent.close();
  });
});

Deno.test("summary: a board removed before its summary is written leaves nothing behind", async () => {
  await withBoard(async (core, board, events, state, entry) => {
    const agent = new CollaborationClient(await core.connectAgent(board));
    await agent.hello({ kind: "agent", name: "Research agent" });
    await agent.subscribe(board);
    await agent.run(board, [{
      command: "board.block.add",
      input: { block: { id: "n1", kind: "note", x: 0, y: 0, w: 50, h: 50 } },
    }]);
    // Removed before the board rests: its summary is dropped when it arrives.
    await core.runCommand("vault.entry.remove", { entry });
    assertEquals(core.boards().some((entry) => entry.id === board), false);
    // A machine slow enough to let the board rest before the removal kept that summary, which
    // is the board's as it was; only what comes after the removal must leave nothing (#1223).
    const before = summariesOf(events, board).length;
    const kept = await state.getSetting(summaryKey(board));
    await pastRest();
    assertEquals(summariesOf(events, board).length, before, "nothing came after the removal");
    assertEquals(await state.getSetting(summaryKey(board)), kept);
    if (before === 0) assertEquals(readSummary(kept), null);
    agent.close();
  });
});
