/**
 * An agent's refused `vault_content_add` is told as a refusal (#1677, ADR-0361). The core answers a
 * refused write as a value, `{ ok: false, code, message }`, not as a thrown error; the gateway used
 * to report that as `Done.` with no error and charge the agent's write budget for it. Each refusal
 * the core gives (an unknown type, an edit the type refuses, a read only or moved vault, a block
 * kind that does not take the type, a board that is gone) now reaches the agent as an error with
 * its code and words, and a refusal costs nothing; a made block still costs its input's size.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair, REFUSAL_CODES } from "@notorious/protocol";
import { AgentSession, McpGateway, type VaultRunner } from "../module.ts";
import { writeRefusal } from "../src/writeRefusal.ts";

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
 * A gateway with a write budget, whose vault runner answers `reply`, and a session scoped to the
 * board.
 */
function setUp(reply: () => Promise<unknown>) {
  const host = new PluginHost({ everyPluginOn: true });
  const runner: VaultRunner = () => reply();
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => boardServer(board),
    vault: runner,
    writeBudget: { conversationBytes: 1e9, vaultBytes: 1e9, bytesPerMinute: 1e9 },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const scope = { readOnly: false, boards: [BOARD] };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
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

/**
 * What the agent's session has spent of its write budget.
 */
function spent(session: AgentSession): number {
  return session.writeBudget?.spent(session.writeSpender).conversation ?? -1;
}

Deno.test("content add: every code the core refuses with reaches the agent as an error with that code, and costs nothing", async () => {
  for (const code of REFUSAL_CODES) {
    const message = `the core refused with ${code}`;
    const { gateway, session } = setUp(() => Promise.resolve({ ok: false, code, message }));
    const called = await call(gateway, session, "vault_content_add", ADD);
    assert(called.error, code);
    assertEquals(called.content["code"], code);
    assertEquals(called.content["message"], message);
    assertStringIncludes(called.text, `Refused (${code})`);
    assertFalse(called.text.includes("Done."), code);
    assertEquals(spent(session), 0, `${code} spent the write budget`);
    await gateway.closeAll();
  }
});

Deno.test("content add: a refusal of no known code, no words or other fields is still a refusal, never done", async () => {
  const answers: unknown[] = [
    { ok: false },
    { ok: false, code: "no-such-code", message: "x" },
    { ok: false, code: 7, message: 7 },
    { ok: false, code: "not_allowed", message: "y".repeat(5_000), extra: { a: 1 } },
    ...PROTOTYPE_WORDS.map((word) => ({ ok: false, code: word, message: word })),
  ];
  for (const answer of answers) {
    const { gateway, session } = setUp(() => Promise.resolve(answer));
    const called = await call(gateway, session, "vault_content_add", ADD);
    assert(called.error, JSON.stringify(answer).slice(0, 60));
    const code = called.content["code"];
    assert(typeof code === "string" && REFUSAL_CODES.some((known) => known === code), String(code));
    const message = called.content["message"];
    assert(typeof message === "string" && message.length <= 500);
    assertEquals(spent(session), 0);
    await gateway.closeAll();
  }
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

Deno.test("content add: a made block is done and costs its input's size, a thrown error is a refusal and costs nothing", async () => {
  const made = setUp(() => Promise.resolve({ ok: true, seq: 3, created: ["t9"] }));
  const done = await call(made.gateway, made.session, "vault_content_add", ADD);
  assertFalse(done.error, done.text);
  assertStringIncludes(done.text, "Done.");
  assertEquals(spent(made.session), JSON.stringify(ADD).length);
  await made.gateway.closeAll();
  const thrown = setUp(() => Promise.reject(new Error("the vault is read only")));
  const failed = await call(thrown.gateway, thrown.session, "vault_content_add", ADD);
  assert(failed.error);
  assertEquals(spent(thrown.session), 0);
  await thrown.gateway.closeAll();
});

Deno.test("write refusal: only an answer that says ok false is a refusal", () => {
  for (
    const value of [null, undefined, 7, "no", [], {}, { ok: true }, { ok: "false" }, { ok: 0 }]
  ) {
    assertEquals(writeRefusal(value), null, JSON.stringify(value));
  }
  assertEquals(writeRefusal({ ok: false, code: "locked", message: "m" }), {
    code: "locked",
    message: "m",
  });
  assertEquals(writeRefusal({ ok: false }), { code: "invalid", message: "refused" });
});
