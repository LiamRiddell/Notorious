/**
 * The write budget holds a write's bytes while it runs (#1755, ADR-0505 review): calls made
 * together are checked against the limits together, not each against the ledger as it stood when
 * it began, so N parallel `vault_content_add` calls cannot all pass a limit only one fits under.
 * The hold is let go whichever way a call ends, a refused or failed call is charged nothing, and
 * a call that lands is charged once.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, McpGateway, type VaultRunner } from "../module.ts";
import { WriteBudget } from "../src/writeBudget.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const SPENDER = { key: "k", conversation: "c" };
const LIMITS = { conversationBytes: 100, vaultBytes: 1_000, bytesPerMinute: 1_000 };

/**
 * A promise and the function that settles it.
 */
function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

Deno.test("write budget: writes begun together are checked together, and each is charged once it lands", async () => {
  const budget = new WriteBudget(LIMITS);
  const gate = deferred<string>();
  const run = () => gate.promise;
  // Three writes of 40 bytes against 100: the first two fit together, the third does not.
  const first = budget.guarded(SPENDER, 40, run, () => true);
  const second = budget.guarded(SPENDER, 40, run, () => true);
  const third = await budget.guarded(SPENDER, 40, run, () => true);
  assertEquals("refusal" in third && third.refusal.limit, "conversation");
  gate.resolve("done");
  assertEquals(await first, { answer: "done" });
  assertEquals(await second, { answer: "done" });
  assertEquals(budget.spent(SPENDER).conversation, 80);
  // Nothing is held any more: only what landed counts, so 20 more fits and 21 does not.
  assertEquals(budget.refusal(SPENDER, 20), null);
  assertEquals(budget.refusal(SPENDER, 21)?.limit, "conversation");
});

Deno.test("write budget: a write that fails, throws or is refused lets its hold go and charges nothing", async () => {
  const budget = new WriteBudget(LIMITS);
  // Answered, but not landed (the core refused it).
  assertEquals(await budget.guarded(SPENDER, 90, () => Promise.resolve("no"), () => false), {
    answer: "no",
  });
  assertEquals(budget.spent(SPENDER).conversation, 0);
  // Thrown: the hold goes, the error goes on.
  let thrown = false;
  await budget.guarded(SPENDER, 90, () => Promise.reject(new TypeError("gone")), () => true)
    .catch(() => (thrown = true));
  assert(thrown);
  assertEquals(budget.spent(SPENDER).conversation, 0);
  // So a write that needs the whole budget is still allowed.
  assertEquals(budget.refusal(SPENDER, 100), null);
});

Deno.test("write budget: the hold counts for the vault and the minute too, and other spenders are not held back by it", async () => {
  const budget = new WriteBudget({ conversationBytes: 1_000, vaultBytes: 100, bytesPerMinute: 60 });
  const gate = deferred<string>();
  const first = budget.guarded(SPENDER, 50, () => gate.promise, () => true);
  // The minute's rate is 60: the same key's 50 more is over it while the first is held.
  const sameKey = await budget.guarded(SPENDER, 50, () => gate.promise, () => true);
  assertEquals("refusal" in sameKey && sameKey.refusal.limit, "minute");
  // Another agent key in another conversation fits under the minute's rate, but the vault holds 100.
  const other = { key: "k2", conversation: "c2" };
  const otherFirst = budget.guarded(other, 50, () => gate.promise, () => true);
  const vaultOver = await budget.guarded(
    { key: "k3", conversation: "c3" },
    1,
    () => gate.promise,
    () => true,
  );
  assertEquals("refusal" in vaultOver && vaultOver.refusal.limit, "vault");
  gate.resolve("done");
  await first;
  await otherFirst;
});

Deno.test("write budget: a size that is no count, or a negative one, holds and charges nothing", async () => {
  const budget = new WriteBudget(LIMITS);
  for (const size of [Number.NaN, -5, Number.POSITIVE_INFINITY, 0]) {
    const done = await budget.guarded(SPENDER, size, () => Promise.resolve(1), () => true);
    assert("answer" in done, String(size));
  }
  assertEquals(budget.spent(SPENDER).conversation, 0);
});

/**
 * A gateway whose vault runner waits for `gate`, and a session scoped to the board, whose write
 * budget gives the conversation `conversationBytes`.
 */
function setUp(gate: Promise<unknown>, conversationBytes = 1e9) {
  // The vault runner waits for the gate, so the calls made together are all under way at once.
  const host = new PluginHost({ everyPluginOn: true });
  const runner: VaultRunner = () => gate;
  const [server, client] = inProcessPair();
  server.onMessage((raw) => {
    const id = typeof raw === "object" && raw !== null ? Reflect.get(raw, "id") : 0;
    const type = typeof raw === "object" && raw !== null ? Reflect.get(raw, "type") : "";
    if (type === "hello") {
      server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
    } else if (type === "subscribe") {
      const state = new Uint8Array();
      server.send({ type: "subscribed", id, board: BOARD, seq: 0, state, locks: [], presence: [] });
    }
  });
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: () => client,
    vault: runner,
    writeBudget: { conversationBytes, vaultBytes: 1e9, bytesPerMinute: 1e9 },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: [BOARD] } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

let nextId = 10;

const ADD = {
  board: BOARD,
  block: { id: "t9", kind: "table", x: 0, y: 0, w: 400, h: 200 },
  type: "dataset",
  edits: [{ operation: "set", root: "columns", key: "c1", value: "Name" }],
};

/**
 * What one add costs the budget: its input's size, as the gateway reads it.
 */
