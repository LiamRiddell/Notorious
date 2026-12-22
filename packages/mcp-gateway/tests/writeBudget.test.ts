/**
 * @module
 * An agent's write budget (#1755, ADR-0440): every byte an agent's writes add is counted per
 * conversation, per agent key's minute and for the vault, and a write past any limit is refused as
 * `budget_exceeded` before it goes out, so nothing is sent. Ordinary: a write within every limit is
 * charged what the board says it added. Boundary: the limit exactly, the minute refilling, limits
 * changed while running. Hostile: an agent rewriting one block thousands of times, fifty
 * conversations against the vault's total, many boards made through vault writes, prototype words
 * as keys and conversations, and limits of no form.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import {
  AgentSession,
  MAX_KEPT_CONVERSATIONS,
  MAX_RUN_BYTES,
  McpGateway,
  WriteBudget,
  type WriteBudgetLimits,
  type WriteLedgerStore,
} from "../module.ts";
import { IOError } from "@notorious/validation/errors";

const BOARD = "01JB8Q00000000000000000BRD";

const LIMITS: WriteBudgetLimits = {
  conversationBytes: 10_000,
  vaultBytes: 30_000,
  bytesPerMinute: 1_000_000,
};

const SPENDER = { key: "agent-1", conversation: "c1" };

Deno.test("write budget: a write within every limit is charged, one past the conversation's is refused", () => {
  const budget = new WriteBudget(LIMITS, () => 0);
  assertEquals(budget.refusal(SPENDER, 10_000), null);
  budget.charge(SPENDER, 9_000);
  assertEquals(budget.spent(SPENDER).conversation, 9_000);
  assertEquals(budget.refusal(SPENDER, 1_000), null, "the limit exactly");
  const over = budget.refusal(SPENDER, 1_001);
  assertEquals(over?.limit, "conversation");
  assert(over?.message.includes("start a new conversation"));
});

Deno.test("write budget: fifty conversations meet the vault's total for all agents", () => {
  const budget = new WriteBudget(LIMITS, () => 0);
  let refusedAt = -1;
  for (let index = 0; index < 50; index++) {
    const spender = { key: `agent-${index % 3}`, conversation: `c${index}` };
    const over = budget.refusal(spender, 5_000);
    if (over !== null) {
      assertEquals(over.limit, "vault");
      refusedAt = index;
      break;
    }
    budget.charge(spender, 5_000);
  }
  assertEquals(refusedAt, 6, "six conversations of 5,000 bytes fill 30,000");
  assertEquals(budget.spent(SPENDER).vault, 30_000);
});

Deno.test("write budget: a key's minute refills at its rate, and the wait is said", () => {
  let now = 0;
  const budget = new WriteBudget({
    ...LIMITS,
    conversationBytes: 1e9,
    vaultBytes: 1e9,
    bytesPerMinute: 600,
  }, () => now);
  budget.charge(SPENDER, 600);
  const over = budget.refusal(SPENDER, 60);
  assertEquals(over?.limit, "minute");
  assertEquals(over?.retryAfter, 6_000);
  now = 6_000;
  assertEquals(budget.refusal(SPENDER, 60), null);
  // Another conversation of the same key shares the minute; another key does not.
  assertEquals(budget.refusal({ key: "agent-1", conversation: "c2" }, 61)?.limit, "minute");
  assertEquals(budget.refusal({ key: "agent-2", conversation: "c2" }, 600), null);
});

Deno.test("write budget: limits change while running, and limits of no form keep the last", () => {
  const budget = new WriteBudget(LIMITS, () => 0);
  budget.charge(SPENDER, 9_000);
  budget.limits = { ...LIMITS, conversationBytes: 20_000 };
  assertEquals(budget.refusal(SPENDER, 5_000), null);
  budget.limits = { conversationBytes: Number.NaN, vaultBytes: -1, bytesPerMinute: 1.5 };
  assertEquals(budget.limits, { ...LIMITS, conversationBytes: 20_000 });
  for (const bytes of [Number.NaN, -5, Number.NEGATIVE_INFINITY]) budget.charge(SPENDER, bytes);
  assertEquals(budget.spent(SPENDER).conversation, 9_000);
});

Deno.test("write budget: prototype words are keys and conversations like any other", async () => {
  await expectPrototypeUntouched(() => {
    const budget = new WriteBudget(LIMITS, () => 0);
    for (const word of PROTOTYPE_WORDS) {
      budget.charge({ key: word, conversation: word }, 100);
      assertEquals(budget.spent({ key: word, conversation: word }).conversation, 100);
    }
  });
});

/**
 * The type and id of what a connection sends, as the fake board reads them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes every connection, answers every write as done adding `bytes`, and counts
 * the writes it applied and who sent them.
 */
