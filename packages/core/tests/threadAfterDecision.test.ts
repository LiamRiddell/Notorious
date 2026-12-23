/**
 * @module
 * Work an agent does after its thread was decided is a new thread (#827, ADR-0173), through the
 * core with a real agent endpoint. The person discards or accepts an agent's thread while its
 * MCP session goes on working: the session moves to a new thread before the decision is planned
 * or kept, its next tool answer says so, and what it does next can be accepted or discarded on
 * its own while the first thread stays decided. Adversarial: a call in flight during the
 * decision, two sessions in one thread, a decision with no live session, a session closed
 * during the move, prototype words as thread ids, and many decisions at once.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import {
  eventually,
  expectPrototypeUntouched,
  present,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { type McpEndpoint, THREAD_MOVED_META } from "@notorious/mcp-gateway";
import { fieldsOf, oneOf, ownField, read, text } from "@notorious/validation";
import type { ThreadDiscardedView } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FULL_ACCESS, startAgentEndpoint } from "../src/agents.ts";
import { agentThreads } from "../src/coreService.ts";

/**
 * What a tool answer's notice holds, read through a schema.
 */
const NOTICE = fieldsOf({
  from: text({ max: 64 }),
  to: text({ max: 64 }),
  decision: oneOf(["accepted", "discarded"] as const),
});

/**
 * What a test gets: the core, its board, the agent endpoint, and a way to start an agent.
 */
interface Opened {
  readonly core: AppCore;
  readonly board: string;
  readonly endpoint: McpEndpoint;
  readonly agent: (name?: string) => Promise<Agent>;
}

/**
 * How long an agent waits for the endpoint's reply before the test fails, rather than hangs.
 */
const REPLY_LIMIT_MS = 60_000;

/**
 * One agent's MCP session with the endpoint, over HTTP.
 */
class Agent {
  readonly #headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  #next = 1;

  constructor(readonly url: string) {}

