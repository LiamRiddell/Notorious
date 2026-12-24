/**
 * @module
 * The gateway's Code Mode tool set (ADR-0413, #1770), with the gateway in front of a collaboration
 * server as the core runs them: a key in Code Mode is offered `notorious_run`,
 * `notorious_api_search` and `notorious_api_describe` (and `access_request` where it applies)
 * and no command's own tool, with the preamble in `initialize`'s instructions, the same bytes for
 * every key with the same scope; a key in tools mode is offered no Code Mode tool. A script runs
 * end to end as one change, a key that only reads is checked against an API with no writes, the
 * API resources read only what the key may call, and a mode change moves a connected session at
 * once with `notifications/tools/list_changed`. Hostile: a command outside the key described, a
 * resource name shaped like a path or a prototype word, and a script past its size.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CollaborationServer } from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { AgentSession, CodeModeRunner, McpGateway, type Scope } from "@notorious/mcp-gateway";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import type { McpMode } from "@notorious/protocol";
import { inProcessConnect } from "../src/agents.ts";

const BOARD = "01JB8Q00000000000000000CG1";
const WRITER: Scope = { readOnly: false, boards: "all" };
const READER: Scope = { readOnly: true, boards: "all" };

/**
 * Whether `value` is a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A server with one board holding note a, a gateway in front of it whose scripts run in isolates
 * started per run, and a maker of sessions with a scope and a mode.
 */
function setUp() {
  // One board with one note, open on a server as the core opens it.
  const server = new CollaborationServer();
  const board = Board.create();
  board.addBlock({ id: "a", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "hello" });
  board.commit();
  server.openBoard(BOARD, board);
  // Isolates are started per run, so a test leaves none waiting.
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Plan" }] },
    connect: inProcessConnect(server),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  const heard: string[] = [];
  let nextId = 10;
  const open = (mcpMode: McpMode, scope: Scope = WRITER, agent = "0123456789abcdef") => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
    const made = gateway.initialize({ scope, mcpMode, agent }, start);
    assert(made.session instanceof AgentSession);
    const session = made.session;
    gateway.attach(session, (message) => {
      const method = isRecord(message) ? message["method"] : undefined;
      if (typeof method === "string") heard.push(method);
    });
    const result = "result" in made.response ? made.response.result : undefined;
    const instructions = isRecord(result) ? result["instructions"] : undefined;
    return { session, instructions: typeof instructions === "string" ? instructions : "" };
  };
  // One request's result, or its error's message.
  const ask = async (session: AgentSession, method: string, params: Record<string, unknown>) => {
    const response = await gateway.handle(session, {
      kind: "request",
      request: { id: nextId++, method, params },
    });
    if (response === null) return { error: "no response" };
    if ("error" in response) return { error: String(response.error.message) };
    return isRecord(response.result) ? response.result : {};
  };
  const tools = async (session: AgentSession) => {
    const listed = await ask(session, "tools/list", {});
    const all = Array.isArray(listed["tools"]) ? listed["tools"] : [];
    return all.flatMap((tool) =>
      isRecord(tool) && typeof tool["name"] === "string" ? [tool["name"]] : []
    );
  };
  const call = (session: AgentSession, name: string, args: Record<string, unknown>) =>
    ask(session, "tools/call", { name, arguments: args });
  const actor = () => {
    const found = server.board(BOARD);
    assert(found !== undefined);
    return found;
  };
  const close = async () => {
    await gateway.closeAll();
    server.close();
  };
  return { gateway, open, ask, tools, call, actor, heard, close };
}

/**
 * The structured content of a tool result.
 */
function structuredOf(result: Record<string, unknown>): Record<string, unknown> {
  const content = result["structuredContent"];
  return isRecord(content) ? content : {};
}

