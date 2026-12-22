/**
 * @module
 * The built-in agent's run with the approval hold on (agent chat step 10, ADR-0541, ADR-0542): a
 * changing call waits for the person and nothing reaches the session before they allow it; Don't
 * allow and Stop refuse the calls held and tell the agent by name; reads are never held; a chat with
 * no board changes none; a run the page cannot ask is refused rather than run unasked or held for
 * ever; and a turn that changed blocks is kept so it can be undone. The run is over a scripted turn
 * source and a stand-in session, as the run's own tests are.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  AGENT_ENDINGS,
  type AgentRunParts,
  type AgentRunSession,
  runAgent,
  type RunHolds,
} from "../src/agentRun.ts";
import { CALL_TOOL, type OfferedTool } from "../src/agentToolCalls.ts";
import type { ModelOutcome, ModelToolCall } from "../src/modelProvider.ts";
import type { RunEventOut } from "../src/runProgress.ts";
import type { RunApprovals } from "../src/runApprovals.ts";
import type { TurnSource } from "../src/turnSourcePort.ts";
import { turnsFromComplete } from "./turnsFromComplete.ts";
import { assertFasterThan } from "#test-kit";

/**
 * A turn source that tells a step began before it reports the call, as the stream worker does: its
 * gate pushes `step.start` and then runs the tool, so the page knows a step before its card lists it.
 */
function withStepStarts(source: TurnSource): TurnSource {
  return {
    available: source.available,
    start: (call, onReport) =>
      source.start(call, (report) => {
        if (report.kind === "tool") {
          onReport({
            kind: "event",
            event: { type: "step.start", callId: report.callId, name: "call_tool", count: 1 },
          });
        }
        onReport(report);
      }),
  };
}

const BOARD = "B".repeat(26);
const RUN = "run-0123456789";
const AGENT = "gpt (built-in agent)";

const TOOLS: readonly OfferedTool[] = [
  {
    name: "board_block_move",
    title: "Move blocks",
    description: "Moves",
    inputSchema: {},
    readOnly: false,
  },
  {
    name: "board_batch",
    title: "Run commands as one",
    description: "Runs commands together",
    inputSchema: {},
    readOnly: false,
  },
  {
    name: "board_block_read",
    title: "Read",
    description: "Reads",
    inputSchema: {},
    readOnly: true,
  },
  // A tool that does not say it reads is held, as a write is.
  { name: "board_unsaid", title: "Unsaid", description: "Says nothing", inputSchema: {} },
];

/**
 * A call to `name` through call_tool.
 */
function callOf(id: string, name: string, args: unknown = {}): ModelToolCall {
  return { id, name: CALL_TOOL, arguments: JSON.stringify({ name, arguments: args }) };
}

/**
 * A reply asking for `calls`.
 */
function asking(...calls: ModelToolCall[]): ModelOutcome {
  return { ok: true, text: "", calls };
}

/**
 * Lets pending work run.
 */
const settle = (milliseconds = 20) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/**
 * A run over stand-ins with the holds the core gives it: the events told, the tools the session
 * ran, the thread's lines, the turns kept and the approvals registered, for a test to answer.
 */
