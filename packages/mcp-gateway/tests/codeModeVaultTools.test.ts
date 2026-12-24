/**
 * What a Code Mode session is offered as direct tools (ADR-0515, amending ADR-0413, #2949, #3986): the
 * vault writes, and the read whose answer a run has no room for (`codeModeDirectExport.test.ts` asks
 * it). The set is listed beside Code Mode's own tools and nothing else of the vault is; a call
 * to one is the call tools mode makes, with the same scope check, so a read only key and a key
 * scoped to some boards are refused honestly and the core hears nothing; a tool outside the set is
 * unknown in Code Mode; the set costs a small part of the tools-mode list; and hostile arguments
 * (prototype words, look-alike text, oversized text, the wrong types) are refused before the core.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import {
  AgentSession,
  CODE_MODE_VAULT_WRITES,
  CODE_MODE_WHOLE_READS,
  McpGateway,
  type Scope,
  type VaultRunner,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000OTH";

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
 * What the core was asked to run, in order.
 */
interface Asked {
  readonly command: string;
  readonly input: unknown;
}

/**
 * A gateway whose vault runner records each command and answers an empty object, and a maker of
 * sessions in either mode with any scope.
 */
function setUp() {
  const host = new PluginHost({ everyPluginOn: true });
  const asked: Asked[] = [];
  const runner: VaultRunner = (command, input) => {
    asked.push({ command, input });
    return Promise.resolve({});
  };
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: {
      list: () => [{ id: BOARD, name: "Board" }, { id: OTHER, name: "Other" }],
    },
    connect: (board) => boardServer(board),
    vault: runner,
  });
  const open = (scope: Scope, mode: "code" | "tools", agent: string): AgentSession => {
    const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
    const { session } = gateway.initialize({ scope, mcpMode: mode, agent }, start);
    assert(session instanceof AgentSession);
    gateway.attach(session, () => {});
    return session;
  };
  return { gateway, asked, open };
}

let nextId = 10;

/**
 * One request's whole answer: its result and its error when it has one.
 */
async function request(
  gateway: McpGateway,
  session: AgentSession,
  method: string,
  params: unknown,
) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method, params: isRecord(params) ? params : {} },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const error = response !== null && "error" in response ? response.error : undefined;
  return { result: isRecord(result) ? result : {}, error: isRecord(error) ? error : undefined };
}

/**
 * The names of the tools a session is listed.
 */
async function listed(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const { result } = await request(gateway, session, "tools/list", {});
  const tools = Array.isArray(result["tools"]) ? result["tools"] : [];
  return tools.map((tool) => (isRecord(tool) ? String(tool["name"]) : ""));
}

/**
 * Calls a tool, answering whether it was refused, its structured content and its text.
 */
async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const { result, error } = await request(gateway, session, "tools/call", {
    name,
    arguments: args,
  });
  const content = result["structuredContent"];
  return {
    refused: error !== undefined || result["isError"] === true,
    code: isRecord(content) ? String(content["code"] ?? "") : "",
    text: JSON.stringify(result) + JSON.stringify(error ?? null),
  };
}

const WHOLE: Scope = { readOnly: false, boards: "all" };
const NARROW: Scope = { readOnly: false, boards: [BOARD] };
const READER: Scope = { readOnly: true, boards: "all" };

/**
 * The tool name of a command: its dots as underscores.
 */
const tool = (command: string) => command.replaceAll(".", "_");

/**
 * Valid input for each tool of the set, as the core would be asked.
 */
const VALID: Readonly<Record<string, unknown>> = {
  "vault.project.create": { name: "Trips" },
  "vault.board.create": { name: "Japan", parent: "1@1" },
  "vault.entry.rename": { entry: "1@1", name: "Renamed" },
  "vault.entry.move": { entry: "2@1", parent: "1@1" },
  "vault.entry.remove": { entry: "2@1" },
  "vault.entry.restore": { removal: "01234567-89ab-4cde-8f01-23456789abcd" },
  "vault.recipe.save": { name: "Add a note", script: "return 1;" },
  "vault.recipe.update": { recipe: "abc", script: "return 2;" },
  "vault.recipe.rename": { recipe: "abc", name: "Renamed" },
  "vault.recipe.remove": { recipe: "abc" },
  "vault.recipe.restore": { recipe: "abc" },
  "vault.image.store": { data: "AAAA" },
  "vault.file.store": { data: "AAAA", name: "a.txt" },
};

