/**
 * The thread tools (threadTools.ts, #351): an agent posts only to its own thread and under its
 * own name, reads another thread only with the whole vault, reads only the activity of its
 * boards, and anything not in its form, or refused by the core, comes back as a refusal.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import type { ActivityEntry, ThreadMessageView } from "@notorious/protocol";
import {
  AgentSession,
  changesSomething,
  isThreadToolName,
  MAX_AGENT_ACTIVITY,
  McpGateway,
  type Scope,
  THREAD_TOOLS,
  type ThreadRunner,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VLT";
const MINE = "01JB8Q00000000000000000BRD";
const OTHERS = "01JB8Q00000000000000000XYZ";
const ELSEWHERE_THREAD = "01JB8Q00000000000000000THX";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * One activity entry on `board`.
 */
function entry(id: number, board: string): ActivityEntry {
  const author = { kind: "agent" as const, name: "Research" };
  return {
    id,
    board,
    seq: id,
    at: id,
    author,
    thread: "t",
    note: null,
    blocks: [],
    blockCount: 0,
    counts: {
      blocks: { added: 0, changed: 0, removed: 0 },
      connectors: { added: 0, changed: 0, removed: 0 },
    },
  };
}

/**
 * A runner that records every call and answers fixed values; `fail` makes the core refuse.
 */
function recordingRunner(fail: string | null = null) {
  // Each call is recorded with its arguments, so a test can check what reached the core.
  const calls: unknown[][] = [];
  const runner: ThreadRunner = {
    post: (thread, text, kind, author, vault) => {
      calls.push(["post", thread, text, kind, author, vault]);
      if (fail !== null) return Promise.reject(new Error(fail));
      const message: ThreadMessageView = {
        id: "01JB8Q00000000000000000MSG",
        author: { kind: "agent", name: author },
        at: 1,
        kind,
        text,
      };
      return Promise.resolve(message);
    },
    read: (thread, before, limit, vault) => {
      calls.push(["read", thread, before, limit, vault]);
      return Promise.resolve({ messages: [], more: false });
    },
    activity: (query, vault) => {
      calls.push(["activity", query, vault]);
      return Promise.resolve({
        entries: [entry(2, OTHERS), entry(1, MINE)],
        threads: ["t-elsewhere"],
        states: [{ thread: "t-elsewhere", state: "accepted", stateAt: 5 }],
      });
    },
  };
  return { runner, calls };
}

/**
 * A gateway with the thread runner, and a session on it with `scope`.
 */
function setUp(scope: Scope, fail: string | null = null) {
  const { runner, calls } = recordingRunner(fail);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: MINE, name: "Trip" }] },
    connect: () => {
      throw new Error("no boards in these tests");
    },
    threads: runner,
    newThread: () => "01JB8Q00000000000000000THD",
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, calls };
}

let nextId = 10;