Deno.test("code mode gateway: a key in Code Mode is offered Code Mode's tools and the export alone", async () => {
  const { open, tools, call, close } = setUp();
  try {
    const code = open("code");
    assertEquals(await tools(code.session), [
      "notorious_run",
      "notorious_api_search",
      "notorious_api_describe",
      "board_export_files",
    ]);
    // The export's answer is larger than a run hands back, so it is a tool of its own (ADR-0515).
    // No hybrid beyond that: any other command's tool is unknown to a key in Code Mode, and the reverse.
    const own = await call(code.session, "board_block_move", { board: BOARD, id: "a", x: 1, y: 1 });
    assert("error" in own && String(own["error"]).includes("unknown tool"), JSON.stringify(own));
    const plain = open("tools", WRITER, "fedcba9876543210");
    const listed = await tools(plain.session);
    assert(listed.includes("board_block_move") && !listed.includes("notorious_run"));
    const run = await call(plain.session, "notorious_run", { script: "return 1" });
    assert("error" in run, JSON.stringify(run));
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: the preamble is the instructions, the same bytes for the same scope", async () => {
  const { open, close } = setUp();
  try {
    const first = open("code");
    const second = open("code", WRITER, "fedcba9876543210");
    assert(first.instructions.includes("notorious_api_search"));
    assertEquals(first.instructions, second.instructions);
    const plain = open("tools", WRITER, "1111111111111111");
    assert(
      plain.instructions.includes("board_list") && !plain.instructions.includes("notorious_run"),
    );
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: a script runs end to end as one change", async () => {
  const { open, call, actor, close } = setUp();
  try {
    const { session } = open("code");
    const before = actor().seq;
    const script = `const [plan] = await notorious.boards();
const b = notorious.board(plan.id);
for (let index = 0; index < 5; index++) {
  await b.block.add({ block: { id: "s" + index, kind: "note", x: index * 200, y: 400, w: 160, h: 80, text: "s" + index } });
}
await b.block.move({ id: "a", x: 40, y: 0 });
const read = await b.block.read({ ids: ["s4", "a"] }) as { blocks: { x: number }[] };
console.log(read.blocks.length, read.blocks[1].x);
return plan.name;`;
    const result = await call(session, "notorious_run", { script, note: "five notes" });
    const value = structuredOf(result);
    assertEquals(value["ok"], true, JSON.stringify(value));
    assertEquals(value["output"], "2 40");
    assertEquals(value["returned"], "Plan");
    assertEquals(actor().seq, before + 1);
    assertEquals(actor().board.hasBlock("s4"), true);
    // A preview answers the difference and applies nothing.
    const preview = structuredOf(
      await call(session, "notorious_run", {
        script: `await notorious.board("${BOARD}").block.remove({ id: "s0" });`,
        preview: true,
      }),
    );
    assertEquals(isRecord(preview["difference"]) ? preview["difference"]["removed"] : null, ["s0"]);
    assertEquals(actor().board.hasBlock("s0"), true);
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: a key that only reads has an API with no writes, and a write is refused", async () => {
  const { open, call, actor, close } = setUp();
  try {
    const { session } = open("code", READER);
    const before = actor().seq;
    const result = structuredOf(
      await call(session, "notorious_run", {
        script: `await notorious.board("${BOARD}").block.move({ id: "a", x: 9, y: 9 });`,
      }),
    );
    assertEquals(result["ok"], false);
    const error = isRecord(result["error"]) ? result["error"] : {};
    // The key's declarations have no write (ADR-0626), so the type check refuses it before it runs.
    assertEquals(error["code"], "codemode.types", JSON.stringify(result));
    assertEquals(actor().seq, before);
    // The type check fails open, so the binding is the boundary: the same write, typed loosely so
    // that the type check lets it through, is refused when it is called, and the board is untouched.
    const loose = structuredOf(
      await call(session, "notorious_run", {
        script:
          `const api = notorious.board("${BOARD}") as unknown as { block: { move(input: unknown): Promise<unknown> } };
await api.block.move({ id: "a", x: 9, y: 9 });`,
      }),
    );
    assertEquals(loose["ok"], false);
    const looseError = isRecord(loose["error"]) ? loose["error"] : {};
    assertEquals(looseError["code"], "codemode.script", JSON.stringify(loose));
    assertEquals(actor().seq, before);
    // Reads still run.
    const read = structuredOf(
      await call(session, "notorious_run", {
        script:
          `const read = await notorious.board("${BOARD}").block.read({ ids: ["a"] }) as { blocks: unknown[] };
return read.blocks.length;`,
      }),
    );
    assertEquals(read["returned"], 1, JSON.stringify(read));
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: a refusal the script reads is written for a model", async () => {
  const { open, call, close } = setUp();
  try {
    const { session } = open("code");
    const result = structuredOf(
      await call(session, "notorious_run", {
        script: `try {
  await notorious.board("${BOARD}").block.move({ id: "nowhere", x: 1, y: 1 });
} catch (error) {
  const refused = error as { code: string; message: string };
  console.log(refused.code + " | " + refused.message);
}`,
      }),
    );
    const output = String(result["output"]);
    assert(output.startsWith("missing | "), JSON.stringify(result));
    assert(output.includes("block.read"), output);
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: search and describe show only what the key may call", async () => {
  const { open, call, close } = setUp();
  try {
    const reader = open("code", READER);
    const found = structuredOf(
      await call(reader.session, "notorious_api_search", { query: "move a block" }),
    );
    const hits = Array.isArray(found["hits"]) ? found["hits"] : [];
    assert(hits.every((hit) => isRecord(hit) && hit["effect"] === "read"), JSON.stringify(hits));
    const described = structuredOf(
      await call(reader.session, "notorious_api_describe", {
        names: ["board.block.move", "board.block.read", ...PROTOTYPE_WORDS],
      }),
    );
    const text = String(described["declarations"]);
    assert(text.includes("board.block.move: no command of that name is open to you"), text);
    assert(text.includes("notorious.board(boardId).block.read"), text);
    const invalid = await call(reader.session, "notorious_api_search", { query: "" });
    assertEquals(structuredOf(invalid)["code"], "invalid");
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: the API resources read only what the key may call", async () => {
  const { open, ask, close } = setUp();
  try {
    const { session } = open("code", READER);
    const listed = await ask(session, "resources/list", {});
    const uris = (Array.isArray(listed["resources"]) ? listed["resources"] : [])
      .flatMap((resource) => isRecord(resource) ? [String(resource["uri"])] : []);
    assert(
      uris.includes("notorious://api/index") && uris.includes("notorious://api/declarations"),
      JSON.stringify(listed),
    );
    const read = async (uri: string) => {
      const answer = await ask(session, "resources/read", { uri });
      const contents = Array.isArray(answer["contents"]) ? answer["contents"] : [];
      const first = contents[0];
      return isRecord(first) ? String(first["text"]) : String(answer["error"]);
    };
    const declarations = await read("notorious://api/declarations");
    assert(
      declarations.includes("interface BoardApi") && !/^\s*move\(input/m.test(declarations),
      declarations.slice(0, 300),
    );
    const one = await read("notorious://api/commands/board.block.read");
    assert(one.includes("block.read"), one);
    for (const name of ["../../../etc/passwd", "board.block.move", ...PROTOTYPE_WORDS]) {
      const answer = await read(`notorious://api/commands/${name}`);
      assert(answer.includes("no command of that name"), `${name}: ${answer}`);
    }
    // A key in tools mode has no API resources.
    const plain = open("tools", WRITER, "fedcba9876543210");
    const answer = await ask(plain.session, "resources/read", { uri: "notorious://api/index" });
    assert("error" in answer, JSON.stringify(answer));
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: a mode change moves a connected session at once and keeps it", async () => {
  const { gateway, open, tools, heard, close } = setUp();
  try {
    const { session } = open("tools", WRITER, "abcdef0123456789");
    assert((await tools(session)).includes("board_block_move"));
    assertEquals(gateway.setAgentMode("abcdef0123456789", "code"), 1);
    assertEquals(heard, ["notifications/tools/list_changed"]);
    assertEquals(await tools(session), [
      "notorious_run",
      "notorious_api_search",
      "notorious_api_describe",
      "board_export_files",
    ]);
    // The same mode again tells no one, and another agent's sessions are left as they are.
    assertEquals(gateway.setAgentMode("abcdef0123456789", "code"), 0);
    assertEquals(gateway.setAgentMode("0000000000000000", "tools"), 0);
    assertEquals(heard.length, 1);
    assertEquals(gateway.session(session.id), session);
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: a script past its size is refused before anything runs", async () => {
  const { open, call, close } = setUp();
  try {
    const { session } = open("code");
    const result = structuredOf(
      await call(session, "notorious_run", { script: "x".repeat(70_000) }),
    );
    assertEquals(result["code"], "invalid", JSON.stringify(result));
    assert(String(result["message"]).includes("at most 65536 characters"));
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: poc H4: a session runs one script at a time, the rest refused as a conflict", async () => {
  const { open, call, close } = setUp();
  try {
    const { session } = open("code");
    // The HTTP transport does not keep a session's requests in order, so four arrive at once.
    const runs = await Promise.all(
      Array.from({ length: 4 }, () =>
        call(session, "notorious_run", {
          script: "let i = 0; while (i < 5_000_000) i += 1; return i;",
        })),
    );
    const codes = runs.map((run) => structuredOf(run)["code"] ?? "ran");
    assertEquals(codes.filter((code) => code === "conflict").length, 3, codes.join(","));
    // Once the run has ended the session runs again.
    const again = await call(session, "notorious_run", { script: "return 1;" });
    assertEquals(structuredOf(again)["returned"], 1);
  } finally {
    await close();
  }
});

Deno.test("code mode gateway: gateways share one runner, closed by the last to let go", async () => {
  let made = 0;
  const runner = new CodeModeRunner(() => {
    made += 1;
    return new IsolateLoader({ spare: false });
  });
  const server = new CollaborationServer();
  const options = {
    boards: { list: () => [] },
    connect: inProcessConnect(server),
    codeMode: runner,
  };
  const first = new McpGateway(options);
  const second = new McpGateway(options);
  try {
    const loader = runner.loader();
    await first.closeAll();
    await first.closeAll();
    // The second gateway still holds the runner, so its loader is the same one.
    assertEquals(runner.loader(), loader);
    await second.closeAll();
    assert(runner.loader() !== loader);
    assertEquals(made, 2);
  } finally {
    await runner.close();
    server.close();
  }
});
