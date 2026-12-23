/**
 * @module
 * Thread messages through the core (#351, ADR-0056): the person and agents post to a thread
 * and read it back, the messages survive the core starting again, an agent posts through MCP
 * only to its own thread and under its own name, reads the activity log of its boards, and
 * hostile text, thread ids and vaults are refused by name or kept as text.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { MAX_THREAD_MESSAGE } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FULL_ACCESS, startAgentEndpoint } from "../src/agents.ts";
import { agentThreads } from "../src/coreService.ts";

const SAM = { kind: "person", name: "Sam" } as const;

/**
 * A core with a vault open holding one board; the app state is kept so a second core can
 * start on it.
 */
async function withVault(
  run: (core: AppCore, board: string, restart: () => Promise<AppCore>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-messages-" }));
  const appState = new MemoryAppState();
  const start = () =>
    AppCore.start(
      { appState, person: "Sam", defaultLocation: join(root, "Documents") },
      () => newId(),
    );
  const core = await start();
  const started: AppCore[] = [core];
  try {
    await core.createVault("Messages", join(root, "Documents"));
    const board = (await boardInProject(core, "Board")).board ?? "";
    // A restart closes this core and opens the same vault in a new one.
    const restart = async () => {
      const path = (await core.snapshot()).vault?.path ?? "";
      await core.close();
      const next = await start();
      started.push(next);
      await next.runCommand("app.vault.open", { path });
      return next;
    };
    await run(core, board, restart);
  } finally {
    for (const each of started) await each.close().catch(() => {});
    await removeWithRetry(root);
  }
}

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
    async tool(name: string, args: unknown): Promise<Record<string, unknown>> {
      const params = { name, arguments: args };
      const reply = await post({ jsonrpc: "2.0", id: id++, method: "tools/call", params });
      const result: unknown = (await reply.json())["result"];
      return typeof result === "object" && result !== null ? { ...result } : {};
    },
    async close(): Promise<void> {
      await (await fetch(url, { method: "DELETE", headers })).body?.cancel();
    },
  };
}

/**
 * The structured content of a tool result, or an empty object.
 */
function contentOf(result: Record<string, unknown>): Record<string, unknown> {
  const content = result["structuredContent"];
  return typeof content === "object" && content !== null ? { ...content } : {};
}

Deno.test("thread messages through the core: posted messages read back, and survive a restart", async () => {
  await withVault(async (core, _board, restart) => {
    const thread = newId();
    const request = {
      thread,
      text: "Lay out Q3 by week",
      kind: "request" as const,
      author: SAM,
    };
    const kept = await core.threadPost(request, null);
    assertEquals([kept.text, kept.kind, kept.author], ["Lay out Q3 by week", "request", SAM]);
    await core.threadPost(
      { ...request, text: "  Week one first\r\nthen two ", kind: "message" },
      null,
    );
    const page = await core.threadRead(thread, null, 50, null);
    assertEquals(page.messages.map((message) => message.text), [
      "Lay out Q3 by week",
      "Week one first\nthen two",
    ]);
    const next = await restart();
    const again = await next.threadRead(thread, null, 50, null);
    assertEquals(again.messages, page.messages);
  });
});

Deno.test("thread messages through the core: an agent narrates its own thread through MCP", async () => {
  await withVault(async (core, board) => {
    const endpoint = startAgentEndpoint({
      connect: (target, vault) => core.connectAgent(target, vault),
      boards: { list: (vault) => core.agentBoards(vault) },
      vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
      access: () => FULL_ACCESS,
      port: 0,
      newThread: () => newId(),
      threads: agentThreads(core),
    });
    try {
      const call = mcpCaller(endpoint.url);
      await call.start();
      // The agent adds a note, says why, and reads its thread and the activity back.
      const added = await call.tool("board_block_add", {
        board,
        block: { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 },
      });
      assert(added["isError"] !== true, JSON.stringify(added));
      const posted = contentOf(await call.tool("thread_post", { text: "Added the first note" }));
      const message = posted["message"];
      assert(typeof message === "object" && message !== null, JSON.stringify(posted));
      const read = contentOf(await call.tool("thread_read", {}));
      assertEquals(JSON.stringify(read["messages"]).includes("Added the first note"), true);
      assertEquals(JSON.stringify(read).includes("Scout"), true, "posted under its own name");
      // The activity log reaches the core's stream once the board reports the change.
      let entries: unknown = [];
      for (let tries = 0; tries < 200 && JSON.stringify(entries) === "[]"; tries++) {
        entries = contentOf(await call.tool("activity_read", { board }))["entries"];
        await new Promise((done) => setTimeout(done, 10));
      }
      assert(JSON.stringify(entries).includes("Scout"), JSON.stringify(entries));
      await call.close();
    } finally {
      await endpoint.close();
    }
  });
});

Deno.test("thread messages through the core: empty text, long text and odd threads are honest", async () => {
  await withVault(async (core) => {
    const thread = newId();
    const post = (text: string, on = thread) =>
      core.threadPost({ thread: on, text, kind: "message", author: SAM }, null);
    await assertRejects(() => post(""), Error, "a message must say something");
    await assertRejects(() => post(" ​‮\n"), Error, "a message must say something");
    const long = await post("y".repeat(MAX_THREAD_MESSAGE + 50));
    assertEquals(long.text.length, MAX_THREAD_MESSAGE);
    // A thread whose id is not a vault id has no messages; a vault that is not open is refused.
    await assertRejects(() => post("hi", "t-planner"));
    await assertRejects(() => post("hi", "../../escape"));
    await assertRejects(() =>
      core.threadPost({ thread, text: "hi", kind: "message", author: SAM }, newId())
    );
    assertEquals((await core.threadRead(newId(), null, 50, null)).messages, []);
    assertEquals((await core.threadRead(thread, null, Number.NaN, null)).messages.length, 1);
  });
});

Deno.test("thread messages through the core: security: prototype words and markup stay text", async () => {
  await withVault(async (core) => {
    const thread = newId();
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        const text = `${word} <script>alert(1)</script>`;
        const kept = await core.threadPost(
          { thread, text, kind: "message", author: { kind: "agent", name: word } },
          null,
        ).catch(() => null);
        // A name with nothing shown in it is refused; everything else is kept as typed.
        if (kept !== null) assertEquals(kept.text, text);
      }
    });
    const page = await core.threadRead(thread, null, 200, null);
    assert(page.messages.every((message) => message.text.endsWith("<script>alert(1)</script>")));
  });
});