async function costOfOne(): Promise<number> {
  const { gateway, session } = setUp(Promise.resolve({ ok: true }));
  await add(gateway, session);
  const cost = session.writeBudget?.spent(session.writeSpender).conversation ?? 0;
  await gateway.closeAll();
  return cost;
}

/**
 * Calls `vault_content_add`, answering whether it was refused and its refusal's code.
 */
async function add(gateway: McpGateway, session: AgentSession) {
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: nextId++,
      method: "tools/call",
      params: { name: "vault_content_add", arguments: ADD },
    },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = typeof result === "object" && result !== null
    ? Reflect.get(result, "structuredContent")
    : undefined;
  const code = typeof content === "object" && content !== null
    ? Reflect.get(content, "code")
    : null;
  const error = typeof result === "object" && result !== null &&
    Reflect.get(result, "isError") === true;
  return { error, code };
}

Deno.test("content add: parallel adds that together pass the budget are refused past the first, not all let through", async () => {
  const gate = deferred<unknown>();
  // A budget that holds one add and not two.
  const size = await costOfOne();
  assert(size > 0);
  const { gateway, session } = setUp(gate.promise, Math.floor(size * 1.5));
  // Five adds at once, the runner held: one is under way, the others are refused at the door.
  const all = Array.from({ length: 5 }, () => add(gateway, session));
  await new Promise((done) => setTimeout(done, 20));
  gate.resolve({ ok: true });
  const answers = await Promise.all(all);
  const refused = answers.filter((answer) => answer.code === "budget_exceeded");
  assertEquals(refused.length, 4);
  assertEquals(answers.filter((answer) => !answer.error).length, 1);
  assertEquals(session.writeBudget?.spent(session.writeSpender).conversation, size);
  await gateway.closeAll();
});

Deno.test("content add: a refused add lets the budget go, so the next add is not held back by it", async () => {
  const gate = deferred<unknown>();
  const size = await costOfOne();
  const { gateway, session } = setUp(gate.promise, Math.floor(size * 1.5));
  const first = add(gateway, session);
  await new Promise((done) => setTimeout(done, 20));
  gate.resolve({ ok: false, code: "invalid", message: "the core refused" });
  assertEquals((await first).code, "invalid");
  assertEquals(session.writeBudget?.spent(session.writeSpender).conversation, 0);
  // Nothing is held and nothing was charged: the next add reaches the core and is refused by it
  // (the gate stays resolved with the refusal), not by the budget.
  const second = await add(gateway, session);
  assertEquals(second.code, "invalid");
  assertEquals(session.writeBudget?.spent(session.writeSpender).conversation, 0);
  await gateway.closeAll();
});

/**
 * A board that welcomes and subscribes each connection and holds every write until `release` is
 * called, then answers each as done with no byte count, so each is charged its estimate.
 */
function holdingBoard() {
  const waiting: (() => void)[] = [];
  let applied = 0;
  const connect = () => {
    const [server, client] = inProcessPair();
    server.onMessage((raw) => {
      const id = typeof raw === "object" && raw !== null ? Reflect.get(raw, "id") : 0;
      const type = typeof raw === "object" && raw !== null ? Reflect.get(raw, "type") : "";
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        const state = new Uint8Array();
        const subscribed = { type: "subscribed", id, board: BOARD, seq: 0, state };
        server.send({ ...subscribed, locks: [], presence: [] });
      } else {
        waiting.push(() => server.send({ type: "done", id, seq: ++applied }));
      }
    });
    return client;
  };
  return { connect, release: () => waiting.splice(0).forEach((answer) => answer()), waiting };
}

/**
 * A gateway on the holding board whose conversation budget is `conversationBytes`.
 */
function boardSetUp(conversationBytes: number) {
  const board = holdingBoard();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: board.connect,
    budget: { burst: 1_000_000, perSecond: 1_000_000 },
    writeBudget: { conversationBytes, vaultBytes: 1e9, bytesPerMinute: 1e9 },
  });
  const start = { id: 1, method: "initialize", params: {} };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  return { board, gateway, session };
}

/**
 * Calls `board_block_add` for block `id`, answering whether it was refused with the budget's code.
 */
async function addBlock(gateway: McpGateway, session: AgentSession, id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id: nextId++,
      method: "tools/call",
      params: { name: "board_block_add", arguments: { board: BOARD, block } },
    },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = typeof result === "object" && result !== null
    ? Reflect.get(result, "structuredContent")
    : undefined;
  const code = typeof content === "object" && content !== null
    ? Reflect.get(content, "code")
    : null;
  return code === "budget_exceeded" ? "refused" : "done";
}

Deno.test("board writes: parallel board commands are checked together, so a budget that fits one lets one go", async () => {
  // What one write costs, measured on a budget that never runs out.
  const probe = boardSetUp(1e9);
  const first = addBlock(probe.gateway, probe.session, "n0");
  await new Promise((done) => setTimeout(done, 20));
  probe.board.release();
  await first;
  const size = probe.session.writeBudget?.spent(probe.session.writeSpender).conversation ?? 0;
  assert(size > 0);
  await probe.gateway.closeAll();
  // A budget that holds one write and not two: five made together, the board holding its answers.
  const { board, gateway, session } = boardSetUp(Math.floor(size * 1.5));
  const all = Array.from({ length: 5 }, (_unused, at) => addBlock(gateway, session, `n${at}`));
  await new Promise((done) => setTimeout(done, 20));
  assertEquals(board.waiting.length, 1, "only the one that fits reached the board");
  board.release();
  const answers = await Promise.all(all);
  assertEquals(answers.filter((answer) => answer === "done").length, 1);
  assertEquals(answers.filter((answer) => answer === "refused").length, 4);
  assertEquals(session.writeBudget?.spent(session.writeSpender).conversation, size);
  await gateway.closeAll();
});
