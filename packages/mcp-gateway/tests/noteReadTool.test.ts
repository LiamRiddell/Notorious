/**
 * `board_note_read` through the gateway (#1742, note.md section 13): an agent reads a note's lines
 * as the card shows them, and with Solve on each line's result and the note's Total. The gateway
 * reads the note from its board, then asks the host's Solve to work its text out; with no Solve,
 * a Solve that is off, one that fails or one that overtakes itself, the lines come alone. A block
 * that is no note, a block that is not there, hostile ids and a note of thousands of lines are
 * each answered as a tool result, never a crash.
 */
import { assert, assertEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope, type SolveRunner } from "../module.ts";
import { routeErrorLog } from "@notorious/validation/errorReports";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A block as a read answers it.
 */
function block(id: string, kind: "note" | "sticky", title: string, text: string) {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 300,
    h: 200,
    title,
    text,
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
  };
}

/**
 * A board server that answers every read with `blocks`.
 */
function boardServer(blocks: readonly ReturnType<typeof block>[]): Transport {
  const [server, client] = inProcessPair();
  // A hello is welcomed, a subscribe answered with an empty state, and every read with `blocks`.
  server.onMessage((raw) => {
    // Read the message as text and a number only, then answer by its type.
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      server.send({
        type: "subscribed",
        id,
        board: BOARD,
        seq: 7,
        state: new Uint8Array(),
        locks: [],
        presence: [],
      });
    } else {
      server.send({
        type: "blocks",
        id,
        board: BOARD,
        seq: 7,
        blocks: [...blocks],
        connectors: [],
      });
    }
  });
  return client;
}

const TEXT = "# Trip\nflights = 680 GBP\n- [x] book\nhotel = 560 GBP\n---";

/**
 * A gateway whose Solve is `solve`, and a session on it, over a board holding a note `n1`, a
 * sticky `s1` and a note `n2` with `longText`.
 */
function setUp(solve: SolveRunner | undefined, longText = "") {
  // The board holds a note, a sticky and a note of `longText`; the gateway has `solve` when given.
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () =>
      boardServer([
        block("n1", "note", "Budget", TEXT),
        block("s1", "sticky", "", "hello"),
        block("n2", "note", "Long", longText),
      ]),
    ...(solve === undefined ? {} : { solve }),
  });
  const scope: Scope = { readOnly: true, boards: "all" };
  const { session } = gateway.initialize({ scope }, {
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "Research" } },
  });
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

/**
 * Each call's request id: ids are used once in a session.
 */
let nextId = 10;

/**
 * Calls a tool and answers its result.
 */
async function call(gateway: McpGateway, session: AgentSession, args: unknown) {
  // The tool's answer is a result with its structured content, or an error flag.
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: nextId++,
      method: "tools/call",
      params: { name: "board_note_read", arguments: args },
    },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  return {
    error: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
  };
}

/**
 * The lines an answer holds.
 */
function linesOf(content: Record<string, unknown>): Record<string, unknown>[] {
  const lines = content["lines"];
  return Array.isArray(lines) ? lines.filter(isRecord) : [];
}

const BUDGET = {
  lines: [
    { line: 1, text: "680 GBP", error: false },
    { line: 3, text: "560 GBP", error: false },
  ],
  total: "1,240 GBP",
};

const WORKED: SolveRunner = (_board, notes) =>
  Promise.resolve(new Map(notes.map(({ id }) => [id, BUDGET])));

Deno.test("board_note_read: the lines with their kinds, each result and the Total", async () => {
  const asked: unknown[] = [];
  const { gateway, session } = setUp((board, notes) => {
    asked.push([board, notes]);
    return WORKED(board, notes);
  });
  // The note's own text is what Solve is asked, by its board and its id, and no other note's.
  const result = await call(gateway, session, { board: BOARD, id: "n1" });
  assertEquals(result.error, false);
  assertEquals(asked, [[BOARD, [{ id: "n1", text: TEXT }]]]);
  assertEquals(result.content["title"], "Budget");
  assertEquals(result.content["solve"], true);
  assertEquals(result.content["total"], "1,240 GBP");
  // Each line has the kind the Markdown reader gives it; the sums carry their results.
  const lines = linesOf(result.content);
  assertEquals(lines.map((line) => line["kind"]), [
    "heading",
    "prose",
    "check",
    "prose",
    "divider",
  ]);
  assertEquals(lines[0]?.["level"], 1);
  assertEquals(lines[0]?.["words"], "Trip");
  assertEquals(lines[1]?.["result"], "680 GBP");
  assertEquals(lines[2]?.["checked"], true);
  assertEquals(lines[3]?.["result"], "560 GBP");
  assertEquals(lines[4]?.["result"], undefined);
});

Deno.test("board_note_read: with no Solve, or Solve off, the lines come alone", async () => {
  for (const solve of [undefined, () => Promise.resolve(new Map())]) {
    const { gateway, session } = setUp(solve);
    const result = await call(gateway, session, { board: BOARD, id: "n1" });
    assertEquals(result.error, false);
    assertEquals(result.content["solve"], false);
    assertEquals(result.content["total"], undefined);
    assertEquals(linesOf(result.content).length, 5);
    assertEquals(linesOf(result.content).every((line) => line["result"] === undefined), true);
  }
});

Deno.test("board_note_read: a Solve that fails is logged and the lines still come", async () => {
  const lines: string[] = [];
  // Lines an earlier test logged while no route took them are let go first.
  routeErrorLog(() => {})();
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const secret = "<script>__proto__ C:/Users/someone/vault</script>";
    const { gateway, session } = setUp(() => Promise.reject(new TypeError(secret)));
    const result = await call(gateway, session, { board: BOARD, id: "n1" });
    assertEquals(result.error, false);
    assertEquals(result.content["solve"], false);
    assertEquals(linesOf(result.content).length, 5);
    assert(!JSON.stringify(result.content).includes("someone"), "the agent is not told the fault");
    assertEquals(lines.length, 1);
    await gateway.closeAll();
  } finally {
    restore();
  }
});

Deno.test("board_note_read: a sticky and a missing block are refused, and Solve is not asked", async () => {
  let asked = 0;
  const { gateway, session } = setUp(() => {
    asked++;
    return Promise.resolve(new Map());
  });
  const sticky = await call(gateway, session, { board: BOARD, id: "s1" });
  assertEquals(sticky.error, true);
  assertEquals(sticky.content["code"], "bad_block");
  const missing = await call(gateway, session, { board: BOARD, id: "nope" });
  assertEquals(missing.error, true);
  assertEquals(missing.content["code"], "missing");
  assertEquals(asked, 0);
});

Deno.test("board_note_read: hostile ids are refused before any read", async () => {
  const { gateway, session } = setUp(WORKED);
  for (const id of ["__proto__", "../x", "a b", "", "x".repeat(65), "<script>alert(1)</script>"]) {
    const result = await call(gateway, session, { board: BOARD, id });
    assertEquals(result.error, true, `the id ${JSON.stringify(id).slice(0, 20)}`);
  }
  const extra = await call(gateway, session, { board: BOARD, id: "n1", extra: 1 });
  assertEquals(extra.error, true);
});

Deno.test("board_note_read: a note of thousands of lines is cut and says so", async () => {
  const { gateway, session } = setUp(undefined, "line\n".repeat(6_000));
  const result = await call(gateway, session, { board: BOARD, id: "n2" });
  assertEquals(result.error, false);
  assertEquals(linesOf(result.content).length, 5_000);
  assertEquals(result.content["truncated"], true);
});
