/**
 * @module
 * The retry key of `notorious_run` (ADR-0413 decision 14, #1774, security review M5), through the
 * gateway, a real isolate and the board actor. A run sent again with its `runKey` after a dropped
 * connection is answered once and never applied twice, even while the first is still running; a
 * run that failed may be sent again with the same key; a key sent with another script is refused;
 * a preview keeps no key; a request id sent again answers once without any key. Hostile: prototype
 * words, an empty and an over-long key, keys of two sessions, and the memory's limits.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  AgentSession,
  CodeModeRunner,
  MAX_RUN_KEY,
  McpGateway,
  RunKeyMemory,
  type Scope,
} from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000RK1";
const WRITER: Scope = { readOnly: false, boards: "all" };

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board holding note a, a gateway in front of it with isolates started per run,
 * and a way to open a session in Code Mode and send one call with an id of the test's choosing.
 */
function setUp() {
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  // A session of one agent key, in Code Mode, attached so the gateway may notify it.
  const open = (agent = "0123456789abcdef") => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope: WRITER, mcpMode: "code", agent }, start);
    assert(made.session instanceof AgentSession);
    gateway.attach(made.session, () => {});
    return made.session;
  };
  // One notorious_run call under a request id the test chooses, as its result or error message.
  const send = async (session: AgentSession, id: number, args: Record<string, unknown>) => {
    const response = await gateway.handle(session, {
      kind: "request",
      request: { id, method: "tools/call", params: { name: "notorious_run", arguments: args } },
    });
    assert(response !== null);
    if ("error" in response) return { error: String(response.error.message) };
    return isRecord(response.result) ? response.result : {};
  };
  const actor = () => {
    const found = server.board(BOARD);
    assert(found !== undefined);
    return found;
  };
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { open, send, actor, close };
}

/**
 * The structured content of a tool result.
 */
function structuredOf(result: Record<string, unknown>): Record<string, unknown> {
  const content = result["structuredContent"];
  return isRecord(content) ? content : {};
}

/**
 * A script that adds the note `id`, so a second application is plain to see.
 */
function addNote(id: string): string {
  return `await notorious.board("${BOARD}").block.add({ block: { id: "${id}", kind: "note", x: 0, y: 400, w: 160, h: 80, text: "${id}" } }); return "${id}";`;
}

Deno.test("run key: a run sent again with its key is answered once and applied once", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    const before = actor().seq;
    const first = await send(session, 10, { script: addNote("n1"), runKey: "try-1" });
    assertEquals(structuredOf(first)["ok"], true, JSON.stringify(first));
    assertEquals(actor().seq, before + 1);
    // The retry comes with a new request id, as a client that lost the reply and started over.
    const again = await send(session, 11, { script: addNote("n1"), runKey: "try-1" });
    assertEquals(again, first);
    assertEquals(actor().seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("run key: a retry while the first run is under way waits for its answer, not a conflict", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    const before = actor().seq;
    const script = addNote("n2");
    const [first, second] = await Promise.all([
      send(session, 20, { script, runKey: "slow" }),
      send(session, 21, { script, runKey: "slow" }),
    ]);
    assertEquals(structuredOf(first)["ok"], true, JSON.stringify(first));
    assertEquals(second, first);
    assertEquals(actor().seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("run key: a key sent with another script or note is refused and applies nothing", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    await send(session, 30, { script: addNote("n3"), runKey: "once" });
    const seq = actor().seq;
    const other = structuredOf(await send(session, 31, { script: addNote("n4"), runKey: "once" }));
    assertEquals(other["code"], "conflict", JSON.stringify(other));
    const note = structuredOf(
      await send(session, 32, { script: addNote("n3"), runKey: "once", note: "why" }),
    );
    assertEquals(note["code"], "conflict");
    assertEquals(actor().seq, seq);
    assertEquals(actor().board.hasBlock("n4"), false);
  } finally {
    await close();
  }
});

Deno.test("run key: a run that failed applied nothing, so its key may be used again with a fixed script", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    const before = actor().seq;
    const broken = structuredOf(
      await send(session, 40, { script: `throw new Error("no");`, runKey: "fix-me" }),
    );
    assertEquals(broken["ok"], false);
    const fixed = structuredOf(
      await send(session, 41, { script: addNote("n5"), runKey: "fix-me" }),
    );
    assertEquals(fixed["ok"], true, JSON.stringify(fixed));
    assertEquals(actor().seq, before + 1);
    // And now the fixed run is the kept one.
    const again = structuredOf(
      await send(session, 42, { script: addNote("n5"), runKey: "fix-me" }),
    );
    assertEquals(again, fixed);
    assertEquals(actor().seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("run key: a preview keeps no key, so the run with the same key still applies", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    const before = actor().seq;
    const script = addNote("n6");
    const preview = structuredOf(await send(session, 50, { script, runKey: "k", preview: true }));
    assertEquals(preview["ok"], true, JSON.stringify(preview));
    assertEquals(actor().seq, before);
    const applied = structuredOf(await send(session, 51, { script, runKey: "k" }));
    assertEquals(applied["ok"], true);
    assertEquals(actor().seq, before + 1);
    // A preview sent again is run again: it applies nothing, so there is nothing to keep.
    const another = addNote("n6b");
    const first = structuredOf(
      await send(session, 52, { script: another, runKey: "p", preview: true }),
    );
    const again = structuredOf(
      await send(session, 53, { script: another, runKey: "p", preview: true }),
    );
    assert("difference" in first && "difference" in again, JSON.stringify(again));
    assertEquals(actor().seq, before + 1);
  } finally {
    await close();
  }
});

Deno.test("run key: with no key, a request id sent again is answered once, and once failed it may run again", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    const before = actor().seq;
    const first = await send(session, 60, { script: addNote("n7") });
    const again = await send(session, 60, { script: addNote("n7") });
    assertEquals(again, first);
    assertEquals(actor().seq, before + 1);
    // An id used for another script is refused as a reused id, and applies nothing.
    const reused = await send(session, 60, { script: addNote("n8") });
    assert("error" in reused && String(reused["error"]).includes("already used"));
    assertEquals(actor().board.hasBlock("n8"), false);
    // A run that failed applied nothing, so its id runs again.
    const failed = structuredOf(await send(session, 61, { script: `throw new Error("x");` }));
    assertEquals(failed["ok"], false);
    const retried = structuredOf(await send(session, 61, { script: `return 7;` }));
    assertEquals(retried["returned"], 7, JSON.stringify(retried));
  } finally {
    await close();
  }
});

