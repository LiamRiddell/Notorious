/**
 * @module
 * What a step is about (stepDetail.ts and `RunProgress.touch`, agent chat step 9, ADR-0540): the
 * registered tool a `call_tool` step ran, the ids of the blocks it names and a short label, told to
 * the page once while the step is open. Hostile paths: ids that are paths or prototype names,
 * 10,000 ids, arguments that are not an object, a name with hidden characters, a call for a tool
 * the session does not offer, and a step that is told twice or after it ended.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { MAX_STEP_IDS } from "@notorious/protocol/runProgress";
import { type RunEventOut, RunProgress } from "../src/runProgress.ts";
import {
  idsOf,
  kindOf,
  labelOf,
  MAX_BATCH_COMMANDS,
  MAX_LABEL,
  stepDetailOf,
} from "../src/stepDetail.ts";
import { toolCallOf } from "../src/agentToolCalls.ts";
import { type AgentRunParts, type AgentRunSession, runAgent } from "../src/agentRun.ts";
import type { TurnReport, TurnSource } from "../src/turnSourcePort.ts";

const RUN = "run-abcdefgh-2";

Deno.test("step detail: ids come from id, ids, from, to and parent, each once, in order", () => {
  assertEquals(idsOf({ id: "a", ids: ["b", "a", "c"], from: "d", to: "e", parent: "f" }), {
    ids: ["a", "d", "e", "f", "b", "c"],
    total: 6,
  });
  assertEquals(idsOf({ ids: [] }), { ids: [], total: 0 });
  assertEquals(idsOf({}), { ids: [], total: 0 });
});

Deno.test("step detail: hostile: ids that are not plain, not strings or past the limit are left out", () => {
  const hostile = ["../../x", "a b", "", "x".repeat(65), "a/b", "<script>", 5, null, {}, ["a"]];
  assertEquals(idsOf({ ids: hostile, id: "ok" }), { ids: ["ok"], total: 1 });
  for (const argument of [null, undefined, 5, "text", [], ["a"], true]) {
    assertEquals(idsOf(argument), { ids: [], total: 0 });
  }
  const many = Array.from({ length: 10_000 }, (_, place) => `b${place}`);
  const read = idsOf({ ids: many });
  assertEquals(read.ids.length, MAX_STEP_IDS);
  assertEquals(read.total, 10_000);
});

Deno.test("step detail: hostile: a prototype name is an id or a label like any other, and the prototype is never read", () => {
  for (const word of PROTOTYPE_WORDS) {
    const plain = idsOf({ ids: [word] });
    assertEquals(plain.total, /^[A-Za-z0-9_-]+$/.test(word) ? 1 : 0, word);
  }
  const inherited = Object.create({ id: "stolen", name: "stolen", kind: "frame" });
  assertEquals(idsOf(inherited), { ids: [], total: 0 });
  assertEquals(labelOf(inherited), "");
  assertEquals(kindOf(inherited), "");
});

Deno.test("step detail: a batch names its blocks inside its commands, and they are read like any other ids (#3844)", () => {
  const batch = {
    board: "B1",
    commands: [
      { command: "board.block.move", input: { id: "a", x: 1 } },
      { command: "board.block.reparent", input: { id: "a", parent: "f1" } },
      { command: "board.block.delete", input: { ids: ["b", "c"] } },
    ],
  };
  assertEquals(idsOf(batch), { ids: ["a", "f1", "b", "c"], total: 4 });
  assertEquals(stepDetailOf("board_batch", "Batch", batch).ids, ["a", "f1", "b", "c"]);
});

Deno.test("step detail: hostile: a batch with commands that are not objects, inputs that are not objects or ids that are not plain names nothing", () => {
  const odd = {
    commands: [
      null,
      "x",
      7,
      [],
      { input: "a" },
      { input: ["a"] },
      { input: { id: "has space" } },
      { input: { id: 5, ids: "b" } },
      { command: "board.block.move" },
    ],
  };
  assertEquals(idsOf(odd), { ids: [], total: 0 });
  assertEquals(idsOf({ commands: "a" }), { ids: [], total: 0 });
  // An inherited field is not the batch's own, and a prototype word is an id like any other.
  assertEquals(idsOf(Object.create({ commands: [{ input: { id: "a" } }] })), { ids: [], total: 0 });
  assertEquals(idsOf({ commands: [{ input: { id: "__proto__" } }] }).ids, ["__proto__"]);
});

Deno.test("step detail: hostile: a batch of a million commands is read as far as the limit and no further", () => {
  const commands = Array.from(
    { length: 1_000_000 },
    (_, place) => ({ input: { id: `b${place}` } }),
  );
  const started = performance.now();
  const read = idsOf({ commands });
  assertEquals(read.total, MAX_BATCH_COMMANDS);
  assertEquals(read.ids.length, MAX_STEP_IDS);
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

Deno.test("step detail: a label is one clean line cut to 40 characters, from name, title or query", () => {
  assertEquals(labelOf({ name: "Plan" }), "Plan");
  assertEquals(labelOf({ title: "Two\nlines\t here" }), "Two lines here");
  assertEquals(labelOf({ query: "x".repeat(100) }).length, MAX_LABEL);
  assertEquals(labelOf({ name: "  ", title: "Second" }), "Second");
  assertEquals(labelOf({ name: "a‮b​c" }), "abc");
  assertEquals(labelOf({ name: "<img src=x onerror=alert(1)>" }), "<img src=x onerror=alert(1)>");
  assertEquals(labelOf({ name: 5 }), "");
  assertEquals(labelOf("text"), "");
});

Deno.test("step detail: a kind is a plain word or nothing", () => {
  assertEquals(kindOf({ kind: "sticky" }), "sticky");
  for (const bad of ["a b", "x".repeat(25), "", 5, "../x", "frame;drop"]) {
    assertEquals(kindOf({ kind: bad }), "");
  }
});

Deno.test("step detail: the title is one line cut to 80 characters", () => {
  const detail = stepDetailOf("board_block_move", `Move\na ${"b".repeat(200)}`, { id: "a" });
  assertEquals(detail.tool, "board_block_move");
  assert(detail.title.length <= 80);
  assertFalse(detail.title.includes("\n"));
});

const TOOLS = [{
  name: "board_block_move",
  title: "Move a block",
  description: "",
  inputSchema: {},
}];

Deno.test("step detail: call_tool names a tool the session offers, and nothing else does", () => {
  const call = (name: string, args: unknown) => ({
    id: "c1",
    name: "call_tool",
    arguments: JSON.stringify({ name, arguments: args }),
  });
  assertEquals(
    toolCallOf(TOOLS, call("board_block_move", { id: "a" }))?.tool.title,
    "Move a block",
  );
  assertEquals(toolCallOf(TOOLS, call("board_block_delete", {})), null);
  assertEquals(toolCallOf(TOOLS, call("__proto__", {})), null);
  assertEquals(toolCallOf(TOOLS, { id: "c", name: "describe_tool", arguments: "{}" }), null);
  assertEquals(toolCallOf(TOOLS, { id: "c", name: "call_tool", arguments: "{" }), null);
  assertEquals(toolCallOf(TOOLS, { id: "c", name: "call_tool", arguments: "[]" }), null);
});

/**
 * A run's progress and the events it told.
 */
