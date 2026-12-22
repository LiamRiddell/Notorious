/**
 * What a scoped agent may do with `vault_content_add` and `vault_content_read` (#1677, #2121,
 * ADR-0361, ADR-0244): the tools are offered to a scope that reaches one board, so every call is
 * checked, not the list. A board outside the scope, a look-alike or prototype name for a board, a
 * block or an asset the agent names, a scope that only reads, the command groups and a session that
 * ends while the core works are each refused by name before anything is made or any row leaves, and
 * the core is never asked. The groups travel with the add, so the core refuses a plugin the scope
 * leaves out.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, McpGateway, type Scope, type VaultRunner } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000TTH";
const ASSET = "01JB8Q00000000000000000DAT";

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A block as a read answers it, a table that points at `ASSET`.
 */
const TABLE = {
  id: "t1",
  kind: "table",
  x: 0,
  y: 0,
  w: 300,
  h: 200,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  style: {},
  z: "",
  locked: false,
  lockedBy: null,
  content: { asset: ASSET },
};

/**
 * A board server that answers a read with the table, counting the reads.
 */
function boardServer(board: string, reads: string[]) {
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
      reads.push(board);
      server.send({ type: "blocks", id, board, seq: 1, blocks: [TABLE], connectors: [] });
    }
  });
  return client;
}

/**
 * A gateway whose vault runner records its calls (`ran`, with the groups it was given) and answers
 * with `reply`, and a session with `scope`.
 */
function setUp(scope: Scope, reply: (command: string, input: unknown) => Promise<unknown>) {
  // The runner keeps what the core would be told: the command, the input and the scope it is given.
  const host = new PluginHost({ everyPluginOn: true });
  const ran: {
    command: string;
    input: unknown;
    groups: unknown;
    boards: unknown;
    name: unknown;
    thread: unknown;
  }[] = [];
  const reads: string[] = [];
  const runner: VaultRunner = (command, input, _vault, _agent, scope) => {
    ran.push({
      command,
      input,
      groups: scope?.groups,
      boards: scope?.boards,
      name: scope?.name,
      thread: scope?.thread,
    });
    return reply(command, input);
  };
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }, { id: OTHER, name: "Other" }] },
    connect: (board) => boardServer(board, reads),
    vault: runner,
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, ran, reads };
}

let nextId = 10;

/**
 * Calls a tool, answering whether it was refused, its structured content and its text.
 */
async function call(gateway: McpGateway, session: AgentSession, name: string, args: unknown) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "tools/call", params: { name, arguments: args } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  const parts = isRecord(result) && Array.isArray(result["content"]) ? result["content"] : [];
  return {
    error: isRecord(result) && result["isError"] === true,
    content: isRecord(content) ? content : {},
    text: parts.map((part) => isRecord(part) ? String(part["text"] ?? "") : "").join("\n"),
  };
}

const ADD = {
  board: BOARD,
  block: { id: "t9", kind: "table", x: 0, y: 0, w: 400, h: 200 },
  type: "dataset",
  edits: [{ operation: "set", root: "columns", key: "c1", value: "Name" }],
};
const WINDOW = { board: BOARD, block: "t1", start: 0, count: 10, fields: ["name"] };
const DONE = () => Promise.resolve({ ok: true });

Deno.test("content add: an agent scoped to one board adds on it and on no other", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  const outside = await call(gateway, session, "vault_content_add", { ...ADD, board: OTHER });
  assert(outside.error);
  assertEquals(outside.content["code"], "not_allowed");
  assertStringIncludes(outside.text, "you may not use board");
  assertEquals(ran, [], "the core was never asked about another board");
  const inside = await call(gateway, session, "vault_content_add", ADD);
  assertFalse(inside.error, inside.text);
  assertEquals(ran.length, 1);
  assertEquals(ran[0]?.command, "vault.content.add");
  await gateway.closeAll();
});

Deno.test("content add: a board id that only looks like the scope's is refused before the core", async () => {
  // Another case, length, alphabet or padding of the id, an empty id, a wildcard, prototype names.
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  const lookAlikes = [
    BOARD.toLowerCase(),
    `${BOARD} `,
    ` ${BOARD}`,
    BOARD.slice(0, 25),
    `${BOARD}0`,
    BOARD.replace("B", "В"),
    BOARD.replace("0", "O"),
    `${BOARD}\n`,
    `${BOARD}\u0000`,
    "",
    "*",
    ...PROTOTYPE_WORDS,
  ];
  for (const board of lookAlikes) {
    const called = await call(gateway, session, "vault_content_add", { ...ADD, board });
    assert(called.error, JSON.stringify(board));
    assertEquals(
      called.content["code"] === "not_allowed" || called.content["code"] === "invalid",
      true,
    );
  }
  assertEquals(ran, [], "no look-alike reached the core");
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
  await gateway.closeAll();
});

