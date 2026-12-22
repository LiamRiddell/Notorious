/**
 * @module
 * Every command or namespace a Code Mode description or the preamble names as an example exists for
 * the session that reads it: a held feature must not leave an example that answers "No
 * command matches". The examples are read from the tool list as an agent reads it, and each is tried
 * the way an agent would try it, with `notorious_api_search` and `notorious_api_describe`.
 * Boundary: a read only key, whose catalog is smaller. Hostile: none; the texts are the app's own.
 */
import { assert, assertEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { ApiCatalog, preambleOf } from "@notorious/mcp-code-mode";
import { AgentSession, McpGateway } from "../module.ts";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

let nextId = 1;

/**
 * The result of one request to the gateway, or an empty object.
 */
async function ask(
  gateway: McpGateway,
  session: AgentSession,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method, params },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  return isRecord(result) ? result : {};
}

/**
 * A Code Mode session, writing or only reading.
 */
function setUp(readOnly: boolean) {
  const gateway = new McpGateway({ boards: { list: () => [] }, connect });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Planner" } } };
  const { session } = gateway.initialize(
    { scope: { readOnly, boards: "all" }, mcpMode: "code" },
    start,
  );
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

/**
 * Every text of the tool list an agent reads about the API: each tool's description and each
 * input field's description.
 */
async function toolTexts(gateway: McpGateway, session: AgentSession): Promise<string[]> {
  const result = await ask(gateway, session, "tools/list", {});
  const tools = Array.isArray(result["tools"]) ? result["tools"] : [];
  const texts: string[] = [];
  for (const tool of tools) {
    if (!isRecord(tool)) continue;
    if (typeof tool["description"] === "string") texts.push(tool["description"]);
    texts.push(JSON.stringify(tool["inputSchema"] ?? {}));
  }
  return texts;
}

/**
 * The commands (`board.block.read`) and namespaces (`board.block.*`) a text offers as examples: the
 * names in a `names: [..]` list, and those after "such as".
 */
function examplesIn(text: string): string[] {
  const pattern =
    /(?:names: \[\\?"|query: \\?"|such as \\?")((?:board|vault)\.[a-z_]+(?:\.[a-z_]+)*(?:\.\*)?)/g;
  return [...text.matchAll(pattern)].flatMap((found) => found[1] === undefined ? [] : [found[1]]);
}

for (const readOnly of [false, true]) {
  Deno.test(`code mode examples: every example in the descriptions exists (read only: ${readOnly})`, async () => {
    const { gateway, session } = setUp(readOnly);
    const texts = await toolTexts(gateway, session);
    const examples = new Set(texts.flatMap(examplesIn));
    assert(examples.size > 0, "the descriptions name at least one example");
    for (const example of examples) {
      const found = example.endsWith(".*")
        ? await ask(gateway, session, "tools/call", {
          name: "notorious_api_search",
          arguments: { query: example },
        })
        : await ask(gateway, session, "tools/call", {
          name: "notorious_api_describe",
          arguments: { names: [example] },
        });
      const text = JSON.stringify(found);
      assertEquals(text.includes("No command matches"), false, example);
      assertEquals(text.includes("is open to you"), false, `${example}: ${text}`);
      // A namespace lists the commands under it; a command is declared by its path from a board.
      if (example.endsWith(".*")) {
        assert(text.includes(example.replace(/\*$/, "")), `${example} lists nothing: ${text}`);
      } else {
        assert(text.includes("declarations") && text.length > 80, `${example} has no declaration`);
      }
    }
  });
}

Deno.test("code mode examples: the preamble's namespace example is one the catalog has", () => {
  const namespaces = [{ namespace: "board.block", count: 12 }, {
    namespace: "vault.search",
    count: 1,
  }];
  assert(preambleOf(13, namespaces).includes('query: "board.block.*"'));
  // A catalog with no board namespace shows the first one it has; an empty one shows none.
  assert(
    preambleOf(1, [{ namespace: "vault.search", count: 1 }]).includes('query: "vault.search.*"'),
  );
  assertEquals(preambleOf(0, []).includes("one namespace"), false);
  assert(!new ApiCatalog([]).preamble().includes("board.table"));
});