  /**
   * Sends one JSON-RPC message and answers the parsed reply, or null for none.
   */
  async #post(body: Readonly<Record<string, unknown>>): Promise<unknown> {
    // A reply that never comes fails the test by name rather than holding the run (#1223).
    const reply = await fetch(this.url, {
      method: "POST",
      headers: this.#headers,
      body: JSON.stringify({ jsonrpc: "2.0", ...body }),
      signal: AbortSignal.timeout(REPLY_LIMIT_MS),
    });
    this.#headers["mcp-session-id"] = reply.headers.get("mcp-session-id") ??
      this.#headers["mcp-session-id"] ?? "";
    const answer = await reply.text();
    return answer === "" ? null : JSON.parse(answer);
  }

  /**
   * Starts the session under `name`.
   */
  async start(name: string): Promise<void> {
    const params = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name } };
    await this.#post({ id: this.#next++, method: "initialize", params });
    await this.#post({ method: "notifications/initialized" });
  }

  /**
   * Calls a tool and answers its result.
   */
  async tool(name: string, args: unknown): Promise<Record<string, unknown>> {
    const params = { name, arguments: args };
    const reply = await this.#post({ id: this.#next++, method: "tools/call", params });
    const result = ownField(reply, "result");
    return typeof result === "object" && result !== null ? { ...result } : {};
  }

  /**
   * Adds a note `id` to `board` and answers the tool result.
   */
  add(board: string, id: string): Promise<Record<string, unknown>> {
    const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
    return this.tool("board_block_add", { board, block });
  }

  /**
   * Ends the session, as a client does.
   */
  async close(): Promise<void> {
    const signal = AbortSignal.timeout(REPLY_LIMIT_MS);
    await (await fetch(this.url, { method: "DELETE", headers: this.#headers, signal })).body
      ?.cancel();
  }
}

/**
 * A core with a vault and one board open, and the agent endpoint wired to it as the app wires
 * it (coreService.ts); `newThread` makes the threads when given, and `wired` false leaves the
 * core without the endpoint's sessions.
 */
async function withAgents(
  run: (opened: Opened) => Promise<void>,
  options: { readonly newThread?: () => string; readonly wired?: boolean } = {},
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-later-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  // The endpoint as coreService.ts starts it, with the thread tools.
  const endpoint = startAgentEndpoint({
    connect: (board, vault) => core.connectAgent(board, vault),
    boards: { list: (vault) => core.agentBoards(vault) },
    vault: (command, input, vault) => core.runAgentCommand(command, input, vault),
    access: () => FULL_ACCESS,
    port: 0,
    newThread: options.newThread ?? (() => newId()),
    threads: agentThreads(core),
  });
  if (options.wired !== false) core.setAgentSessions(endpoint);
  try {
    await core.createVault("Later", join(root, "Documents"));
    const board = present((await boardInProject(core, "Board")).board, "the board");
    const agent = async (name = "Scout") => {
      const started = new Agent(endpoint.url);
      await started.start(name);
      return started;
    };
    await run({ core, board, endpoint, agent });
  } finally {
    await endpoint.close();
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The threads of the changes that touched block `id`, newest first, once the activity stream
 * has heard of at least one.
 */
async function threadsOf(core: AppCore, board: string, id: string): Promise<(string | null)[]> {
  const vault = present((await core.snapshot()).vault, "the vault").id;
  const filter = { board, thread: null, writer: null, name: null, before: null, limit: 500 };
  // The activity stream hears of a change when a busy machine gets to it (#1223).
  return await eventually(async () => {
    const entries = (await core.activityList(vault, filter))?.entries ?? [];
    const touched = entries.filter((entry) => entry.blocks.includes(id));
    return touched.length > 0 ? touched.map((entry) => entry.thread) : null;
  }, `a change to ${id} reported`);
}

/**
 * The thread of the latest change to block `id`.
 */
async function threadOf(core: AppCore, board: string, id: string): Promise<string> {
  return present((await threadsOf(core, board, id))[0], `the thread of ${id}`);
}

/**
 * The ids of the blocks on `board`.
 */
async function blocksOn(core: AppCore, board: string): Promise<string[]> {
  return (await core.openBoard(board)).blocks.map((block) => block.id);
}

/**
 * Where `thread` stands in the vault's thread index.
 */
async function stateOf(core: AppCore, thread: string): Promise<string | undefined> {
  const vault = present((await core.snapshot()).vault, "the vault").id;
  const filter = { board: null, thread: null, writer: null, name: null, before: null, limit: 500 };
  const states = (await core.activityList(vault, filter))?.states ?? [];
  return states.find((each) => each.thread === thread)?.state;
}

/**
 * The thread-moved notice of a tool answer, or null when it carries none.
 */
function noticeOf(result: Record<string, unknown>) {
  const notice = ownField(ownField(result, "_meta"), THREAD_MOVED_META);
  return notice === undefined ? null : read(NOTICE, notice);
}

/**
 * Asserts a tool answer was not a refusal.
 */
function assertDone(result: Record<string, unknown>): void {
  assert(result["isError"] !== true, JSON.stringify(result));
}

Deno.test("later work: after a discard, the agent's next note is a new thread that can be accepted", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    const first = await threadOf(core, board, "n1");
    const discarded = await core.discardThread(first, null);
    assert(discarded.boards.every((each) => each.refused === null), JSON.stringify(discarded));
    assert(!(await blocksOn(core, board)).includes("n1"));
    // The same session goes on working: its answer says the thread changed.
    const later = await scout.add(board, "n2");
    assertDone(later);
    const notice = present(noticeOf(later), "the notice");
    assertEquals([notice.from, notice.decision], [first, "discarded"]);
    const second = await threadOf(core, board, "n2");
    assertEquals(second, notice.to);
    assertNotEquals(second, first);
    // The first thread stays decided; the second is its own.
    await assertRejects(() => core.discardThread(first, null), Error, "already discarded");
    await assertRejects(() => core.acceptThread(first, null), Error, "already discarded");
    assertEquals((await core.acceptThread(second, null)).state, "accepted");
    assert((await blocksOn(core, board)).includes("n2"));
    assertEquals([await stateOf(core, first), await stateOf(core, second)], [
      "discarded",
      "accepted",
    ]);
    // Accepting the second moved the agent once more: its post goes to a third thread, and
    // says so, and it may still read the first.
    const posted = await scout.tool("thread_post", { text: "Kept going" });
    assertDone(posted);
    const third = present(noticeOf(posted), "the second notice");
    assertEquals([third.from, third.decision], [second, "accepted"]);
    const page = await core.threadRead(third.to, null, 50, null);
    assertEquals(page.messages.map((message) => message.text), ["Kept going"]);
    assertDone(await scout.tool("thread_read", { thread: first }));
    await scout.close();
  });
});

Deno.test("later work: after an accept, the agent's next note is a new thread that can be discarded", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    const first = await threadOf(core, board, "n1");
    assertEquals((await core.acceptThread(first, null)).state, "accepted");
    const later = await scout.add(board, "n2");
    const notice = present(noticeOf(later), "the notice");
    assertEquals([notice.from, notice.decision], [first, "accepted"]);
    const second = await threadOf(core, board, "n2");
    assertEquals(second, notice.to);
    const discarded = await core.discardThread(second, null);
    assert(discarded.boards.every((each) => each.refused === null), JSON.stringify(discarded));
    const left = await blocksOn(core, board);
    assert(left.includes("n1") && !left.includes("n2"), JSON.stringify(left));
    await assertRejects(() => core.discardThread(first, null), Error, "was accepted");
    assertEquals((await core.acceptThread(first, null)).state, "accepted", "as it stands");
    assertEquals(await stateOf(core, second), "discarded");
    // Discarding the second moved the agent again, and it is told once.
    const again = present(noticeOf(await scout.add(board, "n3")), "the second notice");
    assertEquals([again.from, again.decision], [second, "discarded"]);
    assertEquals(noticeOf(await scout.add(board, "n4")), null);
    await scout.close();
  });
});