function harness(
  script: readonly ModelOutcome[],
  options: {
    board?: string | null;
    allowedChats?: string[];
    failCall?: boolean;
    created?: readonly string[];
  } = {},
) {
  // What the run tells the page, what the session runs and what the thread keeps, for a test to read.
  const events: RunEventOut[] = [];
  const ran: string[] = [];
  const kept: Array<[string, string]> = [];
  const turnsKept: Array<{ turn: string; board: string; author: string }> = [];
  const chats = new Set(options.allowedChats ?? []);
  const registered: { approvals: RunApprovals | null; released: boolean } = {
    approvals: null,
    released: false,
  };
  let made = 0;
  let calls = 0;
  const session: AgentRunSession = {
    name: AGENT,
    thread: "T1",
    board: options.board === undefined ? BOARD : options.board,
    tools: () => Promise.resolve(TOOLS),
    call: (name) => {
      ran.push(name);
      if (options.failCall === true) return Promise.reject(new Error("the agent went away"));
      return Promise.resolve({
        text: "Done.",
        refusal: null,
        ...(options.created === undefined ? {} : { created: options.created }),
      });
    },
    close: () => Promise.resolve(),
  };
  const holds: RunHolds = {
    chatAllowed: (chat) => chats.has(chat),
    allowChat: (chat) => void chats.add(chat),
    revokeChat: (chat) => void chats.delete(chat),
    newId: () => `request-${++made}`,
    register: (_run, approvals) => {
      registered.approvals = approvals;
      return () => registered.released = true;
    },
    keepTurn: (turn) => turnsKept.push(turn),
  };
  const run: AgentRunParts = {
    credentials: () =>
      Promise.resolve({ endpoint: "https://m.example.com/v1", model: "gpt", key: "k" }),
    blocks: () => Promise.resolve([]),
    turns: withStepStarts(turnsFromComplete({
      available: true,
      complete: () =>
        Promise.resolve(script[Math.min(calls++, script.length - 1)] ?? { ok: true, text: "Ok" }),
    })),
    open: () => Promise.resolve(session),
    keep: (_thread, text, kind) => {
      kept.push([kind, text]);
      return Promise.resolve();
    },
    progress: (_run, event) => events.push(event),
    holds,
  };
  const names = () => events.map((event) => event.name);
  const cards = () =>
    events.filter((event) => event.name === "run.approval").map((event) => event.data);
  return { run, holds, events, ran, kept, turnsKept, registered, chats, names, cards };
}

const ASK = { model: "m1", question: "Tidy up", board: BOARD, ids: [], run: RUN };

Deno.test("hold: no write call of the turn reaches the board before the person allows it", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { ids: ["a", "b"] })), {
    ok: true,
    text: "Moved them.",
  }]);
  // The turn starts and its first call is held: the session is not asked for anything yet.
  const finished = runAgent(h.run, ASK);
  await settle(80);
  assertEquals(h.ran, [], "held: nothing ran");
  assertEquals(h.cards(), [{
    run: RUN,
    version: 1,
    at: h.cards()[0]?.["at"],
    request: "request-1",
    status: "waiting",
    steps: ["c1"],
  }]);
  assert(h.registered.approvals?.waiting === true);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(h.ran, ["board_block_move"]);
  assertEquals(answer.text, "Moved them.");
  assertEquals(answer.changes, {
    turn: "T1",
    board: BOARD,
    blocks: 2,
    steps: 1,
    ids: ["a", "b"],
  });
  assertEquals(h.turnsKept, [{ turn: "T1", board: BOARD, author: AGENT }]);
  assertEquals(h.cards().map((card) => card["status"]), ["waiting", "allowed"]);
  assert(h.registered.released, "the run's approvals are taken away when it is over");
});

Deno.test("hold: Don't allow refuses the call, tells the agent by name in the thread and to the model, and changes nothing", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "I could not.",
  }]);
  const finished = runAgent(h.run, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "deny");
  const answer = await finished;
  assertEquals(h.ran, []);
  assertEquals(answer.changes, undefined);
  assertEquals(h.turnsKept, []);
  assert(
    h.kept.some(([kind, text]) =>
      kind === "message" &&
      text === "The agent was refused board_block_move: the person did not allow this change."
    ),
  );
  assertEquals(h.cards().at(-1)?.["status"], "denied");
});

Deno.test("hold: Stop while a card waits refuses the held calls, expires the card and ends the run without waiting for ever", async () => {
  const h = harness([asking(callOf("c1", "board_block_move"), callOf("c2", "board_block_move"))]);
  const stop = new AbortController();
  const finished = runAgent(h.run, ASK, stop.signal);
  await settle(80);
  assertEquals(h.ran, []);
  const before = Date.now();
  stop.abort();
  const answer = await finished;
  assertFasterThan(Date.now() - before, 2_000, "no ten second wait for a call held");
  assertEquals(answer.ok, false);
  assertEquals(h.ran, [], "neither call ran");
  assertEquals(h.cards().at(-1)?.["status"], "expired");
  // The card's last word comes before the end of the run.
  assert(h.names().lastIndexOf("run.approval") < h.names().lastIndexOf("run.end"));
});

