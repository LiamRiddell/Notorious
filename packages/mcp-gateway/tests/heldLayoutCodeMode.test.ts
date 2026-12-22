/**
 * @module
 * Code Mode while the Layout feature is held back (ADR-0421, #1787): `board.layout.grid` and
 * `board.layout.tree` call the held `board.block.layout`, so the declarations and the preamble do
 * not offer them, and a script that calls them anyway is refused in the held feature's words
 * (`feature.unreleased`), not told the command never existed. `board.layout.stack` is moves and
 * stays. Opened again, the declarations and the preamble offer both. Hostile: look-alike and
 * prototype names are told as unknown, never as held.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import {
  type CommandPlugin,
  createPluginRegistry,
  joinPluginCommands,
  object,
} from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { IsolateLoader } from "@notorious/mcp-code-mode";
import { AgentSession, CodeModeRunner, McpGateway } from "../module.ts";
import { callRouted } from "../src/tools.ts";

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
 * The arranging plugin's Layout command as its package would hand it in, a stand-in with the real
 * name: the held feature keeps it out of the registry, open it is there.
 */
const ARRANGING: CommandPlugin = Object.freeze({
  plugin: "arranging",
  commands: [{
    kind: "edit" as const,
    name: "board.block.layout",
    title: "Layout",
    description: "Lays blocks out.",
    effect: "write" as const,
    input: object({}),
    plan: () => [],
  }],
});

/**
 * A Code Mode gateway and session on a host that holds the Layout feature back, or not.
 */
function setUp(held: boolean) {
  const host = new PluginHost({ everyPluginOn: true });
  host.replaceHeldFeatures(held ? ["arranging.layout"] : []);
  const registry = createPluginRegistry(host);
  joinPluginCommands(host, registry, [ARRANGING]);
  const gateway = new McpGateway({
    registry,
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
 * The description of the tool named `name`, as `tools/list` gives it.
 */
async function toolDescription(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/list", params: {} },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const tools = isRecord(result) && Array.isArray(result["tools"]) ? result["tools"] : [];
  const found = tools.find((tool) => isRecord(tool) && tool["name"] === name);
  return isRecord(found) && typeof found["description"] === "string" ? found["description"] : "";
}

/**
 * The description of `notorious_run`, which is the preamble.
 */
function runToolDescription(gateway: McpGateway, session: AgentSession): Promise<string> {
  return toolDescription(gateway, session, "notorious_run");
}

/**
 * Runs `script` as one `notorious_run` and answers everything the call said, as text.
 */
async function run(gateway: McpGateway, session: AgentSession, script: string): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: nextId++,
      method: "tools/call",
      params: { name: "notorious_run", arguments: { script } },
    },
  });
  return JSON.stringify(response);
}

/**
 * A script that calls `call` on a board and returns the refusal it threw.
 */
function refusing(call: string): string {
  // Typed loosely on purpose: a held command is not declared, and this test is about the refusal when
  // it is called anyway, not about the type check that would stop it first.
  return `const b = notorious.board("${BOARD}") as unknown as { layout: Record<string, (items: string[]) => Promise<unknown>> };
try { await b.layout.${call}; return "ran"; } catch (error) { return (error as Error).message; }`;
}

Deno.test("held, declarations and preamble offer stack only; open, all three", async () => {
  for (const held of [true, false]) {
    const { gateway, session } = setUp(held);
    const declarations = await resource(gateway, session, "notorious://api/declarations");
    assertStringIncludes(declarations, "readonly layout: {");
    assertStringIncludes(declarations, "stack(");
    assertEquals(declarations.includes("grid(items"), !held, `grid declared, held ${held}`);
    assertEquals(declarations.includes("tree("), !held, `tree declared, held ${held}`);
    const preamble = await runToolDescription(gateway, session);
    assert(preamble.length > 0, "the preamble was read");
    assertEquals(preamble.includes("board.layout.grid"), !held, `preamble, held ${held}`);
    await gateway.closeAll();
  }
});

Deno.test("the describe tool and the preamble both name what the sandbox's language lacks", async () => {
  const { gateway, session } = setUp(false);
  const describing = await toolDescription(gateway, session, "notorious_api_describe");
  const preamble = await runToolDescription(gateway, session);
  for (const lacking of ["Object.groupBy", "Object.getOwnPropertyDescriptors", "toLocaleString"]) {
    assertStringIncludes(describing, lacking);
    assertStringIncludes(preamble, lacking);
  }
  // What is there is said too, so an agent does not give up Object.hasOwn.
  assertStringIncludes(describing, "Object.hasOwn is there");
  await gateway.closeAll();
});

Deno.test("held, layout.grid and layout.tree are refused as held, layout.stack runs", async () => {
  const { gateway, session } = setUp(true);
  for (const call of ['grid(["a", "b"])', 'tree(["a", "b"])']) {
    const said = await run(gateway, session, refusing(call));
    assertStringIncludes(said, "held back until a later release (feature.unreleased)");
    assertStringIncludes(said, "board.block.layout");
  }
  const stacked = await run(gateway, session, refusing('stack(["a"])'));
  assertFalse(stacked.includes("feature.unreleased"), "stack is not held");
  await gateway.closeAll();
});

Deno.test("open, a script's layout.grid is never told it is held back", async () => {
  const { gateway, session } = setUp(false);
  const said = await run(gateway, session, refusing('grid(["a", "b"])'));
  assertFalse(said.includes("feature.unreleased"), said.slice(0, 200));
  await gateway.closeAll();
});

Deno.test("hostile: a look-alike or prototype name is told as unknown, never as held", async () => {
  const host = new PluginHost({ everyPluginOn: true });
  host.replaceHeldFeatures(["arranging.layout"]);
  const registry = createPluginRegistry(host);
  joinPluginCommands(host, registry, [ARRANGING]);
  const context = { registry, boards: { list: () => [] }, window: undefined, vault: undefined };
  const gateway = new McpGateway({
    registry,
    boards: context.boards,
    connect: (board) => boardServer(board),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const route = { board: (_board: string, message: never) => message, command: () => null };
  const said = async (name: string): Promise<string> =>
    (await callRouted(context, session, name, { board: BOARD }, route)).content
      .map((part) => part.text).join(" ");
  // The held command is told as held, by its name and by its tool's name.
  assertStringIncludes(await said("board.block.layout"), "feature.unreleased");
  assertStringIncludes(await said("board_block_layout"), "feature.unreleased");
  // Look-alikes and prototype names are told as no command, in the ordinary words.
  for (const name of ["board.block.layout ", "Board.Block.Layout", "__proto__", "constructor"]) {
    const text = await said(name);
    assertFalse(text.includes("feature.unreleased"), `${name} is not held`);
    assertStringIncludes(text, "no command named");
  }
  await gateway.closeAll();
});
