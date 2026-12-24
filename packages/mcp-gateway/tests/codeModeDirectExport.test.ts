/**
 * @module
 * `board.export.files` through the gateway (#3986): a Code Mode session is offered the tool itself
 * beside `notorious_run`, whose answer a run has no room for, and is answered every file whole; so is
 * a key that only reads and one limited to some boards, which is refused every other board and never
 * told another's name. And a run that leaves out some of its output or its return value says so in
 * the text, which is all some agents read.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import type { TransactedRun } from "@notorious/mcp-code-mode";
import { type BlockView, inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope, type SolveRunner } from "../module.ts";
import { runAnswer } from "../src/codeModeTools.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const SECRET = "01JB8Q00000000000000000SCR";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A card of `kind` called `id`, as a read answers it.
 */
function card(id: string, kind: BlockView["kind"], fields: Partial<BlockView>): BlockView {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 140,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * Two hundred notes and a link to a board most keys here may not use: more JSON Canvas than a run
 * hands back.
 */
const BLOCKS: readonly BlockView[] = [
  ...Array.from({ length: 200 }, (_unused, index) =>
    card(`n${index}`, "note", {
      title: `Idea ${index}`,
      text: `${index} + 1\n${"A sentence or two about the idea, as people write them. ".repeat(4)}`,
    })),
  card("link", "boardLink", { target: SECRET }),
];

/**
 * A board that answers every read with `BLOCKS`.
 */
function boardServer(board: string): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      const state = new Uint8Array();
      server.send({ type: "subscribed", id, board, seq: 3, state, locks: [], presence: [] });
    } else server.send({ type: "blocks", id, board, seq: 3, blocks: [...BLOCKS], connectors: [] });
  });
  return client;
}

/**
 * A gateway over the two boards, whose Solve is `solve`, and a session of `scope` in `mode`.
 */
function setUp(scope: Scope, mode: "code" | "tools" = "code", solve?: SolveRunner) {
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }, { id: SECRET, name: "Umbra buyout" }] },
    connect: boardServer,
    ...(solve === undefined ? {} : { solve }),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize({ scope, mcpMode: mode }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  let next = 10;
  return async (method: string, params: Record<string, unknown>) => {
    const request = { id: next++, method, params };
    const response = await gateway.handle(session, { kind: "request", request });
    assert(response !== null && "result" in response, JSON.stringify(response));
    return isRecord(response.result) ? response.result : {};
  };
}

/**
 * The tools a session is listed, by name.
 */
async function toolsOf(ask: ReturnType<typeof setUp>): Promise<Map<string, unknown>> {
  const { tools } = await ask("tools/list", {});
  return new Map(
    (Array.isArray(tools) ? tools : []).filter(isRecord)
      .map((tool) => [String(tool["name"]), tool]),
  );
}

const EXPORT = "board_export_files";
const SCOPES: readonly Scope[] = [
  { readOnly: false, boards: "all" },
  { readOnly: true, boards: "all" },
  { readOnly: false, boards: [BOARD] },
  { readOnly: true, boards: [BOARD] },
];

Deno.test("Code Mode offers every key the export itself, the tool tools mode lists", async () => {
  for (const scope of SCOPES) {
    const inCode = await toolsOf(setUp(scope));
    assert(inCode.has(EXPORT), JSON.stringify(scope));
    assertEquals(inCode.get(EXPORT), (await toolsOf(setUp(scope, "tools"))).get(EXPORT));
    // Nothing else that reads a board is beside the runs: the rest fits in one.
    assertFalse(inCode.has("board_block_read"));
  }
  // About 3.6 characters a token, as ADR-0413 counts them, in every Code Mode session's list.
  const tokens = JSON.stringify((await toolsOf(setUp({ readOnly: true, boards: "all" })))
    .get(EXPORT)).length / 3.6;
  assert(tokens < 900, `the tool is ${Math.round(tokens)} tokens`);
  // The words every session reads say where whole files come from.
  const run = (await toolsOf(setUp({ readOnly: true, boards: "all" }))).get("notorious_run");
  assertStringIncludes(JSON.stringify(run), EXPORT);
});