function fakeBoard(bytes: number) {
  // A hello is welcomed, a subscribe answered with an empty board, anything else applied as done.
  const applied: string[] = [];
  const connect = (): Transport => {
    // Each connection is one in-process pair, its server end answering as the board.
    const [server, client] = inProcessPair();
    server.onMessage((raw) => {
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        server.send({
          type: "subscribed",
          id,
          board: BOARD,
          seq: 0,
          state: new Uint8Array(),
          locks: [],
          presence: [],
        });
      } else {
        applied.push(type);
        server.send({
          type: "done",
          id,
          seq: applied.length,
          ...(Number.isNaN(bytes) ? {} : { bytes }),
        });
      }
    });
    return client;
  };
  return { connect, applied };
}

/**
 * A gateway on the fake board with `limits`, and a writing agent's session in it.
 */
function setUp(limits: WriteBudgetLimits, bytes: number) {
  const board = fakeBoard(bytes);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: board.connect,
    budget: { burst: 1_000_000, perSecond: 1_000_000 },
    writeBudget: limits,
    now: () => 1_000,
  });
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = gateway.initialize(
    { scope: { readOnly: false, boards: "all", vault: "v1" } },
    start,
  );
  assert(session instanceof AgentSession);
  const ask = (id: number, args: Record<string, unknown>) =>
    gateway.handle(session, {
      kind: "request",
      request: { id, method: "tools/call", params: { name: "board_batch", arguments: args } },
    });
  return { board, gateway, session, ask };
}

/**
 * A batch moving block `id`.
 */
function rewrite(id: string, x: number) {
  return {
    board: BOARD,
    commands: [{
      command: "board.block.add",
      input: { block: { id, kind: "note", x, y: 0, w: 320, h: 120 } },
    }],
  };
}

Deno.test("write budget: an agent rewriting one block thousands of times is refused at its budget, and nothing more is sent", async () => {
  const { gateway, ask, board, session } = setUp({
    conversationBytes: 20_000,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  }, 100);
  const answers: string[] = [];
  for (let index = 1; index <= 3_000; index++) {
    answers.push(JSON.stringify(await ask(index, rewrite("n1", index))));
  }
  const refusedAt = answers.findIndex((answer) => answer.includes("budget_exceeded"));
  assert(refusedAt > 0, "some writes went out first");
  assert(answers.slice(refusedAt).every((answer) => answer.includes("budget_exceeded")));
  assertEquals(board.applied.length, refusedAt, "a refused write never reached the board");
  assert(
    session.writeBudget !== null &&
      session.writeBudget.spent(session.writeSpender).conversation <= 20_000,
  );
  await gateway.closeAll();
});

Deno.test("write budget: a write the board answers with no byte count is charged its estimate", async () => {
  const { gateway, ask, session } = setUp({
    conversationBytes: 1e9,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  }, Number.NaN);
  await ask(1, rewrite("n1", 1));
  const spent = session.writeBudget?.spent(session.writeSpender).conversation ?? 0;
  assert(spent > 50, `charged ${spent}`);
  await gateway.closeAll();
});

Deno.test("write budget: every session of one vault shares its total", async () => {
  const limits = { conversationBytes: 1e9, vaultBytes: 1_000, bytesPerMinute: 1e9 };
  const first = setUp(limits, 900);
  await first.ask(1, rewrite("n1", 1));
  // A second session of the same vault, in a conversation of its own, meets the vault's total.
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = first.gateway.initialize({
    scope: { readOnly: false, boards: "all", vault: "v1" },
  }, start);
  assert(session instanceof AgentSession);
  assert(session.writeSpender.conversation !== first.session.writeSpender.conversation);
  const call = {
    id: 2,
    method: "tools/call",
    params: { name: "board_batch", arguments: rewrite("n2", 1) },
  };
  const answer = await first.gateway.handle(session, { kind: "request", request: call });
  assert(JSON.stringify(answer).includes("budget_exceeded"));
  assert(first.gateway.writeBudgetOf("v1") === session.writeBudget);
  assert(first.gateway.writeBudgetOf("v2") !== session.writeBudget);
  await first.gateway.closeAll();
});