Deno.test("later work: adversarial: a call in flight during a discard never lands in the discarded thread", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    // A positive offset sends the call that many milliseconds before the discard starts, a
    // negative one after, so the call meets every step of the decision.
    for (const [index, offset] of [20, 5, 1, 0, -1, -2, -4, -8, -16].entries()) {
      assertDone(await scout.add(board, `n${index}`));
      const thread = await threadOf(core, board, `n${index}`);
      const wait = () => new Promise((resolve) => setTimeout(resolve, Math.abs(offset)));
      let inFlight: Promise<Record<string, unknown>>;
      let discarding: Promise<ThreadDiscardedView>;
      if (offset >= 0) {
        inFlight = scout.add(board, `m${index}`);
        await wait();
        discarding = core.discardThread(thread, null);
      } else {
        discarding = core.discardThread(thread, null);
        await wait();
        inFlight = scout.add(board, `m${index}`);
      }
      const [discarded] = await Promise.all([discarding, inFlight]);
      assert(discarded.boards.every((each) => each.refused === null), JSON.stringify(discarded));
      // Either it landed in the thread before the plan and was taken back with it, or it went
      // out in the new thread and stays.
      const kept = (await blocksOn(core, board)).includes(`m${index}`);
      if (kept) {
        const threads = await threadsOf(core, board, `m${index}`);
        assert(!threads.includes(thread), `m${index} at ${offset} ms is in the discarded thread`);
      }
      assert(!(await blocksOn(core, board)).includes(`n${index}`));
      assertEquals(await stateOf(core, thread), "discarded");
    }
    await scout.close();
  });
});

Deno.test("later work: adversarial: two sessions in one thread move to one new thread together", async () => {
  const shared = newId();
  let made = 0;
  // The first two sessions share a thread, as one piece of work.
  const newThread = () => made++ < 2 ? shared : newId();
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent("Scout");
    const helper = await agent("Helper");
    assertDone(await scout.add(board, "a1"));
    assertDone(await helper.add(board, "b1"));
    assertEquals([await threadOf(core, board, "a1"), await threadOf(core, board, "b1")], [
      shared,
      shared,
    ]);
    await core.discardThread(shared, null);
    const scoutNotice = present(noticeOf(await scout.add(board, "a2")), "the scout's notice");
    const helperNotice = present(noticeOf(await helper.add(board, "b2")), "the helper's notice");
    assertEquals(scoutNotice.to, helperNotice.to, "one new thread for both");
    assertEquals(await threadOf(core, board, "a2"), scoutNotice.to);
    assertEquals(await threadOf(core, board, "b2"), scoutNotice.to);
    await core.discardThread(scoutNotice.to, null);
    const left = await blocksOn(core, board);
    assert(!["a1", "b1", "a2", "b2"].some((id) => left.includes(id)), JSON.stringify(left));
    await scout.close();
    await helper.close();
  }, { newThread });
});