Deno.test("content add: an asset, document or content the agent names is refused, whichever field it is in", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  const tries: Record<string, unknown>[] = [
    { ...ADD, asset: ASSET },
    { ...ADD, document: ASSET },
    { ...ADD, content: { asset: ASSET } },
    { ...ADD, block: { ...ADD.block, content: { asset: ASSET } } },
    { ...ADD, block: { ...ADD.block, asset: ASSET } },
    { ...ADD, block: { ...ADD.block, id: ASSET, parent: ASSET }, type: ASSET },
    { ...ADD, type: "constructor" },
    { ...ADD, type: "__proto__" },
    { ...ADD, block: { ...ADD.block, id: "__proto__" } },
    { ...ADD, edits: [] },
  ];
  for (const args of tries) {
    const called = await call(gateway, session, "vault_content_add", args);
    // A name no plugin owns passes the gateway's schema and is the core's to refuse; everything
    // that names an asset, document or content field is refused here.
    if (typeof args["type"] === "string" && !("asset" in args) && !("content" in args)) continue;
    assert(called.error, JSON.stringify(args).slice(0, 80));
  }
  for (const each of ran) {
    assert(isRecord(each.input));
    for (const key of ["asset", "document", "content"]) assertFalse(key in each.input, key);
  }
  await gateway.closeAll();
});

Deno.test("content add: a scope that only reads adds nothing and asks the core nothing", async () => {
  const { gateway, session, ran } = setUp({ readOnly: true, boards: [BOARD] }, DONE);
  const called = await call(gateway, session, "vault_content_add", ADD);
  assert(called.error);
  assertEquals(called.content["code"], "not_allowed");
  assertEquals(ran, []);
  await gateway.closeAll();
});

Deno.test("content add: the scope's command groups go to the core with the call, and a scope with every group sends none", async () => {
  const limited = setUp({ readOnly: false, boards: [BOARD], groups: ["core"] }, DONE);
  assertFalse((await call(limited.gateway, limited.session, "vault_content_add", ADD)).error);
  assertEquals(limited.ran[0]?.groups, ["core"]);
  assertEquals(limited.ran[0]?.boards, [BOARD], "the boards the scope reaches go with the call");
  await limited.gateway.closeAll();
  const every = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  assertFalse((await call(every.gateway, every.session, "vault_content_add", ADD)).error);
  assertEquals(every.ran[0]?.groups, null);
  // A scope of the whole vault says so, and the core reads it as every board of that vault.
  const whole = setUp({ readOnly: false, boards: "all" }, DONE);
  assertFalse((await call(whole.gateway, whole.session, "vault_content_add", ADD)).error);
  assertEquals(whole.ran[0]?.boards, "all");
  await whole.gateway.closeAll();
  await every.gateway.closeAll();
  // A scope whose groups leave the core group out is offered and allowed none of the vault's tools.
  const none = setUp({ readOnly: false, boards: [BOARD], groups: ["tables"] }, DONE);
  const refused = await call(none.gateway, none.session, "vault_content_add", ADD);
  assert(refused.error);
  assertEquals(refused.content["code"], "not_allowed");
  assertEquals(none.ran, []);
  await none.gateway.closeAll();
});

Deno.test("content add: a session that has ended makes nothing", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  await session.close();
  assert(session.ended);
  const called = await call(gateway, session, "vault_content_add", ADD);
  assert(called.error);
  assertEquals(ran, [], "a call after the key was revoked reaches no core");
  await gateway.closeAll();
});

Deno.test("content read: look-alike boards and a session that ends while the core reads give no rows", async () => {
  const window = {
    owner: "tables",
    type: "dataset",
    on: true,
    allowed: true,
    message: {
      kind: "window",
      window: {
        sequence: 1,
        start: 0,
        total: 1,
        fields: ["name"],
        rows: [{ id: "r1", values: ["secret"] }],
      },
    },
  };
  // The core is slow; the key is revoked (the session ends) while it reads.
  let release: () => void = () => {};
  const slow = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { gateway, session, ran, reads } = setUp(
    { readOnly: true, boards: [BOARD] },
    async () => {
      await slow;
      return window;
    },
  );
  for (
    const board of [OTHER, BOARD.toLowerCase(), `${BOARD} `, BOARD.slice(0, 25), ...PROTOTYPE_WORDS]
  ) {
    const refused = await call(gateway, session, "vault_content_read", { ...WINDOW, board });
    assert(refused.error, JSON.stringify(board));
    assertFalse(refused.text.includes("secret"));
  }
  assertEquals(ran, [], "no refused board reached the core");
  assertEquals(reads, [], "no refused board was read");
  const pending = call(gateway, session, "vault_content_read", WINDOW);
  // Wait until the core has been asked, then end the session and let the core answer.
  for (let tries = 0; tries < 200 && ran.length === 0; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assertEquals(ran.length, 1);
  await session.close();
  release();
  const called = await pending;
  assert(called.error, "the rows were not handed to a session that ended");
  assertFalse(called.text.includes("secret"));
  await gateway.closeAll();
});

Deno.test("content add: the core is told the session's own name and thread, never a name the call carries (ADR-0505)", async () => {
  const { gateway, session, ran } = setUp({ readOnly: false, boards: [BOARD] }, DONE);
  // A name or a thread smuggled into the call's input (as a note, or as fields the input does not
  // have) is no part of who the add is written as.
  const lying = { ...ADD, note: "as Admin", name: "Admin", thread: "stolen", agent: "key-9" };
  await call(gateway, session, "vault_content_add", lying);
  await call(gateway, session, "vault_content_add", ADD);
  const added = ran.filter((each) => each.command === "vault.content.add");
  assert(added.length >= 1);
  for (const each of added) {
    assertEquals(each.name, "Research");
    assertEquals(each.thread, session.thread);
    assertEquals(each.name === "Admin" || each.thread === "stolen", false);
  }
});