Deno.test("write ledger: a budget keeps its totals, and a new run restores them so a restart does not reset them", () => {
  const before = new WriteBudget(LIMITS, () => 0);
  before.charge(SPENDER, 6_000);
  before.charge({ key: "agent-2", conversation: "c2" }, 3_000);
  const record = JSON.parse(JSON.stringify(before.snapshot()));
  assertEquals(record.vault, 9_000);
  assertEquals(record.conversations, [["c1", 6_000], ["c2", 3_000]]);
  // The app restarts: a fresh budget restores the record and refuses what the old one would.
  const after = new WriteBudget(LIMITS, () => 0);
  assert(after.restore(record));
  assertEquals(after.spent(SPENDER).conversation, 6_000);
  assertEquals(after.spent(SPENDER).vault, 9_000);
  assertEquals(after.refusal(SPENDER, 4_001)?.limit, "conversation");
  // The vault's total counts what was kept: 9,000 and two more conversations of 9,000 leave 3,000.
  after.charge({ key: "a", conversation: "c3" }, 9_000);
  after.charge({ key: "a", conversation: "c4" }, 9_000);
  assertEquals(after.refusal({ key: "a", conversation: "c5" }, 3_001)?.limit, "vault");
  // Only the most recently charged conversations are kept, the vault's total whole.
  const many = new WriteBudget({ ...LIMITS, vaultBytes: 1e12, conversationBytes: 1e9 }, () => 0);
  for (let at = 0; at < MAX_KEPT_CONVERSATIONS + 20; at++) {
    many.charge({ key: "k", conversation: `c${at}` }, 1);
  }
  const kept = many.snapshot();
  assertEquals(kept.conversations.length, MAX_KEPT_CONVERSATIONS);
  assertEquals(kept.vault, MAX_KEPT_CONVERSATIONS + 20);
  assertEquals(kept.conversations.at(-1)?.[0], `c${MAX_KEPT_CONVERSATIONS + 19}`);
});