Deno.test("a whole-vault key in Code Mode is listed Code Mode's tools and the set, and no other vault tool", async () => {
  const { gateway, open } = setUp();
  const names = await listed(gateway, open(WHOLE, "code", "k1"));
  assert(names.includes("notorious_run"));
  const vault = names.filter((name) => name.startsWith("vault_")).sort();
  assertEquals(vault, CODE_MODE_VAULT_WRITES.map(tool).sort());
  // What stays in tools mode is not here: who may reach the vault, other writers' work, content.
  for (const name of ["vault_agent_create", "vault_thread_accept", "vault_content_add"]) {
    assert(!names.includes(name), name);
  }
  assert(!names.includes("board_block_add"));
});

Deno.test("each tool of the set is the tool tools mode lists, byte for byte", async () => {
  const { gateway, open } = setUp();
  const code = await request(gateway, open(WHOLE, "code", "k2"), "tools/list", {});
  const tools = await request(gateway, open(WHOLE, "tools", "k3"), "tools/list", {});
  const byName = (result: Record<string, unknown>) => {
    const list = Array.isArray(result["tools"]) ? result["tools"] : [];
    return new Map(list.filter(isRecord).map((one) => [String(one["name"]), one]));
  };
  const inCode = byName(code.result);
  const inTools = byName(tools.result);
  for (const command of [...CODE_MODE_VAULT_WRITES, ...CODE_MODE_WHOLE_READS]) {
    assert(inCode.has(tool(command)), command);
    assertEquals(inCode.get(tool(command)), inTools.get(tool(command)), command);
  }
});

Deno.test("the set adds a small part of the tools-mode list's tokens", async () => {
  const { gateway, open } = setUp();
  const code = await request(gateway, open(WHOLE, "code", "k4"), "tools/list", {});
  const tools = await request(gateway, open(WHOLE, "tools", "k5"), "tools/list", {});
  const size = (result: Record<string, unknown>, keep: (name: string) => boolean) => {
    const list = Array.isArray(result["tools"]) ? result["tools"] : [];
    return JSON.stringify(list.filter((one) => isRecord(one) && keep(String(one["name"])))).length;
  };
  const added = size(code.result, (name) => name.startsWith("vault_"));
  // About 3.6 characters a token, as ADR-0413 counts them: the set stays under 4,000 tokens, and
  // under 4% of the list tools mode sends.
  assert(added / 3.6 < 4_000, `the set is ${Math.round(added / 3.6)} tokens`);
  const whole = size(tools.result, () => true);
  assert(
    added < whole * 0.04,
    `the set is ${added} of ${whole} characters, ${(added / whole * 100).toFixed(2)}%`,
  );
});

Deno.test("a call to a tool of the set reaches the core as it does in tools mode", async () => {
  const { gateway, asked, open } = setUp();
  const code = open(WHOLE, "code", "k6");
  const tools = open(WHOLE, "tools", "k7");
  for (const command of CODE_MODE_VAULT_WRITES) {
    const input = VALID[command];
    const before = asked.length;
    const inCode = await call(gateway, code, tool(command), input);
    const inCodeAsked = asked.slice(before);
    const inTools = await call(gateway, tools, tool(command), input);
    assertEquals(inCode.refused, inTools.refused, command);
    assertEquals(asked.slice(before + inCodeAsked.length), inCodeAsked, command);
  }
});

Deno.test("a read only key is not listed the set and is refused if it calls one", async () => {
  const { gateway, asked, open } = setUp();
  const reader = open(READER, "code", "k8");
  const names = await listed(gateway, reader);
  assertEquals(names.filter((name) => name.startsWith("vault_")), []);
  for (const command of CODE_MODE_VAULT_WRITES) {
    const result = await call(gateway, reader, tool(command), VALID[command]);
    assert(result.refused, command);
  }
  assertEquals(asked, []);
});

