/**
 * @module
 * What the person is told of Code Mode runs (#3559, child of #3426), through the gateway, a real
 * isolate and the board actor: a running script shows its line count and last line, a preview keeps
 * the blocks it would add, a run that ends leaves a record, and a run that is canceled leaves no
 * trace and applies nothing. Hostile: a line far past the limit and a script that writes in a loop.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  AgentSession,
  CANCEL_NOTIFICATION,
  CodeModeRunner,
  MAX_ACTIVITY_TEXT,
  McpGateway,
  type Scope,
} from "@notorious/mcp-gateway";
import { CODE_MODE_RUN } from "@notorious/protocol/codeModeRuns";
import { check, list } from "@notorious/validation";
import { RunActivityFeed } from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";
import { watchCodeMode } from "../src/codeModeWatch.ts";

const BOARD = "01JB8Q00000000000000000CN2";
const VAULT = "v1";
const WRITER: Scope = { readOnly: false, boards: "all", vault: VAULT };

/**
 * The `tools/call` of `notorious_run` for `script`, under request `id`.
 */
function runRequest(id: number, script: string, preview: boolean) {
  const args = preview ? { script, preview: true } : { script };
  return { id, method: "tools/call", params: { name: "notorious_run", arguments: args } };
}

/**
 * A server with one board, a gateway over it and the runner whose feed the core reads.
 */
function setUp() {
  // The gateway runs each script in a real isolate, and the watch is how the core reads the feed.
  const server = new CollaborationServer();
  const board = Board.create();
  board.commit();
  server.openBoard(BOARD, board);
  const runner = new CodeModeRunner(() => new IsolateLoader({ spare: false }));
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    codeMode: runner,
  });
  const watch = watchCodeMode(runner, undefined);
  const open = () => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize(
      { scope: WRITER, mcpMode: "code", agent: "0123456789abcdef" },
      start,
    );
    assert(made.session instanceof AgentSession);
    gateway.attach(made.session, () => {});
    return made.session;
  };
  const run = (session: AgentSession, id: number, script: string, preview = false) =>
    gateway.handle(session, { kind: "request", request: runRequest(id, script, preview) });
  const cancel = (session: AgentSession, requestId: number) =>
    gateway.handle(session, {
      kind: "notification",
      notification: { method: CANCEL_NOTIFICATION, params: { requestId } },
    });
  const close = async () => {
    watch.stop();
    await gateway.closeAll();
    server.close();
  };
  return { watch, open, run, cancel, close, server };
}

const ADD =
  `await notorious.board("${BOARD}").block.add({ block: { id: "n1", kind: "note", x: 0, y: 0, w: 160, h: 80, text: "hi" } });`;

/**
 * Waits until `ready` holds, checking every 25 ms for at most ten seconds.
 */
async function until(ready: () => boolean): Promise<void> {
  const deadline = performance.now() + 10_000;
  while (!ready()) {
    assert(performance.now() < deadline, "the condition did not hold in time");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

Deno.test("run feed: a finished run leaves its line count and last line, in the snapshot", async () => {
  const { watch, open, run, close } = setUp();
  try {
    await run(open(), 2, `console.log("one"); console.log("two"); return 1;`);
    const [only, ...rest] = watch.snapshot(VAULT).codeModeRuns;
    assertEquals(rest.length, 0);
    assertEquals([only?.phase, only?.lines, only?.lastLine], ["done", 2, "two"]);
  } finally {
    await close();
  }
});

Deno.test("run feed: a preview keeps the blocks it would add and applies nothing", async () => {
  const { watch, open, run, close, server } = setUp();
  try {
    const seq = server.board(BOARD)?.seq;
    await run(open(), 3, ADD, true);
    const [only] = watch.snapshot(VAULT).codeModeRuns;
    assertEquals(only?.phase, "preview");
    assertEquals(only?.preview?.added, ["n1"]);
    assertEquals(server.board(BOARD)?.seq, seq);
  } finally {
    await close();
  }
});

Deno.test("run feed: a running script shows, and a cancel takes it out and applies nothing", async () => {
  const { watch, open, run, cancel, close, server } = setUp();
  try {
    const session = open();
    const seq = server.board(BOARD)?.seq;
    const ended = run(session, 4, `console.log("working"); ${ADD} await new Promise(() => {});`);
    await until(() =>
      watch.snapshot(VAULT).codeModeRuns.some((entry) => entry.lastLine === "working")
    );
    assertEquals(watch.snapshot(VAULT).codeModeRuns[0]?.phase, "running");
    await cancel(session, 4);
    await ended;
    assertEquals(watch.snapshot(VAULT).codeModeRuns, []);
    assertEquals(server.board(BOARD)?.seq, seq);
  } finally {
    await close();
  }
});

Deno.test("run feed: a line far past the limit is cut, and a flood of lines is only counted", async () => {
  const { watch, open, run, close } = setUp();
  try {
    await run(
      open(),
      5,
      `for (let i = 0; i < 300; i++) console.log("x".repeat(5000)); return 1;`,
    );
    const [only] = watch.snapshot(VAULT).codeModeRuns;
    assert((only?.lastLine.length ?? 0) <= MAX_ACTIVITY_TEXT, String(only?.lastLine.length));
    assert((only?.lines ?? 0) >= 1);
  } finally {
    await close();
  }
});

Deno.test("run feed: a run that throws is a failed run, and the feed tells the core each time it changes", async () => {
  const { watch, open, run, close } = setUp();
  try {
    let told = 0;
    watch.onChange(() => told += 1);
    await run(open(), 6, `throw new Error("no");`);
    assertEquals(watch.snapshot(VAULT).codeModeRuns[0]?.phase, "failed");
    assert(told >= 2, "told at its start and at its end");
  } finally {
    await close();
  }
});

Deno.test("run feed: what the feed really holds for hostile text is always read by the page's schema", () => {
  const feed = new RunActivityFeed(0);
  try {
    const inputs = [
      "\u{1F600}".repeat(150),
      "x".repeat(199) + "\u{1F600}",
      "a\ud800b",
      "\ud800",
    ];
    for (const text of inputs) {
      const run = feed.start(text, "v");
      run.line(text);
      run.end("preview", {
        board: text,
        added: [text, "x".repeat(63) + "\u{1F600}"],
        changed: [],
        removed: [],
      });
    }
    const read = check(list(CODE_MODE_RUN, { max: 8 }), feed.view("v"));
    assert(read.ok, JSON.stringify(read));
  } finally {
    feed.close();
  }
});
