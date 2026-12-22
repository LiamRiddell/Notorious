/**
 * A scope bound to one vault (#256): the gateway lists, connects and runs vault commands in
 * that vault, more access never moves an agent to another vault, and a board the host cannot
 * reach is refused as a tool answer, not a protocol error.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope, scopeVault } from "../module.ts";
import { templateRegistry } from "./templateStandIns.ts";

const VAULT = "01JB8Q00000000000000000VLT";
const ELSEWHERE = "01JB8Q00000000000000000OTH";
const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A board server that refuses every request: these tests only follow which vault is asked.
 */
function quietServer(): Transport {
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = isRecord(raw) && typeof raw["id"] === "number" ? raw["id"] : 0;
    server.send({ type: "refused", id, code: "invalid", message: "", locks: [], retryAfter: null });
  });
  return client;
}

/**
 * A gateway that records the vault each host call receives, and a session on it with `scope`.
 */
function setUp(scope: Scope, options: { answer?: Scope | null; connectFails?: boolean } = {}) {
  const listed: (string | null)[] = [];
  const connected: (string | null)[] = [];
  const ran: (string | null)[] = [];
  // Each host call records the vault it was asked for; a connection may be made to fail.
  const gateway = new McpGateway({
    // The templates plugin's vault commands, which the app's core is composed with.
    registry: templateRegistry(),
    boards: {
      list: (vault) => {
        listed.push(vault);
        return [{ id: BOARD, name: "Trip" }];
      },
    },
    connect: (_board, vault) => {
      connected.push(vault);
      if (options.connectFails === true) throw new Error("that vault is not open");
      return quietServer();
    },
    vault: (_command, _input, vault) => {
      ran.push(vault);
      return Promise.resolve({ id: "made" });
    },
    requestAccess: () => Promise.resolve(options.answer ?? null),
  });
  // One session with the scope under test, its notifications ignored.
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, listed, connected, ran };
}

/**
 * Each call's request id: ids are used once in a session, as JSON-RPC asks.
 */
let nextId = 10;

/**
 * Calls a tool and answers its result.
 */
async function call(
  gateway: McpGateway,
  session: AgentSession,
  name: string,
  args: unknown = {},
): Promise<{ isError?: boolean; structuredContent?: Record<string, unknown> }> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  if (!isRecord(result)) return {};
  const content = result["structuredContent"];
  return {
    ...(result["isError"] === true ? { isError: true } : {}),
    ...(isRecord(content) ? { structuredContent: content } : {}),
  };
}

Deno.test("scopeVault: the vault a scope names, or null", () => {
  assertEquals(scopeVault({ readOnly: true, boards: "all" }), null);
  assertEquals(scopeVault({ readOnly: true, boards: "all", vault: VAULT }), VAULT);
  assertEquals(scopeVault({ readOnly: false, boards: [], vault: "" }), "");
});

Deno.test("vault scope: board_list and board connections ask for the agent's vault", async () => {
  const { gateway, session, listed, connected } = setUp({
    readOnly: false,
    boards: "all",
    vault: VAULT,
  });
  await call(gateway, session, "board_list");
  await call(gateway, session, "board_block_read", { board: BOARD });
  // The read asks the same vault again, for the boards its board links point at.
  assertEquals(listed, [VAULT, VAULT]);
  assertEquals(connected, [VAULT]);
  await gateway.closeAll();
});

Deno.test("vault scope: a scope without a vault asks for null, the vault on screen", async () => {
  const { gateway, session, listed } = setUp({ readOnly: true, boards: "all" });
  await call(gateway, session, "board_list");
  assertEquals(listed, [null]);
  await gateway.closeAll();
});

Deno.test("vault scope: more access in another vault is refused and the scope stays", async () => {
  const scope: Scope = { readOnly: true, boards: [BOARD], vault: VAULT };
  const { gateway, session } = setUp(scope, {
    answer: { readOnly: false, boards: "all", vault: ELSEWHERE },
  });
  const result = await call(gateway, session, "access_request");
  assertEquals(result.isError, true);
  assertEquals(result.structuredContent?.["code"], "not_allowed");
  assertEquals(session.scope, scope);
  await gateway.closeAll();
});

Deno.test("vault scope: more access in the same vault is given", async () => {
  const { gateway, session } = setUp({ readOnly: true, boards: [BOARD], vault: VAULT }, {
    answer: { readOnly: false, boards: "all", vault: VAULT },
  });
  const result = await call(gateway, session, "access_request");
  assertEquals(result.isError, undefined);
  assertEquals(session.scope, { readOnly: false, boards: "all", vault: VAULT });
  await gateway.closeAll();
});

Deno.test("vault scope: hostile: an answer naming a prototype word as its vault is refused", async () => {
  for (const word of PROTOTYPE_WORDS) {
    const { gateway, session } = setUp({ readOnly: true, boards: [], vault: VAULT }, {
      answer: { readOnly: false, boards: "all", vault: word },
    });
    const result = await call(gateway, session, "access_request");
    assertEquals(result.structuredContent?.["code"], "not_allowed", word);
    assertEquals(session.scope.vault, VAULT);
    await gateway.closeAll();
  }
});

