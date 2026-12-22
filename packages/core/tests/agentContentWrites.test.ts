/**
 * @module
 * The core's half of an agent's plugin command on a pointed block's content (#1668): the type comes
 * from the block's kind, a plugin that is off or an owner outside the agent's groups is refused
 * before anything opens, the plan runs under the agent's own writer on a token it is given for that
 * block alone and that is let go after, and a plan's refusal is answered by name. Hostile: a kind
 * that takes no content, prototype names, bare and look-alike ids, oversized input, a document that
 * will not open and a pool that fails.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { AGENT_CONTENT_RUN } from "@notorious/commands";
import { ContentEditError } from "@notorious/model";
import { IOError } from "@notorious/validation/errors";
import { agentContentWriter } from "../src/agentContentWriter.ts";
import { SteerableTicket } from "./ticketStandIn.ts";
import { agentContentRun, type AgentContentRuns } from "../src/agentContentWrites.ts";
import { keyedVaultRunner } from "../src/agentKeys.ts";
import type { AgentKeys } from "../src/agentKeys.ts";
import { ContentTokenRefused } from "@notorious/collaboration-server";
import type { ContentAnswer } from "../src/contentPool.ts";
import type { ContentWrite } from "../src/contentActivity.ts";
import { routeErrorLog } from "@notorious/validation/errorReports";

const BOARD = "01JB8Q00000000000000000BRD";
const ASSET = "01JB8Q00000000000000000DAT";

/**
 * The gateway's question for a table block.
 */
function question(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    board: BOARD,
    block: "t1",
    kind: "table",
    asset: ASSET,
    plan: "row.add",
    by: "Research",
    input: { cells: [{ column: "Name", value: "Gamma" }] },
    groups: null,
    ...extra,
  };
}

/**
 * Parts that record every call, in order, and answer `answer` for the plan.
 */
function recording(
  options: {
    enabled?: boolean;
    answer?: ContentAnswer;
    openFails?: boolean;
  } = {},
) {
  // Each call is kept in the order it was made, so a test reads the order of events.
  const calls: string[] = [];
  const runs: AgentContentRuns = {
    enabled: () => options.enabled ?? true,
    views: {
      openFor: (board, pointer) => {
        calls.push(`open ${board} ${pointer.document} ${pointer.type}`);
        return options.openFails === true
          ? Promise.reject(new IOError({ message: "the vault would not load it" }))
          : Promise.resolve();
      },
    },
    pool: () =>
      Promise.resolve({
        grant: (document, board, writer, block) => {
          calls.push(`grant ${document} ${board} ${writer.id} ${writer.agent} ${block}`);
          return Promise.resolve("token");
        },
        run: (token, document, planner, plan, input) => {
          calls.push(`run ${token} ${document} ${planner} ${plan} ${JSON.stringify(input)}`);
          return Promise.resolve(options.answer ?? { ok: true, edits: 4 });
        },
        revokeEditing: (document, board, block) => {
          calls.push(`revoke ${document} ${board} ${block}`);
          return Promise.resolve();
        },
      }),
  };
  return { runs, calls };
}

Deno.test("agent content run: the plan runs under the agent's own writer on a token for that block, then the token goes", async () => {
  const { runs, calls } = recording();
  const answer = await agentContentRun(runs, question(), "agent-7");
  assertEquals(answer, {
    owner: "tables",
    type: "dataset",
    on: true,
    allowed: true,
    result: { ok: true, edits: 4 },
  });
  assertEquals(calls, [
    `open ${BOARD} ${ASSET} dataset`,
    `grant ${ASSET} ${BOARD} agent:agent-7 true t1`,
    `run token ${ASSET} tables row.add {"cells":[{"column":"Name","value":"Gamma"}]}`,
    `revoke ${ASSET} ${BOARD} t1`,
  ]);
});

Deno.test("agent content run: a plugin that is off or outside the groups is refused before anything opens", async () => {
  const off = recording({ enabled: false });
  assertEquals(await agentContentRun(off.runs, question(), "a"), {
    owner: "tables",
    type: "dataset",
    on: false,
    allowed: false,
  });
  const outside = recording();
  assertEquals(await agentContentRun(outside.runs, question({ groups: ["diagrams"] }), "a"), {
    owner: "tables",
    type: "dataset",
    on: true,
    allowed: false,
  });
  // A kind that takes no content has no owner.
  const sticky = recording();
  const none = await agentContentRun(sticky.runs, question({ kind: "sticky" }), "a");
  assertEquals([none.owner, none.type, none.on], [null, null, false]);
  assertEquals([off.calls, outside.calls, sticky.calls], [[], [], []]);
});

Deno.test("agent content run: a plan's refusal is answered by its reason, and the token goes either way", async () => {
  const refused = recording({
    answer: { ok: false, error: new ContentEditError("bad_edit", "no row 9-z") },
  });
  const answer = await agentContentRun(refused.runs, question(), null);
  assertEquals(answer.result, { ok: false, edits: 0, reason: "bad_edit", message: "no row 9-z" });
  assert(refused.calls.at(-1)?.startsWith("revoke"));
  // An agent with no key is its own name, as in its first content (ADR-0505), never a shared one.
  assert(
    refused.calls.some((call) => call.includes(`agent:${question()["by"]}`)),
    "an agent with no id",
  );
  const token = recording({ answer: { ok: false, error: new ContentTokenRefused("revoked") } });
  const tokenAnswer = await agentContentRun(token.runs, question(), "a");
  assertEquals(tokenAnswer.result?.reason, "token");
});

