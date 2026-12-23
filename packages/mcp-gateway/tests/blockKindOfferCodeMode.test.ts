/**
 * @module
 * Code Mode is offered only the block kinds this build can add (#3980), as the tool list is: in
 * the shipped build, which holds diagrams, tables and stamps back, the generated declarations, the
 * search results and the describe answer hold none of them, and a script that adds one anyway,
 * typed loosely so the type check does not stop it first, is refused by the registry in its
 * plain words. With the plugins on, the kinds are declared as before.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { AgentSession, CodeModeRunner, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board server that answers any request with an empty board.
 */
function boardServer(board: string) {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    const type = isRecord(raw) && typeof raw["type"] === "string" ? raw["type"] : "?";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      const state = new Uint8Array();
      server.send({ type: "subscribed", id, board, seq: 0, state, locks: [], presence: [] });
    } else {
      server.send({ type: "blocks", id, board, seq: 1, blocks: [], connectors: [] });
    }
  });
  return client;
}

/**
 * A Code Mode gateway and session on the shipped build's plugins (`shipped`), or on a build with
 * every plugin on and the unreleased ones open.
 */
function setUp(shipped: boolean) {
  const host = shipped
    ? new PluginHost()
    : new PluginHost({ everyPluginOn: true, openUnreleased: true });
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => boardServer(board),
    vault: () => Promise.resolve({}),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize(
    { scope: { readOnly: false, boards: "all" }, mcpMode: "code" },
    start,
  );
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

let nextId = 10;

/**
 * Calls a tool and answers what the call said, as text.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) && Array.isArray(result["content"]) ? result["content"] : [];
  // The text a reader of the answer sees, and the structured answer beside it, unescaped.
  const texts = content.map((part) => isRecord(part) ? String(part["text"]) : "");
  return [...texts, JSON.stringify(isRecord(result) ? result["structuredContent"] : null)].join(
    "\n",
  );
}

/**
 * The text of a resource the session is offered.
 */
async function resource(gateway: McpGateway, session: AgentSession, uri: string): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "resources/read", params: { uri } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const contents = isRecord(result) && Array.isArray(result["contents"]) ? result["contents"] : [];
  const first = contents[0];
  return isRecord(first) && typeof first["text"] === "string" ? first["text"] : "";
}

/**
 * The declarations without the lists of kinds a read answers with: a board may hold blocks of a
 * kind that is off here (a later version's, or a plugin turned off since), so what a script reads
 * or filters by still names every kind. The kinds a script may add are what is checked.
 */
function withoutReadKinds(declarations: string): string {
  return declarations.replace(/^type Kind\d+ = .*$/gm, "");
}

/**
 * What a reader of the text finds of the kinds a shipped build has off.
 */
function offKindsIn(text: string): string[] {
  return ['"mermaid"', '"table"', '"stamp"', "kind mermaid", "A table may"].filter((word) =>
    text.includes(word)
  );
}

Deno.test("shipped, the declarations hold none of the kinds that are off, and still the kinds that are on", async () => {
  const { gateway, session } = setUp(true);
  const declarations = withoutReadKinds(
    await resource(gateway, session, "notorious://api/declarations"),
  );
  assertStringIncludes(declarations, "board.block.add");
  assertStringIncludes(declarations, '"sticky"');
  assertFalse(declarations.includes('"mermaid"'));
  assertFalse(declarations.includes('"table"'));
  assertFalse(declarations.includes('"stamp"'));
  assertFalse(declarations.includes("A Mermaid diagram (kind mermaid)"));
  assertFalse(declarations.includes("A table may take"));
  await gateway.closeAll();
});

Deno.test("shipped, the search and the describe answers about adding a block hold none of the kinds that are off", async () => {
  const { gateway, session } = setUp(true);
  const found = await call(gateway, session, "notorious_api_search", { query: "board.block.add" });
  assertStringIncludes(found, "board.block.add");
  assertFalse(found.includes("kind mermaid"), found);
  assertFalse(found.includes('"stamp"'), found);
  const described = await call(gateway, session, "notorious_api_describe", {
    names: ["board.block.add"],
  });
  assertStringIncludes(described, "sticky");
  assertEquals(offKindsIn(described), []);
  // A search for the kind itself finds no command that adds it, since none is on.
  const asked = await call(gateway, session, "notorious_api_search", { query: "mermaid diagram" });
  assertFalse(/kind mermaid/i.test(asked), asked);
  await gateway.closeAll();
});

Deno.test("shipped, a script that adds an off kind, typed loosely, is refused in the plain words", async () => {
  const { gateway, session } = setUp(true);
  const said = await call(gateway, session, "notorious_run", {
    script:
      `const b = notorious.board("${BOARD}") as unknown as { block: { add(input: unknown): Promise<unknown> } };
try { await b.block.add({ block: { id: "m1", kind: "mermaid", x: 0, y: 0, w: 480, h: 320, text: "flowchart LR\\n a --> b" } }); return "ran"; } catch (error) { return (error as Error).message; }`,
  });
  assertStringIncludes(said, "need the diagrams plugin, which is off in this build");
  await gateway.closeAll();
});

Deno.test("with every plugin on, the declarations declare every kind as before", async () => {
  const { gateway, session } = setUp(false);
  const declarations = await resource(gateway, session, "notorious://api/declarations");
  for (const kind of ['"mermaid"', '"table"', '"stamp"']) {
    assertStringIncludes(declarations, kind);
  }
  assertStringIncludes(declarations, "A Mermaid diagram (kind mermaid)");
  await gateway.closeAll();
});

Deno.test("turning a plugin off changes what the API offers, and turning it on gives it back", async () => {
  // A gateway on a host the test can turn plugins on and off in, as the settings do.
  const host = new PluginHost({ everyPluginOn: true, openUnreleased: true });
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => boardServer(board),
    codeMode: new CodeModeRunner(() => new IsolateLoader({ spare: false })),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize(
    { scope: { readOnly: false, boards: "all" }, mcpMode: "code" },
    start,
  );
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  // The API is kept by the commands it holds and the kinds that are off, so each change is seen.
  const before = withoutReadKinds(
    await resource(gateway, session, "notorious://api/declarations"),
  );
  assertStringIncludes(before, '"stamp"');
  host.set("stamps", false);
  const off = withoutReadKinds(await resource(gateway, session, "notorious://api/declarations"));
  assertFalse(off.includes('"stamp"'));
  host.set("stamps", true);
  const back = withoutReadKinds(await resource(gateway, session, "notorious://api/declarations"));
  assertStringIncludes(back, '"stamp"');
  await gateway.closeAll();
});

Deno.test("shipped, a script that adds an off kind with the types it was given is stopped by the check, naming the kind", async () => {
  const { gateway, session } = setUp(true);
  const said = await call(gateway, session, "notorious_run", {
    script:
      `await notorious.board("${BOARD}").block.add({ block: { id: "m1", kind: "mermaid", x: 0, y: 0, w: 480, h: 320 } }); return "ran";`,
  });
  assertFalse(said.includes('"ran"'), said);
  assertStringIncludes(said, "mermaid");
  await gateway.closeAll();
});