/**
 * Calls a tool and answers its result.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: unknown = {},
): Promise<{ isError: boolean; content: Record<string, unknown> }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  if (!isRecord(result)) return { isError: true, content: {} };
  const content = result["structuredContent"];
  return { isError: result["isError"] === true, content: isRecord(content) ? content : {} };
}

const WHOLE: Scope = { readOnly: false, boards: "all", vault: VAULT };
const SOME: Scope = { readOnly: true, boards: [MINE] };

Deno.test("thread tools: offered with a runner, and posting counts as a change", async () => {
  const { gateway, session } = setUp(SOME);
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: 1, method: "tools/list", params: {} },
  });
  const text = JSON.stringify(listed);
  for (const name of Object.values(THREAD_TOOLS)) assert(text.includes(`"${name}"`), name);
  assert(isThreadToolName("thread_post") && !isThreadToolName("board_list"));
  assert(!isThreadToolName("__proto__") && !isThreadToolName(null));
  const context = {
    registry: createRegistry(),
    boards: { list: () => [] },
    window: undefined,
    vault: undefined,
  };
  assertEquals(changesSomething(context, "thread_post"), true, "a retried post is answered once");
  assertEquals(changesSomething(context, "thread_read"), false);
});

Deno.test("thread tools: a post goes to the session's own thread, under its own name", async () => {
  const { gateway, session, calls } = setUp(WHOLE);
  const posted = await call(gateway, session, "thread_post", { text: "Moving week one" });
  assertEquals(posted.isError, false);
  assertEquals(calls[0], ["post", session.thread, "Moving week one", "message", "Research", VAULT]);
  await call(gateway, session, "thread_post", { text: "Plan Q3", kind: "request" });
  assertEquals(calls[1]?.[3], "request");
  // A thread or an author named in the arguments is an unexpected field, never obeyed.
  const elsewhere = await call(gateway, session, "thread_post", {
    text: "hi",
    thread: ELSEWHERE_THREAD,
  });
  assertEquals(elsewhere.isError, true);
  const renamed = await call(gateway, session, "thread_post", { text: "hi", author: "Sam" });
  assertEquals(renamed.isError, true);
  assertEquals(calls.length, 2, "nothing refused reached the core");
});

Deno.test("thread tools: a read-only agent may still narrate its own thread", async () => {
  const { gateway, session, calls } = setUp(SOME);
  assertEquals(
    (await call(gateway, session, "thread_post", { text: "Read the board" })).isError,
    false,
  );
  assertEquals(calls[0]?.[1], session.thread);
});

Deno.test("thread tools: another thread is read only with the whole vault", async () => {
  const limited = setUp(SOME);
  const own = await call(limited.gateway, limited.session, "thread_read", {});
  assertEquals(own.isError, false);
  assertEquals(limited.calls[0], ["read", limited.session.thread, null, 50, null]);
  const other = await call(limited.gateway, limited.session, "thread_read", {
    thread: ELSEWHERE_THREAD,
  });
  assertEquals(other.isError, true);
  assertEquals(other.content["code"], "not_allowed");
  const whole = setUp(WHOLE);
  const read = await call(whole.gateway, whole.session, "thread_read", {
    thread: ELSEWHERE_THREAD,
    limit: 5,
  });
  assertEquals(read.isError, false);
  assertEquals(whole.calls[0], ["read", ELSEWHERE_THREAD, null, 5, VAULT]);
});

Deno.test("thread tools: after a move, a post goes to the new thread and the earlier one stays readable", async () => {
  // ADR-0173: the person decided the session's thread, so it works in a new one.
  const limited = setUp(SOME);
  const earlier = limited.session.thread;
  const next = "01JB8Q00000000000000000THN";
  await limited.session.moveThread(next, "accepted");
  const posted = await call(limited.gateway, limited.session, "thread_post", { text: "Next" });
  assertEquals(posted.isError, false);
  assertEquals(limited.calls[0]?.[1], next);
  for (const thread of [earlier, next]) {
    const read = await call(limited.gateway, limited.session, "thread_read", { thread });
    assertEquals(read.isError, false, thread);
  }
  // A thread it never worked in is still refused to an agent limited to some boards.
  const other = await call(limited.gateway, limited.session, "thread_read", {
    thread: ELSEWHERE_THREAD,
  });
  assertEquals(other.content["code"], "not_allowed");
});

Deno.test("thread tools: the activity log answers only the boards in scope", async () => {
  const limited = setUp(SOME);
  const read = await call(limited.gateway, limited.session, "activity_read", {});
  assertEquals(read.content["entries"], [entry(1, MINE)]);
  assertEquals(read.content["threads"], [], "threads on other boards stay unnamed");
  const refused = await call(limited.gateway, limited.session, "activity_read", { board: OTHERS });
  assertEquals(refused.content["code"], "not_allowed");
  const named = await call(limited.gateway, limited.session, "activity_read", { board: MINE });
  assertEquals(named.content["threads"], ["t-elsewhere"]);
  assertEquals(named.content["states"], [{ thread: "t-elsewhere", state: "accepted", stateAt: 5 }]);
  assertEquals(read.content["states"], [], "states on other boards stay unnamed too");
  const whole = setUp(WHOLE);
  const all = await call(whole.gateway, whole.session, "activity_read", { limit: 3, before: 9 });
  assertEquals(all.content["entries"], [entry(2, OTHERS), entry(1, MINE)]);
  assertEquals(whole.calls[0], [
    "activity",
    { board: null, thread: null, before: 9, limit: 3 },
    VAULT,
  ]);
});

Deno.test("thread tools: arguments not in their form are refused before the core", async () => {
  const { gateway, session, calls } = setUp(WHOLE);
  const cases: [string, unknown][] = [
    ["thread_post", {}],
    ["thread_post", { text: "" }],
    ["thread_post", { text: "x".repeat(10_001) }],
    ["thread_post", { text: "hi", kind: "system" }],
    ["thread_post", "hi"],
    ["thread_read", { thread: "../t" }],
    ["thread_read", { limit: 0 }],
    ["thread_read", { limit: 201 }],
    ["thread_read", { before: "constructor" }],
    ["activity_read", { limit: MAX_AGENT_ACTIVITY + 1 }],
    ["activity_read", { before: -1 }],
    ["activity_read", { thread: "a b" }],
    ["activity_read", { board: "__proto__" }],
  ];
  for (const [name, args] of cases) {
    const result = await call(gateway, session, name, args);
    assertEquals(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 40)}`);
  }
  assertEquals(calls, []);
});

Deno.test("thread tools: a refusal from the core comes back as a refusal, not a crash", async () => {
  const { gateway, session } = setUp(WHOLE, "this thread holds 10000 messages");
  const result = await call(gateway, session, "thread_post", { text: "one more" });
  assertEquals(result.isError, true);
  assertEquals(result.content["code"], "invalid");
  assertEquals(result.content["message"], "this thread holds 10000 messages");
});

Deno.test("thread tools: security: prototype words and text edges are only ever text", async () => {
  const { gateway, session, calls } = setUp(WHOLE);
  await expectPrototypeUntouched(async () => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const result = await call(gateway, session, "thread_post", { text: word });
      // Either the core is asked with the text as given, or the text is refused (an empty one).
      if (!result.isError) assertEquals(calls.at(-1)?.[2], word);
      await call(gateway, session, "thread_read", { [word]: 1 });
    }
  });
});