Deno.test("the export beside notorious_run answers a file larger than a run hands back, whole", async () => {
  const ask = setUp({ readOnly: true, boards: "all" });
  const made = await ask("tools/call", {
    name: EXPORT,
    arguments: { board: BOARD, format: "canvas" },
  });
  const answer = made["structuredContent"];
  assert(isRecord(answer) && Array.isArray(answer["files"]), JSON.stringify(made).slice(0, 300));
  assertEquals(answer["seq"], 3);
  const [file] = answer["files"].filter(isRecord);
  const text = String(file?.["text"]);
  assert(text.length > 64 * 1024, `only ${text.length} characters`);
  assertEquals(JSON.parse(text).nodes.length, BLOCKS.length);
});

Deno.test("a key limited to a board is answered it alone: no other board's name, in either mode", async () => {
  for (const mode of ["code", "tools"] as const) {
    const ask = setUp({ readOnly: true, boards: [BOARD] }, mode);
    for (const format of ["markdown", "csv", "canvas"]) {
      const made = await ask("tools/call", { name: EXPORT, arguments: { board: BOARD, format } });
      assertFalse(made["isError"] === true, JSON.stringify(made));
      assertFalse(JSON.stringify(made).includes("Umbra"), `${mode} ${format}`);
      assertStringIncludes(JSON.stringify(made), "not available to you");
    }
    // The refusal is the same for the board that is there and for one that never was.
    const refusals = await Promise.all([SECRET, "01JB8Q00000000000000000N0W"].map(async (board) => {
      const args = { board, format: "csv" };
      const refused = await ask("tools/call", { name: EXPORT, arguments: args });
      assertEquals(refused["isError"], true);
      return JSON.stringify(refused).replaceAll(board, "");
    }));
    assertEquals(refusals[0], refusals[1]);
    assertStringIncludes(refusals[0] ?? "", "not_allowed");
  }
});

Deno.test("every note of an export is worked out, however many the board holds, each asked once", async () => {
  const asked: string[] = [];
  const solve: SolveRunner = (_board, notes) => {
    asked.push(...notes.map((note) => note.id));
    const lines = [{ line: 0, text: "worked", error: false }];
    return Promise.resolve(new Map(notes.map(({ id }) => [id, { lines }])));
  };
  const ask = setUp({ readOnly: true, boards: "all" }, "code", solve);
  const args = { board: BOARD, format: "markdown" };
  const made = JSON.stringify(await ask("tools/call", { name: EXPORT, arguments: args }));
  assertEquals(asked.length, 200);
  // Once in the text and once in the structured answer.
  assertEquals(made.split("→ worked").length - 1, 400);
});

/**
 * A run that ended well with `result`, as the gateway tells it.
 */
function told(result: Partial<TransactedRun["result"]>): { text: string; content: unknown } {
  const made = runAnswer({
    ok: true,
    change: null,
    result: {
      ok: true,
      output: "",
      omitted: 0,
      calls: 1,
      startMs: 0,
      cpuMs: 0,
      wallMs: 0,
      ...result,
    },
  });
  return {
    text: made.content.map((part) => part.text).join("\n"),
    content: made.structuredContent,
  };
}

Deno.test("a run's text says how much of its output was cut, and that a return value did not come back", () => {
  const cut = told({ output: "x".repeat(100), omitted: 25 });
  assertStringIncludes(cut.text, "Output cut: it logged 125 characters and 100 came back");
  const lost = told({ returnNote: "the return value is 90000 characters of JSON" });
  assertStringIncludes(
    lost.text,
    "No return value came back: the return value is 90000 characters",
  );
  // How the run ended is still the last thing it says.
  for (const { text } of [cut, lost]) assert(text.endsWith("Done. Nothing changed."), text);
  // A run that came back whole says nothing of the kind.
  assertEquals(
    told({ output: "all of it", returned: 1 }).text,
    "all of it\nDone. Nothing changed.",
  );
});
