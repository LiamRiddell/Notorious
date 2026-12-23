/**
 * @module
 * An agent is offered only the kinds of block this build can add (#3980): with the diagrams and
 * tables plugins off, the description and the schema of `board_block_add` name neither a Mermaid
 * diagram nor a table, and with them on they are listed as before. The refusal of an add of an
 * off kind stays as the check; the offer only stops the choice that would be refused.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  blockAddDescription,
  createPluginRegistry,
  EDIT_COMMANDS,
  offeredWithout,
  unavailableKinds,
} from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The record at `key` of `value`, or an empty one.
 */
function child(value: unknown, key: string): Record<string, unknown> {
  const found = isRecord(value) ? value[key] : undefined;
  return isRecord(found) ? found : {};
}

/**
 * What an agent reads of `board_block_add` once `plugins` are turned off in a build with every
 * plugin on, or in the shipped build (`shipped`): its description, the kinds its schema lists, and the fields of its block.
 */
async function offerWith(plugins: readonly string[], shipped = false) {
  // A shipped build holds the unreleased plugins (stamps, tables, diagrams) off; a development
  // build opens them, so each is turned off by a choice here.
  const host = shipped
    ? new PluginHost()
    : new PluginHost({ everyPluginOn: true, openUnreleased: true });
  for (const plugin of plugins) host.set(plugin, false);
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: () => inProcessPair()[1],
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  const answer = await gateway.handle(session, {
    kind: "request",
    request: { id: 2, method: "tools/list", params: {} },
  });
  await gateway.closeAll();
  const result = answer !== null && "result" in answer ? answer.result : undefined;
  const tools = isRecord(result) && Array.isArray(result["tools"]) ? result["tools"] : [];
  const tool = tools.find((candidate) =>
    isRecord(candidate) && candidate["name"] === "board_block_add"
  );
  const block = child(child(child(tool, "inputSchema"), "properties"), "block");
  const fields = child(block, "properties");
  const kinds = child(fields, "kind")["enum"];
  return {
    description: isRecord(tool) ? String(tool["description"]) : "",
    kinds: Array.isArray(kinds) ? kinds.map(String) : [],
    fields: Object.keys(fields),
    all: JSON.stringify(tool),
  };
}

Deno.test("in the shipped build, which holds diagrams, tables and stamps back, board_block_add offers none of them", async () => {
  const offer = await offerWith([], true);
  for (const kind of ["mermaid", "table", "stamp"]) assertFalse(offer.kinds.includes(kind), kind);
  assert(offer.kinds.includes("note"));
  assert(offer.kinds.includes("sticky"));
  assertFalse(/mermaid|table|stamp/i.test(offer.description), offer.description);
});

Deno.test("with the diagrams and tables plugins off, board_block_add offers neither a Mermaid diagram nor a table", async () => {
  const offer = await offerWith(["diagrams", "tables"]);
  assertFalse(offer.kinds.includes("mermaid"));
  assertFalse(offer.kinds.includes("table"));
  assert(offer.kinds.includes("note"));
  assertFalse(offer.fields.includes("table"));
  assertFalse(/mermaid|table/i.test(offer.description), offer.description);
});

Deno.test("with only the diagrams plugin off, the table stays offered and the diagram is left out", async () => {
  const offer = await offerWith(["diagrams"]);
  assertFalse(offer.kinds.includes("mermaid"));
  assert(offer.kinds.includes("table"));
  assert(offer.fields.includes("table"));
  assertFalse(/mermaid/i.test(offer.description), offer.description);
  assertStringIncludes(offer.description, "A table may take");
});

Deno.test("with every plugin on, board_block_add lists every kind as it always did", async () => {
  const offer = await offerWith([]);
  assert(offer.kinds.includes("mermaid"));
  assert(offer.kinds.includes("table"));
  assert(offer.fields.includes("table"));
  assertEquals(offer.description, blockAddDescription());
  assertStringIncludes(offer.description, "A Mermaid diagram (kind mermaid)");
});

Deno.test("the kinds a registry cannot add are those whose plugin is off, and none in a build with all on", () => {
  const on = createPluginRegistry(new PluginHost({ everyPluginOn: true, openUnreleased: true }));
  assertEquals([...unavailableKinds(on)], []);
  const host = new PluginHost({ everyPluginOn: true, openUnreleased: true });
  host.set("tables", false);
  assertEquals([...unavailableKinds(createPluginRegistry(host))], ["table"]);
});

Deno.test("offering a command leaves the registry's own description and schema as they were", () => {
  const add = EDIT_COMMANDS.find((command) => command.name === "board.block.add");
  assert(add !== undefined);
  const before = JSON.stringify(add.input.json);
  const offer = offeredWithout(add, new Set(["mermaid", "table"]));
  assertEquals(JSON.stringify(add.input.json), before);
  assertEquals(add.description, blockAddDescription());
  assert(offer.description !== add.description);
  assert(JSON.stringify(offer.input) !== before);
});

Deno.test("a command that adds nothing is offered as it is, whatever is left out", () => {
  const other = EDIT_COMMANDS.find((command) => command.name !== "board.block.add");
  assert(other !== undefined);
  const offer = offeredWithout(other, new Set(["mermaid", "table"]));
  assertEquals(offer.description, other.description);
  assertEquals(offer.input, other.input.json);
});

Deno.test("prototype words and unknown names left out change nothing and throw nothing", () => {
  const add = EDIT_COMMANDS.find((command) => command.name === "board.block.add");
  assert(add !== undefined);
  const odd = new Set([...PROTOTYPE_WORDS, "", "x".repeat(10_000), "<script>"]);
  const offer = offeredWithout(add, odd);
  assertEquals(JSON.stringify(offer.input), JSON.stringify(add.input.json));
  assertEquals(offer.description, blockAddDescription());
  assertFalse(Object.hasOwn(Object.prototype, "polluted"));
});
