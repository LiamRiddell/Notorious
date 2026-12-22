/**
 * @module
 * What a Code Mode key that only reads can learn of the commands it may not call (security review
 * L3): a write command is as missing to it as a name that does not exist, in the same words, so
 * the answer never tells which write commands or plugins are there. A key that may write still
 * gets a write's own refusals. And the cached API follows its registry (L6): a plugin updated with
 * the same command names but another input gets the new declarations, not the old.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, type EditCommand, object, text } from "@notorious/commands";
import { AgentSession, McpGateway, type Scope } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A gateway with `registry` and a session in Code Mode with `scope`.
 */
function setUp(scope: Scope, registry = createRegistry()) {
  const gateway = new McpGateway({
    registry,
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => {
      throw new Error("no board connections in these tests");
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Rae" } } };
  const { session } = gateway.initialize({ scope, mcpMode: "code" }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, registry };
}

Deno.test("read only key: a write command and a name that does not exist are refused in the same words", async () => {
  const { gateway, session } = setUp({ readOnly: true, boards: "all" });
  const transaction = gateway.runTransaction(session);
  const asked = async (name: string) => {
    const answer = await transaction.bindings(name, { board: BOARD, id: "a", x: 1, y: 1 });
    assert(!answer.ok, name);
    return answer.error;
  };
  // Real write commands, a vault write, and names that are not commands.
  const writes = ["board.block.move", "board.block.add", "board.block.remove", "vault.board.make"];
  const unknown = ["board.block.nothing", "board.nothing.move", "vault.nothing.make"];
  for (const name of [...writes, ...unknown, ...PROTOTYPE_WORDS.map((word) => `board.${word}`)]) {
    const error = await asked(name);
    assertEquals(error.code, "missing", name);
    assert(!/only read|not_allowed|may not/.test(error.message), `${name}: ${error.message}`);
  }
  await transaction.drop();
  await gateway.closeAll();
});

Deno.test("read only key: a key that may write is still told a write's own refusals", async () => {
  const { gateway, session } = setUp({ readOnly: false, boards: [] });
  const transaction = gateway.runTransaction(session);
  // The key reaches no board: the command exists for it, and its board is refused as it always was.
  const input = { board: BOARD, id: "a", x: 1, y: 1 };
  const answer = await transaction.bindings("board.block.move", input);
  assert(!answer.ok);
  assert(answer.error.code !== "missing", answer.error.message);
  await transaction.drop();
  await gateway.closeAll();
});

/**
 * A write command named `board.demo.set` that takes one text field called `field`.
 */
function demo(field: string): EditCommand {
  return {
    kind: "edit",
    name: "board.demo.set",
    title: "Set",
    description: "Sets.",
    effect: "write",
    input: object({ [field]: text({ max: 10 }) }),
    plan: () => [],
  };
}

/**
 * The declaration file a session reads.
 */
async function declarationsOf(gateway: McpGateway, session: AgentSession): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: 5, method: "resources/read", params: { uri: "notorious://api/declarations" } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const contents = typeof result === "object" && result !== null
    ? Reflect.get(result, "contents")
    : undefined;
  const first = Array.isArray(contents) ? contents[0] : undefined;
  return typeof first === "object" && first !== null ? String(Reflect.get(first, "text")) : "";
}

Deno.test("api cache: a plugin updated with the same command names serves its new declarations", async () => {
  const registry = createRegistry();
  registry.register(demo("alpha"));
  const { gateway, session } = setUp({ readOnly: false, boards: "all" }, registry);
  const before = await declarationsOf(gateway, session);
  assert(before.includes("alpha: string") && !before.includes("beta: string"), "first API");
  // The plugin is replaced: the same name, another input.
  registry.unregister("board.demo.set");
  registry.register(demo("beta"));
  const after = await declarationsOf(gateway, session);
  assert(after.includes("beta: string") && !after.includes("alpha: string"), "the new API");
  // Two registries with the same command names keep their own APIs.
  const other = createRegistry();
  other.register(demo("gamma"));
  const second = setUp({ readOnly: false, boards: "all" }, other);
  const gamma = await declarationsOf(second.gateway, second.session);
  assert(gamma.includes("gamma: string") && !gamma.includes("beta: string"));
  await gateway.closeAll();
  await second.gateway.closeAll();
});