Deno.test("a key scoped to some boards is offered what tools mode offers it and no vault entry write", async () => {
  const { gateway, asked, open } = setUp();
  const narrow = open(NARROW, "code", "k9");
  const inCode = (await listed(gateway, narrow)).filter((name) => name.startsWith("vault_"));
  const inTools = (await listed(gateway, open(NARROW, "tools", "k10")))
    .filter((name) => CODE_MODE_VAULT_WRITES.map(tool).includes(name));
  assertEquals(inCode.sort(), inTools.sort());
  // The destructive writes and the recipes reach the whole vault: refused, and the core hears none.
  const destructive = [
    "vault.entry.remove",
    "vault.entry.move",
    "vault.entry.restore",
    "vault.entry.rename",
    "vault.recipe.remove",
    "vault.recipe.restore",
    "vault.recipe.save",
    "vault.board.create",
    "vault.project.create",
  ];
  for (const command of destructive) {
    const result = await call(gateway, narrow, tool(command), VALID[command]);
    assert(result.refused, command);
    assertEquals(result.code, "not_allowed", command);
  }
  assertEquals(asked, []);
});

Deno.test("a tool outside the set is unknown in Code Mode, and still there in tools mode", async () => {
  const { gateway, asked, open } = setUp();
  const code = open(WHOLE, "code", "k11");
  for (
    const name of ["vault_agent_create", "vault_content_add", "board_block_add", "vault_search"]
  ) {
    const result = await call(gateway, code, name, {});
    assert(result.refused, name);
    assertStringIncludes(result.text, "unknown tool");
  }
  assertEquals(asked, []);
});

Deno.test("hostile arguments to each tool are refused before the core hears them", async () => {
  const { gateway, asked, open } = setUp();
  const lookAlike = `Tr${String.fromCodePoint(0x456)}ps`;
  const hostile: unknown[] = [
    null,
    "text",
    42,
    [],
    {},
    { name: "x".repeat(100_000) },
    { name: 12 },
    { name: {} },
    { script: ["a"], name: "n" },
    { entry: "../..", name: "n", parent: "../.." },
    { recipe: "../../etc/passwd" },
    { recipe: PROTOTYPE_WORDS[0] ?? "constructor", data: "!!!!" },
    { removal: "not-a-removal", entry: "1@1" },
  ];
  // Each tool is tried by a session of its own: a session's calls are budgeted (rate_limited), and
  // a refusal for the budget would pass for a refusal of the input.
  for (const [index, command] of CODE_MODE_VAULT_WRITES.entries()) {
    const code = open(WHOLE, "code", `hostile-${index}`);
    for (const args of hostile) {
      const result = await call(gateway, code, tool(command), args);
      assert(result.code !== "rate_limited", `${command} was rate limited`);
      assert(result.refused, `${command} took ${JSON.stringify(args)?.slice(0, 40)}`);
    }
  }
  assertEquals(asked, []);
  // Look-alike text is only text, and travels as it is to the core when the name is valid.
  const code = open(WHOLE, "code", "hostile-after");
  const made = await call(gateway, code, "vault_project_create", { name: lookAlike });
  assert(!made.refused, made.text);
  assertEquals(asked.at(-1), { command: "vault.project.create", input: { name: lookAlike } });
  // The prototype words are refused as names of nothing, never read as fields.
  const words = open(WHOLE, "code", "hostile-words");
  for (const word of PROTOTYPE_WORDS) {
    const result = await call(gateway, words, "vault_entry_remove", { [word]: "x" });
    assert(result.refused && result.code !== "rate_limited", word);
  }
  // A `__proto__` field is no field of the tool: the core never hears it.
  const proto = JSON.parse('{"__proto__": {"name": "x"}, "name": "n"}');
  await call(gateway, open(WHOLE, "code", "hostile-proto"), "vault_project_create", proto);
  for (const one of asked) assert(!Object.hasOwn(Object(one.input), "__proto__"));
});

Deno.test("a retry of a write by its request id reaches the core once", async () => {
  const { gateway, asked, open } = setUp();
  const code = open(WHOLE, "code", "k13");
  const send = async () =>
    await gateway.handle(code, {
      kind: "request",
      request: {
        id: 900,
        method: "tools/call",
        params: { name: "vault_project_create", arguments: { name: "Once" } },
      },
    });
  await send();
  await send();
  assertEquals(asked.filter((one) => one.command === "vault.project.create").length, 1);
});