function progress() {
  const told: RunEventOut[] = [];
  return { told, run: new RunProgress(RUN, (event) => told.push(event)) };
}

const DETAIL = stepDetailOf("board_block_move", "Move a block", { ids: ["a", "b"] });

Deno.test("run progress: a step's detail is told once, only while the step is open, after its start", () => {
  const { told, run } = progress();
  run.touch("c1", DETAIL);
  assertEquals(told.length, 0);
  run.hear({ type: "step.start", callId: "c1", name: "call_tool", count: 1 });
  run.touch("c1", DETAIL);
  run.touch("c1", DETAIL);
  assertEquals(told.map((event) => event.name), ["run.step.start", "run.step.touch"]);
  assertEquals(told[1]?.data["ids"], ["a", "b"]);
  assertEquals(told[1]?.data["step"], "c1");
  run.hear({ type: "step.end", callId: "c1", outcome: "done", sentence: "" });
  run.touch("c1", DETAIL);
  run.finish({ outcome: "answered", code: null });
  run.touch("c1", DETAIL);
  assertEquals(told.map((event) => event.name), [
    "run.step.start",
    "run.step.touch",
    "run.step.end",
    "run.end",
  ]);
  assertEquals(told.map((event) => event.data["at"]), [1, 2, 3, 4]);
});