Deno.test("agent content run: a document that will not open fails the run and grants nothing", async () => {
  const { runs, calls } = recording({ openFails: true });
  await assertRejects(() => agentContentRun(runs, question(), "a"), IOError);
  assertEquals(calls.length, 1);
});

Deno.test("agent content run: hostile questions are refused by the schema before anything is touched", async () => {
  const { runs, calls } = recording();
  const hostile: unknown[] = [
    null,
    "run",
    [],
    question({ board: "../escape" }),
    question({ asset: "x".repeat(26) }),
    question({ block: "b/../x" }),
    question({ plan: "row add" }),
    question({ plan: "x".repeat(400) }),
    question({ groups: "tables" }),
    question({ extra: true }),
  ];
  for (const input of hostile) {
    await assertRejects(
      () => agentContentRun(runs, input, "a"),
      Error,
      undefined,
      JSON.stringify(input)?.slice(0, 60),
    );
  }
  assertEquals(calls, []);
});

Deno.test("agent content run: the vault runner takes it by its name only, and with no parts it is refused", async () => {
  const { runs, calls } = recording();
  const keys: Pick<AgentKeys, "run"> = {
    run: () => Promise.reject(new IOError({ message: "not an agent command" })),
  };
  const run = keyedVaultRunner(keys, {
    runAgentCommand: () => Promise.reject(new IOError({ message: "not this" })),
    contentRuns: runs,
  });
  const answer = await run(AGENT_CONTENT_RUN, question(), BOARD, "agent-7");
  assert(Object(answer).allowed === true);
  assertEquals(calls.length, 4);
  const without = keyedVaultRunner(keys, { runAgentCommand: () => Promise.resolve(null) });
  await assertRejects(() => without(AGENT_CONTENT_RUN, question(), BOARD, "a"), Error);
});

Deno.test("agent content run: a kept write is told to the boards that show it, once, with the agent's name", async () => {
  const told: ContentWrite[] = [];
  const { runs } = recording();
  const watched: AgentContentRuns = {
    ...runs,
    written: (write) => {
      told.push(write);
      return Promise.resolve();
    },
  };
  await agentContentRun(watched, question({ by: "Research" }), "agent-7");
  assertEquals(told, [{
    board: BOARD,
    block: "t1",
    asset: ASSET,
    plan: "row.add",
    by: "Research",
    edits: 4,
  }]);
  // A write that made no edit, and a refused one, are told to no one.
  const none = recording({ answer: { ok: true, edits: 0 } });
  const refused = recording({
    answer: { ok: false, error: new ContentEditError("bad_edit", "no row") },
  });
  for (const each of [none, refused]) {
    const watching: AgentContentRuns = {
      ...each.runs,
      written: (write) => {
        told.push(write);
        return Promise.resolve();
      },
    };
    await agentContentRun(watching, question(), "a");
  }
  assertEquals(told.length, 1);
});

Deno.test("agent content run: a failure telling the boards is logged and never fails the write", async () => {
  const { runs } = recording();
  const failing: AgentContentRuns = {
    ...runs,
    written: () => Promise.reject(new IOError({ message: "the activity stream is gone" })),
  };
  const lines: string[] = [];
  const restore = routeErrorLog((line) => lines.push(line));
  try {
    const answer = await agentContentRun(failing, question(), "a");
    assertEquals(answer.result, { ok: true, edits: 4 });
  } finally {
    restore();
  }
  assert(lines.length > 0, "the failure was logged");
});

Deno.test("agent content writer: one writer for an agent in every path, keyed by its key or else its name", () => {
  assertEquals(agentContentWriter("agent-7", "Research"), { id: "agent:agent-7", agent: true });
  // A keyless agent is its own name, so two such agents are two writers and never one shared id.
  assertEquals(agentContentWriter(null, "Research"), { id: "agent:Research", agent: true });
  assert(agentContentWriter(null, "A").id !== agentContentWriter(null, "B").id);
  // The id stays within its bound whatever the name.
  assertEquals(agentContentWriter(null, "x".repeat(500)).id.length, 128);
  assertEquals(agentContentWriter("k".repeat(500), "n").id.length, 128);
});

Deno.test("agent content run: a session that may no longer land the write is refused where it is asked, with nothing written", async () => {
  const why = "this session has ended";
  // Asked three times, at the door, before the grant and before the write: the session says no at
  // the first, second or third; what was done before it is undone and what is after is never done.
  for (const asked of [1, 2, 3]) {
    const { runs, calls } = recording();
    const ticket = new SteerableTicket();
    ticket.onCheck = (count) => void (ticket.why = count >= asked ? why : null);
    const answer = await agentContentRun(runs, question(), "agent-7", ticket);
    assertEquals(answer.allowed, true);
    assertEquals(answer.result, { ok: false, edits: 0, reason: "token", message: why });
    assert(!calls.some((call) => call.startsWith("run ")), `asked ${asked}: nothing was written`);
    // A token granted is always taken back, and none is granted before the third question.
    const granted = calls.some((call) => call.startsWith("grant "));
    assertEquals(granted, asked === 3, `asked ${asked}`);
    assertEquals(calls.some((call) => call.startsWith("revoke ")), granted);
    assertEquals(ticket.checks.length, asked);
  }
});

Deno.test("agent content run: a session that stays as it was runs the plan, asked at each step", async () => {
  const { runs, calls } = recording();
  const ticket = new SteerableTicket();
  const answer = await agentContentRun(runs, question(), "agent-7", ticket);
  assertEquals(answer.result, { ok: true, edits: 4 });
  assertEquals(ticket.checks, [BOARD, BOARD, BOARD]);
  assert(calls.some((call) => call.startsWith("run ")));
});