Deno.test("vault scope: a board the host cannot reach is a no_board refusal, not an error", async () => {
  const { gateway, session } = setUp({ readOnly: false, boards: "all", vault: VAULT }, {
    connectFails: true,
  });
  const result = await call(gateway, session, "board_block_read", { board: BOARD });
  assertEquals(result.isError, true);
  assertEquals(result.structuredContent?.["code"], "no_board");
  // The refusal never repeats the host's own message.
  assert(!JSON.stringify(result).includes("not open"));
  await gateway.closeAll();
});

Deno.test("vault scope: an agent on one board may store a picture, never change the tree", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD], vault: VAULT });
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/list", params: {} },
  });
  const names = JSON.stringify(listed);
  assert(names.includes("vault_image_store"), "storing a picture is offered");
  assert(!names.includes("vault_board_create"), "the tree's commands are not");
  const stored = await call(gateway, session, "vault_image_store", { data: "iVBORw0KGgo=" });
  assertEquals(stored.isError, undefined);
  assertEquals(ran, [VAULT]);
  const refused = await call(gateway, session, "vault_board_create", { name: "Elsewhere" });
  assertEquals(refused.isError, true);
  // A read-only agent stores nothing.
  const reader = setUp({ readOnly: true, boards: [BOARD], vault: VAULT });
  const read = await call(reader.gateway, reader.session, "vault_image_store", { data: "AAAA" });
  assertEquals(read.isError, true);
  assertEquals(reader.ran, []);
  await gateway.closeAll();
  await reader.gateway.closeAll();
});

Deno.test("vault scope: hostile: no agent is offered to open a link in the person's browser", async () => {
  const { gateway, session } = setUp({ readOnly: false, boards: "all", vault: VAULT });
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/list", params: {} },
  });
  assert(!JSON.stringify(listed).includes("app_link_open"), "opening a link is the person's");
  const refused = await call(gateway, session, "app_link_open", { url: "https://example.com" });
  assertEquals(refused.isError, true);
  await gateway.closeAll();
});

Deno.test("vault scope: listing the templates is a read, offered to a read-only agent on the whole vault only", async () => {
  const whole = setUp({ readOnly: true, boards: "all", vault: VAULT });
  const listed = JSON.stringify(
    await whole.gateway.handle(whole.session, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    }),
  );
  assert(listed.includes("vault_template_list"), "a read-only agent may list templates");
  const read = await call(whole.gateway, whole.session, "vault_template_list", {});
  assertEquals(read.isError, undefined);
  assertEquals(whole.ran, [VAULT]);
  // A change to the templates stays refused for it.
  const refused = await call(whole.gateway, whole.session, "vault_template_remove", {
    template: "t1",
  });
  assertEquals(refused.isError, true);
  assertEquals(whole.ran, [VAULT]);
  // An agent on one board is not offered the vault's templates, and a call is refused.
  const one = setUp({ readOnly: false, boards: [BOARD], vault: VAULT });
  const oneListed = JSON.stringify(
    await one.gateway.handle(one.session, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    }),
  );
  assert(!oneListed.includes("vault_template_list"));
  assertEquals((await call(one.gateway, one.session, "vault_template_list", {})).isError, true);
  assertEquals(one.ran, []);
  await whole.gateway.closeAll();
  await one.gateway.closeAll();
});

Deno.test("vault scope: listing the brand colors is a read, offered to a read-only agent on the whole vault only", async () => {
  const whole = setUp({ readOnly: true, boards: "all", vault: VAULT });
  const listed = JSON.stringify(
    await whole.gateway.handle(whole.session, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    }),
  );
  assert(listed.includes("vault_brand_color_list"), "a read-only agent may list brand colors");
  const read = await call(whole.gateway, whole.session, "vault_brand_color_list", {});
  assertEquals(read.isError, undefined);
  assertEquals(whole.ran, [VAULT]);
  // A change to the colors stays refused for it.
  const refused = await call(whole.gateway, whole.session, "vault_brand_color_remove", {
    id: "ink",
  });
  assertEquals(refused.isError, true);
  assertEquals(whole.ran, [VAULT]);
  // An agent on one board is not offered the vault's colors, and a call is refused.
  const one = setUp({ readOnly: false, boards: [BOARD], vault: VAULT });
  const oneListed = JSON.stringify(
    await one.gateway.handle(one.session, {
      kind: "request",
      request: { id: nextId++, method: "tools/list", params: {} },
    }),
  );
  assert(!oneListed.includes("vault_brand_color_list"));
  assertEquals((await call(one.gateway, one.session, "vault_brand_color_list", {})).isError, true);
  assertEquals(one.ran, []);
  await whole.gateway.closeAll();
  await one.gateway.closeAll();
});