Deno.test("run progress: the words before a step's detail are sent first", () => {
  const { told, run } = progress();
  run.hear({ type: "step.start", callId: "c1", name: "call_tool", count: 1 });
  run.hear({ type: "text", text: "Moving." });
  run.touch("c1", DETAIL);
  assertEquals(told.map((event) => event.name), ["run.step.start", "run.text", "run.step.touch"]);
});

/**
 * Plays `play` as a turn, with the session offering `TOOLS`; answers the events the run told.
 */
async function runWithTools(
  play: (report: (report: TurnReport) => void) => void,
  fail = false,
): Promise<readonly RunEventOut[]> {
  // The run reports what a model would, and the session offers the one tool.
  const told: RunEventOut[] = [];
  const source: TurnSource = {
    available: true,
    start: (_call, onReport) => {
      queueMicrotask(() => play(onReport));
      return { answer: () => {}, stop: () => {} };
    },
  };
  const session: AgentRunSession = {
    name: "gpt (built-in agent)",
    thread: "T1",
    board: null,
    tools: () => Promise.resolve(TOOLS),
    call: () =>
      fail
        ? Promise.reject(new TypeError("the tool broke"))
        : Promise.resolve({ text: "moved", refusal: null }),
    close: () => Promise.resolve(),
  };
  const parts: AgentRunParts = {
    credentials: () =>
      Promise.resolve({ endpoint: "https://models.example.com/v1", model: "gpt", key: null }),
    blocks: () => Promise.resolve([]),
    turns: source,
    open: () => Promise.resolve(session),
    keep: () => Promise.resolve(),
    progress: (_run, event) => told.push(event),
  };
  await runAgent(parts, { model: "m1", question: "Hi", board: null, ids: [], run: RUN });
  return told;
}

Deno.test("run progress: a call_tool call tells which tool it ran and the blocks it named, before the step ends", async () => {
  // The first call names a tool the session offers, so its detail is told before the step ends.
  const told = await runWithTools((report) => {
    report({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "call_tool", count: 1 },
    });
    report({
      kind: "tool",
      callId: "c1",
      name: "call_tool",
      input: { name: "board_block_move", arguments: { ids: ["a", "b", "c"], x: 1, y: 2 } },
    });
    report({
      kind: "event",
      event: { type: "step.end", callId: "c1", outcome: "done", sentence: "" },
    });
    report({ kind: "ended", outcome: "answered", code: null });
  });
  const names = told.map((event) => event.name);
  assert(names.indexOf("run.step.touch") > names.indexOf("run.step.start"));
  const touch = told.find((event) => event.name === "run.step.touch");
  assertEquals(touch?.data["tool"], "board_block_move");
  assertEquals(touch?.data["title"], "Move a block");
  assertEquals(touch?.data["ids"], ["a", "b", "c"]);
  assertEquals(touch?.data["total"], 3);
});

Deno.test("run progress: a call for a tool the session does not offer, or a describe call, tells no detail", async () => {
  const told = await runWithTools((report) => {
    for (
      const [id, name, input] of [
        ["c1", "call_tool", { name: "board_block_remove_all", arguments: {} }],
        ["c2", "describe_tool", { name: "board_block_move" }],
        ["c3", "call_tool", "not an object"],
      ] as const
    ) {
      report({ kind: "event", event: { type: "step.start", callId: id, name, count: 1 } });
      report({ kind: "tool", callId: id, name, input });
      report({
        kind: "event",
        event: { type: "step.end", callId: id, outcome: "refused", sentence: "No." },
      });
    }
    report({ kind: "ended", outcome: "answered", code: null });
  });
  assertFalse(told.some((event) => event.name === "run.step.touch"));
});

Deno.test("run progress: a tool that throws still tells its detail and the run ends once", async () => {
  const told = await runWithTools((report) => {
    report({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "call_tool", count: 1 },
    });
    report({
      kind: "tool",
      callId: "c1",
      name: "call_tool",
      input: { name: "board_block_move", arguments: { id: "a" } },
    });
    report({ kind: "ended", outcome: "answered", code: null });
  }, true);
  assertEquals(told.filter((event) => event.name === "run.step.touch").length, 1);
  assertEquals(told.filter((event) => event.name === "run.end").length, 1);
});