Deno.test("run key: hostile keys are kept as plain text, and an empty or over-long key is refused", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const session = open();
    let id = 70;
    let index = 0;
    for (const word of PROTOTYPE_WORDS) {
      const name = `h${index++}`;
      const before = actor().seq;
      const first = await send(session, id++, { script: addNote(name), runKey: word });
      assertEquals(structuredOf(first)["ok"], true, `${word}: ${JSON.stringify(first)}`);
      const again = await send(session, id++, { script: addNote(name), runKey: word });
      assertEquals(again, first);
      assertEquals(actor().seq, before + 1, word);
    }
    for (const runKey of ["", "k".repeat(MAX_RUN_KEY + 1)]) {
      const refusal = structuredOf(await send(session, id++, { script: "return 1;", runKey }));
      assertEquals(typeof refusal["code"], "string", JSON.stringify(refusal));
      assert(refusal["code"] !== undefined && !("ok" in refusal));
    }
    // The longest key is allowed.
    const longest = structuredOf(
      await send(session, id++, { script: "return 1;", runKey: "k".repeat(MAX_RUN_KEY) }),
    );
    assertEquals(longest["ok"], true);
  } finally {
    await close();
  }
});

Deno.test("run key: two sessions never share a key", async () => {
  const { open, send, actor, close } = setUp();
  try {
    const rae = open("0123456789abcdef");
    const sam = open("fedcba9876543210");
    const before = actor().seq;
    await send(rae, 80, { script: addNote("n9"), runKey: "same" });
    // The other session's run with the same key and another script is a run of its own.
    const other = structuredOf(await send(sam, 81, { script: addNote("n10"), runKey: "same" }));
    assertEquals(other["ok"], true, JSON.stringify(other));
    assertEquals(actor().seq, before + 2);
  } finally {
    await close();
  }
});

Deno.test("run key memory: keys are kept for ten minutes, the oldest go past the limit, a throw is forgotten", async () => {
  let now = 1_000;
  const memory = new RunKeyMemory(() => now, 3);
  let runs = 0;
  const ok = () => Promise.resolve({ content: [], structuredContent: { runs: ++runs } });
  await memory.answer("a", "x", ok);
  await memory.answer("a", "x", ok);
  assertEquals(runs, 1);
  // Past ten minutes the key is gone and the run is made again.
  now += 10 * 60_000 + 1;
  await memory.answer("a", "x", ok);
  assertEquals(runs, 2);
  // Only the last three keys are kept.
  for (const key of ["b", "c", "d"]) await memory.answer(key, "x", ok);
  assertEquals(memory.size, 3);
  await memory.answer("a", "x", ok);
  assertEquals(runs, 6);
  // A run that throws is forgotten, and the error goes on up.
  let thrown = false;
  try {
    await memory.answer("e", "x", () => Promise.reject(new TypeError("boom")));
  } catch (error) {
    thrown = error instanceof TypeError;
  }
  assert(thrown);
  assertEquals(memory.size, 2);
  await memory.answer("e", "x", ok);
  assertEquals(runs, 7);
});