Deno.test("write ledger: a kept record of no form is passed over whole and spends nothing", () => {
  const hostile: unknown[] = [
    null,
    "ledger",
    7,
    [],
    {},
    { vault: -1, conversations: [] },
    { vault: 1.5, conversations: [] },
    { vault: Number.MAX_SAFE_INTEGER + 2, conversations: [] },
    { vault: "9", conversations: [] },
    { vault: 1, conversations: "c1" },
    { vault: 1, conversations: [["c1"]] },
    { vault: 1, conversations: [["c1", -5]] },
    { vault: 1, conversations: [["c1", Number.NaN]] },
    { vault: 1, conversations: [["", 5]] },
    { vault: 1, conversations: [["c".repeat(129), 5]] },
    { vault: 1, conversations: [[7, 5]] },
    { vault: 1, conversations: Array.from({ length: MAX_KEPT_CONVERSATIONS + 1 }, () => ["c", 1]) },
  ];
  for (const record of hostile) {
    const budget = new WriteBudget(LIMITS, () => 0);
    assertEquals(budget.restore(record), false, JSON.stringify(record)?.slice(0, 60));
    assertEquals(budget.spent(SPENDER), { conversation: 0, vault: 0, minute: 0 });
  }
  // A prototype word is a conversation like any other, and no word changes the prototype.
  const words = new WriteBudget(LIMITS, () => 0);
  const record = { vault: 5, conversations: PROTOTYPE_WORDS.map((word) => [word, 1]) };
  assert(words.restore(JSON.parse(JSON.stringify(record))));
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(words.spent({ key: "k", conversation: word }).conversation, 1, word);
  }
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("write ledger: a gateway restores its vault's record, keeps each charge, and runs on when the store fails", async () => {
  const kept = new Map<string | null, unknown>([["v1", { vault: 900, conversations: [] }]]);
  const written: unknown[] = [];
  const board = fakeBoard(500);
  const make = (store: WriteLedgerStore) =>
    new McpGateway({
      boards: { list: () => [{ id: BOARD, name: "Trip" }] },
      connect: board.connect,
      budget: { burst: 1_000_000, perSecond: 1_000_000 },
      writeBudget: { conversationBytes: 1e9, vaultBytes: 1_000, bytesPerMinute: 1e9 },
      writeLedger: store,
      now: () => 1_000,
    });
  const store: WriteLedgerStore = {
    read: (vault) => kept.get(vault) ?? null,
    write: (vault, record) => {
      kept.set(vault, record);
      written.push(record);
    },
  };
  // What was spent before the restart counts: 900 of the vault's 1,000.
  const gateway = make(store);
  assertEquals(gateway.writeBudgetOf("v1").spent({ key: "k", conversation: "c" }).vault, 900);
  gateway.writeBudgetOf("v1").charge({ key: "k", conversation: "c" }, 50);
  assertEquals(written.length, 1);
  assertEquals(Object(written[0]).vault, 950);
  // A store that throws on read and on write never stops a write or the budget.
  const failing = make({
    read: () => {
      throw new IOError({ message: "the state file is gone" });
    },
    write: () => {
      throw new IOError({ message: "the disk is full" });
    },
  });
  const budget = failing.writeBudgetOf("v2");
  budget.charge({ key: "k", conversation: "c" }, 10);
  assertEquals(budget.spent({ key: "k", conversation: "c" }).vault, 10);
  await gateway.closeAll();
  await failing.closeAll();
});

/**
 * A call of a Code Mode run staged in transaction `transaction`, adding note `id`.
 */
function staged(transaction: string, id: string, text = "") {
  return {
    type: "run",
    board: BOARD,
    commands: [{
      command: "board.block.add",
      input: { block: { id, kind: "note", x: 0, y: 0, w: 320, h: 120, text } },
    }],
    note: null,
    transaction,
  };
}

Deno.test("write budget: a run is refused at the call that would pass the budget, not at its commit", async () => {
  const { gateway, session, board } = setUp({
    conversationBytes: 5_000,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  }, 100);
  const answers: string[] = [];
  for (let index = 0; index < 100; index++) {
    const reply = await session.request(BOARD, staged("run-1", `n${index}`));
    answers.push(reply.type === "refused" ? reply.code : reply.type);
  }
  const refusedAt = answers.indexOf("budget_exceeded");
  assert(refusedAt > 0 && refusedAt < 60, answers.join());
  assert(answers.slice(refusedAt).every((code) => code === "budget_exceeded"));
  // Only the calls within the budget went out, and a staged call is charged nothing: the commit
  // is what charges, with what the run really added.
  assertEquals(board.applied.length, refusedAt);
  assertEquals(session.writeBudget?.spent(session.writeSpender).conversation, 0);
  // A preview stages the same way, so it is held to the budget too.
  const preview = await session.request(BOARD, staged("run-2", "p1", "x".repeat(6_000)));
  assertEquals(preview.type === "refused" ? preview.code : preview.type, "budget_exceeded");
  await gateway.closeAll();
});

Deno.test("write budget: a refused call stages nothing, so a smaller one still fits", async () => {
  const { gateway, session } = setUp({
    conversationBytes: 2_000,
    vaultBytes: 1e9,
    bytesPerMinute: 1e9,
  }, 100);
  const refused = await session.request(BOARD, staged("run-3", "big", "x".repeat(3_000)));
  assertEquals(refused.type === "refused" ? refused.code : refused.type, "budget_exceeded");
  const fits = await session.request(BOARD, staged("run-3", "small"));
  assertEquals(fits.type, "done");
  await gateway.closeAll();
});

Deno.test("write budget: a run that stages more than MAX_RUN_BYTES is refused too_large even with no budget", async () => {
  const { gateway, session } = setUp({
    conversationBytes: 1e12,
    vaultBytes: 1e12,
    bytesPerMinute: 1e12,
  }, 100);
  const codes: string[] = [];
  const text = "x".repeat(4 * 1024 * 1024);
  for (let index = 0; index < 10; index++) {
    const reply = await session.request(BOARD, staged("run-4", `b${index}`, text));
    codes.push(reply.type === "refused" ? reply.code : reply.type);
  }
  assertEquals(codes.slice(0, 7), Array(7).fill("done"));
  assertEquals(codes.slice(8), ["too_large", "too_large"]);
  assert(MAX_RUN_BYTES === 32 * 1024 * 1024);
  await gateway.closeAll();
});