Deno.test("later work: boundary: a decision with no live session, and a core without the endpoint", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    const thread = await threadOf(core, board, "n1");
    await scout.close();
    const discarded = await core.discardThread(thread, null);
    assert(discarded.boards.every((each) => each.refused === null));
    assert(!(await blocksOn(core, board)).includes("n1"));
    // A thread no session works in and nothing changed is refused as before.
    await assertRejects(() => core.acceptThread(newId(), null), Error, "changed nothing");
  });
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    const thread = await threadOf(core, board, "n1");
    assertEquals((await core.acceptThread(thread, null)).state, "accepted");
    // Without the endpoint's sessions nothing moves, and the decision is still made.
    assertEquals(noticeOf(await scout.add(board, "n2")), null);
    await scout.close();
  }, { wired: false });
});

Deno.test("later work: adversarial: a session closed during the move leaves the decision whole", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    const thread = await threadOf(core, board, "n1");
    // A call goes out, the person discards, and the client ends the session, all at once.
    const inFlight = scout.add(board, "m1");
    const discarding = core.discardThread(thread, null);
    const closing = scout.close();
    const [, discarded] = await Promise.all([inFlight, discarding, closing]);
    assert(discarded.boards.every((each) => each.refused === null), JSON.stringify(discarded));
    if ((await blocksOn(core, board)).includes("m1")) {
      assert(!(await threadsOf(core, board, "m1")).includes(thread));
    }
    assertEquals(await stateOf(core, thread), "discarded");
    // The endpoint still serves: another agent works and its thread can be decided.
    const next = await agent("Next");
    assertDone(await next.add(board, "k1"));
    const its = await threadOf(core, board, "k1");
    assertEquals((await core.acceptThread(its, null)).state, "accepted");
    await next.close();
  });
});

Deno.test("later work: hostile: prototype words as thread ids move no session", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const scout = await agent();
    assertDone(await scout.add(board, "n1"));
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        // A word no thread is answered as changing nothing, or refused by name.
        const discarded = await core.discardThread(word, null).catch(() => null);
        assertEquals(discarded?.boards ?? [], [], word);
        await assertRejects(() => core.acceptThread(word, null));
      }
    });
    // The agent was not moved: its next answer carries no notice, and its thread is the same.
    assertEquals(noticeOf(await scout.add(board, "n2")), null);
    assertEquals(await threadOf(core, board, "n2"), await threadOf(core, board, "n1"));
    await scout.close();
  });
});

Deno.test("later work: adversarial: many decisions at once each move their sessions once", async () => {
  await withAgents(async ({ core, board, agent }) => {
    const names = ["A", "B", "C", "D"];
    const agents = await Promise.all(names.map((name) => agent(name)));
    for (const [at, each] of agents.entries()) assertDone(await each.add(board, `x${at}`));
    const threads = await Promise.all(names.map((_, at) => threadOf(core, board, `x${at}`)));
    // Every thread is decided at once, some twice and some both ways: one decision each wins.
    const decisions = threads.flatMap((thread, at) => [
      at % 2 === 0 ? core.discardThread(thread, null) : core.acceptThread(thread, null),
      core.discardThread(thread, null),
      core.acceptThread(thread, null),
    ]);
    await Promise.allSettled(decisions);
    const states = await Promise.all(threads.map((thread) => stateOf(core, thread)));
    assert(states.every((state) => state === "accepted" || state === "discarded"), `${states}`);
    // Each agent was moved once, to a thread of its own that is open to decide.
    const later = await Promise.all(agents.map((each, at) => each.add(board, `y${at}`)));
    const notices = later.map((result) => present(noticeOf(result), "a notice"));
    assertEquals(notices.map((notice) => notice.from), threads);
    assertEquals(new Set(notices.map((notice) => notice.to)).size, names.length);
    const discarded = await Promise.all(
      notices.map((notice) => core.discardThread(notice.to, null)),
    );
    assert(discarded.every((each) => each.boards.every((one) => one.refused === null)));
    const left = await blocksOn(core, board);
    assert(names.every((_, at) => !left.includes(`y${at}`)), JSON.stringify(left));
    await Promise.all(agents.map((each) => each.close()));
  });
});