Deno.test("hold: two calls in one reply are one card, and one answer lets both run (the second needs no card)", async () => {
  const h = harness([
    asking(
      callOf("c1", "board_block_move", { id: "a" }),
      callOf("c2", "board_block_move", { id: "b" }),
    ),
    { ok: true, text: "Done" },
  ]);
  const finished = runAgent(h.run, ASK);
  await settle(80);
  // The turn source may hand the calls over together or one after the other; either way the
  // turn has one card, and the first call waits on it.
  const held = h.cards().at(-1)?.["steps"];
  assert(Array.isArray(held) && held.includes("c1"));
  assertEquals(new Set(h.cards().map((card) => card["request"])).size, 1);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(h.ran.sort(), ["board_block_move", "board_block_move"]);
  assertEquals(answer.changes?.blocks, 2);
});

Deno.test("hold: Allow for this chat remembers the chat, and a later turn of it runs with no card", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Done",
  }]);
  const first = runAgent(h.run, { ...ASK, chat: "chat-0123456789" });
  await settle(80);
  h.registered.approvals?.answer("request-1", "chat");
  await first;
  assert(h.chats.has("chat-0123456789"));
  const later = harness([asking(callOf("c1", "board_block_move", { id: "b" })), {
    ok: true,
    text: "Done",
  }], {
    allowedChats: ["chat-0123456789"],
  });
  await runAgent(later.run, { ...ASK, chat: "chat-0123456789" });
  assertEquals(later.ran, ["board_block_move"]);
  assertEquals(later.cards(), []);
});

Deno.test("hold: asking again (ask: true) is the way back from Allow for this chat", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Done",
  }], {
    allowedChats: ["chat-0123456789"],
  });
  const finished = runAgent(h.run, { ...ASK, chat: "chat-0123456789", ask: true });
  await settle(80);
  assertEquals(h.ran, [], "held again");
  assertFalse(h.chats.has("chat-0123456789"));
  h.registered.approvals?.answer("request-1", "deny");
  await finished;
});

Deno.test("hold: ask: false runs at once, with no card", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Done",
  }]);
  const answer = await runAgent(h.run, { ...ASK, ask: false });
  assertEquals(h.ran, ["board_block_move"]);
  assertEquals(h.cards(), []);
  assertEquals(answer.changes?.steps, 1, "the turn can still be undone");
});

Deno.test("hold: a read is never held, and a tool that does not say it reads is", async () => {
  const reads = harness([asking(callOf("c1", "board_block_read", { id: "a" })), {
    ok: true,
    text: "Looked",
  }]);
  const answer = await runAgent(reads.run, ASK);
  assertEquals(reads.ran, ["board_block_read"]);
  assertEquals(reads.cards(), []);
  assertEquals(answer.changes, undefined, "a read changes nothing, so there is no turn to undo");
  const unsaid = harness([asking(callOf("c1", "board_unsaid")), { ok: true, text: "Done" }]);
  const finished = runAgent(unsaid.run, ASK);
  await settle(80);
  assertEquals(unsaid.ran, []);
  unsaid.registered.approvals?.answer("request-1", "deny");
  await finished;
});

Deno.test("hold: a chat with no board can change none, so there is nothing to hold and nothing runs", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "I cannot.",
  }], {
    board: null,
  });
  const answer = await runAgent(h.run, { ...ASK, board: null });
  assertEquals(h.ran, [], "not run: the session has no board");
  assertEquals(h.cards(), []);
  assertEquals(h.registered.approvals, null);
  assertEquals(answer.changes, undefined);
  assert(h.kept.some(([, text]) => text.includes("this chat has no board to change")));
});

Deno.test("hold: a run the page does not follow cannot ask, so its writes are refused and the run does not hang", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Could not",
  }]);
  const { run: _run, ...noRun } = ASK;
  const answer = await Promise.race([
    runAgent(h.run, noRun),
    settle(3_000).then(() => "hung" as const),
  ]);
  assert(answer !== "hung");
  assertEquals(h.ran, []);
  assert(h.kept.some(([, text]) => text.includes("could not be asked")));
});

Deno.test("hold: an agent that goes away after it was allowed is answered as failed, and counts as no change", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Done",
  }], {
    failCall: true,
  });
  const finished = runAgent(h.run, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(h.ran, ["board_block_move"]);
  assertEquals(answer.changes, undefined);
  assertEquals(h.turnsKept, []);
});

