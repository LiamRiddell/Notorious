/**
 * @module
 * A Code Mode run's output as progress (ADR-0413 decision 15, #1775), through the gateway, a real
 * isolate and the board actor. A `notorious_run` that carries `_meta.progressToken` sends each line
 * the script logs as a `notifications/progress` before the run ends, numbered from 1, and the
 * final answer still holds the whole output; a client that sent no token, or one that is not
 * text or a whole number, gets none. A run that logs far more than the cap sends the cap and no
 * more, and the run itself is not hurt by a sink that is slow or absent.
 */
import { assert, assertEquals } from "@std/assert";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import {
  AgentSession,
  CodeModeRunner,
  MAX_PROGRESS_NOTIFICATIONS,
  McpGateway,
  PROGRESS_NOTIFICATION,
  type Scope,
} from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000ST1";
const WRITER: Scope = { readOnly: false, boards: "all" };
const AGENT = "0123456789abcdef";

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board and a gateway in front of it, and a session in Code Mode that keeps
 * every message the gateway notifies it of, with the time each came.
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
  const heard: { readonly at: number; readonly message: Record<string, unknown> }[] = [];
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
  const made = gateway.initialize({ scope: WRITER, mcpMode: "code", agent: AGENT }, start);
  const session = made.session;
  assert(session instanceof AgentSession);
  gateway.attach(session, (message) => {
    heard.push({ at: performance.now(), message: { ...message } });
  });
  // A request id is used once in a session, so each run has the next.
  let next = 1;
  const run = (script: string, meta?: Record<string, unknown>) =>
    gateway.handle(session, {
      kind: "request",
      request: {
        id: next += 1,
        method: "tools/call",
        params: {
          name: "notorious_run",
          arguments: { script },
          ...(meta === undefined ? {} : { _meta: meta }),
        },
      },
    });
  const progress = () =>
    heard.filter((each) => each.message["method"] === PROGRESS_NOTIFICATION).map((each) => ({
      at: each.at,
      params: each.message["params"],
    }));
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { run, progress, close };
}

/**
 * The structured content of a run's response.
 */
function structuredOf(response: Awaited<ReturnType<McpGateway["handle"]>>) {
  assert(response !== null && "result" in response, JSON.stringify(response));
  const result = response.result;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return isRecord(content) ? content : {};
}

const READS = `
  const b = notorious.board("${BOARD}");
  console.log("one");
  await b.block.read();
  console.log("two");
  await b.block.read();
  console.log("three");
`;

Deno.test("run progress: each logged line is a progress notification before the run ends, and the answer holds them all", async () => {
  const { run, progress, close } = setUp();
  try {
    const response = await run(READS, { progressToken: "job-7" });
    const ended = performance.now();
    const content = structuredOf(response);
    assertEquals(content["ok"], true, JSON.stringify(content));
    assertEquals(content["output"], "one\ntwo\nthree");
    const heard = progress();
    assertEquals(heard.map((each) => each.params), [
      { progressToken: "job-7", progress: 1, message: "one" },
      { progressToken: "job-7", progress: 2, message: "two" },
      { progressToken: "job-7", progress: 3, message: "three" },
    ]);
    assert(heard.every((each) => each.at <= ended), "every notification came before the answer");
  } finally {
    await close();
  }
});

Deno.test("run progress: a number is a token too, and no token, or one that is not text or a whole number, sends nothing", async () => {
  const { run, progress, close } = setUp();
  try {
    await run(`console.log("x");`, { progressToken: 41 });
    assertEquals(progress().length, 1);
    assertEquals(progress()[0]?.params, { progressToken: 41, progress: 1, message: "x" });
    for (const meta of [undefined, {}, { progressToken: {} }, { progressToken: 1.5 }]) {
      const before = progress().length;
      const content = structuredOf(await run(`console.log("quiet");`, meta));
      assertEquals(content["ok"], true, JSON.stringify(content));
      assertEquals(content["output"], "quiet");
      assertEquals(progress().length, before);
    }
  } finally {
    await close();
  }
});

Deno.test("run progress: a flood of lines sends the cap and no more, and the answer keeps what the output limit allows", async () => {
  const { run, progress, close } = setUp();
  try {
    const content = structuredOf(
      await run(
        `for (let line = 0; line < ${
          MAX_PROGRESS_NOTIFICATIONS + 100
        }; line += 1) console.log("line " + line);`,
        { progressToken: "flood" },
      ),
    );
    assertEquals(content["ok"], true, JSON.stringify(content));
    assertEquals(progress().length, MAX_PROGRESS_NOTIFICATIONS);
    const numbers = progress().map((each) =>
      isRecord(each.params) ? each.params["progress"] : null
    );
    assertEquals(numbers, Array.from({ length: MAX_PROGRESS_NOTIFICATIONS }, (_, at) => at + 1));
  } finally {
    await close();
  }
});

Deno.test("run progress: a run that fails still told its lines, and applies nothing", async () => {
  const { run, progress, close } = setUp();
  try {
    const content = structuredOf(
      await run(`console.log("before"); throw new Error("no");`, { progressToken: "f" }),
    );
    assertEquals(content["ok"], false);
    assertEquals(progress().map((each) => each.params), [
      { progressToken: "f", progress: 1, message: "before" },
    ]);
  } finally {
    await close();
  }
});
