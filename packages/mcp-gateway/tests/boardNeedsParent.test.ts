/**
 * @module
 * The MCP tool `vault_board_create` requires a parent project (ADR-0186, #619): its input
 * schema lists `parent` as required, its description says so, and a call without one, or with a
 * hostile one, is refused as `invalid` before the vault runner is asked.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { McpGateway } from "../module.ts";

const VAULT = "01JB8Q00000000000000000VLT";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A gateway whose vault runner counts the commands it is asked to run, and a session on it with
 * the whole vault in scope.
 */
function setUp() {
  const ran: string[] = [];
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect: () => {
      throw new Error("no board");
    },
    vault: (command) => {
      ran.push(command);
      return Promise.resolve({ ok: true });
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const scope = { readOnly: false, boards: "all", vault: VAULT } as const;
  const { session } = gateway.initialize({ scope }, start);
  assert(session !== undefined && "scope" in session);
  return { gateway, session, ran };
}

/**
 * Sends a request and answers its result.
 */
async function request(
  { gateway, session }: ReturnType<typeof setUp>,
  method: string,
  params: Readonly<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: Math.floor(Math.random() * 1e9), method, params },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  return isRecord(result) ? result : {};
}

Deno.test("vault_board_create: the schema requires parent and the description says why", async () => {
  const kit = setUp();
  const tools = (await request(kit, "tools/list", {}))["tools"];
  assert(Array.isArray(tools));
  const tool = tools.filter(isRecord).find((offered) => offered["name"] === "vault_board_create");
  assert(tool !== undefined, "the tool is offered");
  const schema = tool["inputSchema"];
  assert(isRecord(schema));
  const required = schema["required"];
  assert(Array.isArray(required) && required.includes("parent") && required.includes("name"));
  assertStringIncludes(String(tool["description"]), "parent");
  assertStringIncludes(String(tool["description"]), "refused");
  assert(!String(tool["description"]).includes("at the top of the vault"));
});

Deno.test("vault_board_create: no parent, or a hostile one, is refused before the vault is asked", async () => {
  const kit = setUp();
  const hostile: unknown[] = [undefined, null, "", " ", "../x", "<script>", 7, {}, [], "1@1\n"];
  for (const word of PROTOTYPE_WORDS) hostile.push(word);
  await expectPrototypeUntouched(async () => {
    for (const parent of hostile) {
      const arguments_ = parent === undefined ? { name: "Loose" } : { name: "Loose", parent };
      const result = await request(kit, "tools/call", {
        name: "vault_board_create",
        arguments: arguments_,
      });
      assertEquals(result["isError"], true, `parent ${JSON.stringify(parent)}`);
      const structured = result["structuredContent"];
      assert(isRecord(structured) && structured["code"] === "invalid");
    }
  });
  assertEquals(kit.ran, [], "no refused call reached the vault");
  // A project id is taken to the vault.
  const taken = await request(kit, "tools/call", {
    name: "vault_board_create",
    arguments: { name: "Plan", parent: "12@345" },
  });
  assertEquals(taken["isError"], undefined);
  assertEquals(kit.ran, ["vault.board.create"]);
});