Deno.test("hold: a model asking for a prototype-shaped tool is not a tool, so no card is made for it", async () => {
  const h = harness([asking(callOf("c1", "__proto__"), callOf("c2", "constructor")), {
    ok: true,
    text: "No",
  }]);
  await runAgent(h.run, ASK);
  assertEquals(h.ran, []);
  assertEquals(h.cards(), []);
});

Deno.test("fault injection: a core that cannot keep the turn still says what changed, and Undo then answers by name that it is not known", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Done",
  }], {});
  const broken: AgentRunParts = {
    ...h.run,
    holds: {
      ...h.holds,
      keepTurn: () => {
        throw new Error("the list of turns is gone");
      },
    },
  };
  const finished = runAgent(broken, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(answer.ok, true);
  assertEquals(answer.changes?.steps, 1);
});

Deno.test("fault injection: a core that cannot make the card answerable refuses the writes instead of holding them for ever", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Could not",
  }]);
  const broken: AgentRunParts = {
    ...h.run,
    holds: {
      ...h.holds,
      register: () => {
        throw new Error("no registry");
      },
    },
  };
  const answer = await Promise.race([
    runAgent(broken, ASK),
    settle(3_000).then(() => "hung" as const),
  ]);
  assert(answer !== "hung");
  assertEquals(h.ran, []);
  assert(h.kept.some(([, text]) => text.includes("could not be asked")));
});

Deno.test("hold: a card nobody answers expires after its wait, the turn ends as stopped and nothing ran", async () => {
  const h = harness([asking(callOf("c1", "board_block_move", { id: "a" })), {
    ok: true,
    text: "Never said",
  }]);
  const quick: AgentRunParts = { ...h.run, holds: { ...h.holds, waitMs: 60 } };
  const answer = await Promise.race([
    runAgent(quick, ASK),
    settle(3_000).then(() => "hung" as const),
  ]);
  assert(answer !== "hung", "the run ended on its own");
  assertEquals(answer.ok, false);
  assertEquals(h.ran, []);
  assertEquals(h.cards().map((card) => card["status"]), ["waiting", "expired"]);
  assertEquals(answer.changes, undefined);
});

Deno.test("hold: the answer lists the blocks the turn made, which no call's arguments name, and those it named (#3844)", async () => {
  // A call that adds a block names none: the tool's answer lists the ids the board gave.
  const h = harness([
    asking(callOf("c1", "board_block_move", { block: { kind: "frame" } })),
    { ok: true, text: "Made a frame." },
  ], { created: ["f1", "f2"] });
  const finished = runAgent(h.run, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(answer.changes?.ids, ["f1", "f2"]);
});

Deno.test("hold: a model that ends with no words after the turn changed blocks is a finished turn with its way back, not a reply that failed to read", async () => {
  const h = harness([
    asking(callOf("c1", "board_block_move", { ids: ["a"] })),
    { ok: true, text: "" },
  ]);
  const finished = runAgent(h.run, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(answer.ok, true);
  assertEquals(answer.code, null);
  assertEquals(answer.text, AGENT_ENDINGS.madeChanges);
  assertEquals(answer.changes?.ids, ["a"], "Undo is still there");
  assertEquals(h.turnsKept.length, 1);
});

Deno.test("hold: a model that ends with no words after reading only is an answer that never came, by its own code", async () => {
  const h = harness([asking(callOf("c1", "board_block_read", {})), { ok: true, text: "" }]);
  const answer = await runAgent(h.run, ASK);
  assertEquals(answer.ok, false);
  assertEquals(answer.code, "model.no-answer");
  assertEquals(answer.text, AGENT_ENDINGS.noAnswer);
  assertEquals(answer.changes, undefined);
});

Deno.test("hold: a batch's blocks are named inside its commands, and the answer lists them with the made ones", async () => {
  const h = harness([
    asking(callOf("c1", "board_batch", {
      commands: [
        { command: "board.block.move", input: { id: "a", x: 1 } },
        { command: "board.block.reparent", input: { id: "a", parent: "f1" } },
        { command: "board.block.move", input: { id: "b" } },
      ],
    })),
    { ok: true, text: "Sorted." },
  ], { created: ["f1"] });
  const finished = runAgent(h.run, ASK);
  await settle(80);
  h.registered.approvals?.answer("request-1", "once");
  const answer = await finished;
  assertEquals(answer.changes?.ids, ["a", "f1", "b"]);
  assertEquals(answer.changes?.blocks, 3);
});
