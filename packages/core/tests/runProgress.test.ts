/**
 * @module
 * What the core tells the page while a run works (runProgress.ts, agent chat step 8, ADR-0538): the
 * model's words gathered into batches, steps told once and in order, every open step closed before
 * the end, and the end told exactly once, whatever the turn did. Hostile and real paths: a model
 * that repeats a step id, ends a step it never began, sends thousands of steps, words with
 * prototype names and script-shaped text, a worker that dies in the middle of a step, a person who
 * presses Stop with a call waiting for approval, a source that ends without a word, and a model
 * that never stops talking.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_AGENT_ANSWER } from "@notorious/protocol";
import { MAX_RUN_STEPS, MAX_RUN_TEXT, RUN_PROGRESS_VERSION } from "@notorious/protocol/runProgress";
import { pieces, type RunEventOut, runOf, RunProgress, TEXT_BATCH_MS } from "../src/runProgress.ts";
import { type AgentRunParts, type AgentRunSession, runAgent } from "../src/agentRun.ts";
import type { TurnReport, TurnSource } from "../src/turnSourcePort.ts";

const RUN = "run-abcdefgh-1";

/**
 * A run's progress and the events it told.
 */
function progress() {
  const told: RunEventOut[] = [];
  return { told, run: new RunProgress(RUN, (event) => told.push(event)) };
}

/**
 * The names of the events told, in order.
 */
function names(told: readonly RunEventOut[]): string[] {
  return told.map((event) => event.name);
}

/**
 * Waits past one batch of words.
 */
function pastBatch(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, TEXT_BATCH_MS + 40));
}

Deno.test("run progress: words are gathered and sent as one event, numbered from 1 with the version", async () => {
  const { told, run } = progress();
  for (const word of ["Hel", "lo ", "wor", "ld"]) run.hear({ type: "text", text: word });
  assertEquals(told.length, 0);
  await pastBatch();
  assertEquals(told.length, 1);
  assertEquals(told[0]?.name, "run.text");
  assertEquals(told[0]?.data, {
    run: RUN,
    version: RUN_PROGRESS_VERSION,
    at: 1,
    text: "Hello world",
  });
  run.finish({ outcome: "answered", code: null });
  assertEquals(told.at(-1)?.data["at"], 2);
});

Deno.test("run progress: a step never overtakes the words before it, and its end comes after it", () => {
  const { told, run } = progress();
  run.hear({ type: "text", text: "Moving it." });
  run.hear({ type: "step.start", callId: "c1", name: "board.block.move", count: 1 });
  run.hear({ type: "text", text: "Done." });
  run.hear({ type: "step.end", callId: "c1", outcome: "done", sentence: "" });
  run.finish({ outcome: "answered", code: null });
  assertEquals(names(told), ["run.text", "run.step.start", "run.text", "run.step.end", "run.end"]);
  assertEquals(told.map((event) => event.data["at"]), [1, 2, 3, 4, 5]);
});

Deno.test("run progress: the end closes every step still open, then ends once, and nothing follows it", () => {
  const { told, run } = progress();
  run.hear({ type: "step.start", callId: "a", name: "board.block.add", count: 1 });
  run.hear({ type: "step.start", callId: "b", name: "board.block.move", count: 2 });
  run.hear({ type: "step.end", callId: "a", outcome: "done", sentence: "" });
  run.finish({ outcome: "stopped", code: null });
  run.finish({ outcome: "failed", code: "model.unreachable" });
  run.hear({ type: "text", text: "late" });
  run.hear({ type: "step.start", callId: "c", name: "x", count: 3 });
  assertEquals(names(told), [
    "run.step.start",
    "run.step.start",
    "run.step.end",
    "run.step.end",
    "run.end",
  ]);
  assertEquals(told[3]?.data["step"], "b");
  assertEquals(told[3]?.data["outcome"], "closed");
  assertEquals(told[4]?.data["outcome"], "stopped");
  assert(run.ended);
});

Deno.test("run progress: a step id seen again, a step never begun and a second end are not told", () => {
  const { told, run } = progress();
  run.hear({ type: "step.end", callId: "ghost", outcome: "done", sentence: "" });
  run.hear({ type: "step.start", callId: "a", name: "x", count: 1 });
  run.hear({ type: "step.start", callId: "a", name: "x", count: 2 });
  run.hear({ type: "step.end", callId: "a", outcome: "refused", sentence: "Not allowed." });
  run.hear({ type: "step.end", callId: "a", outcome: "done", sentence: "" });
  run.hear({ type: "step.start", callId: "a", name: "x", count: 3 });
  run.hear({ type: "step.start", callId: "", name: "x", count: 1 });
  assertEquals(names(told), ["run.step.start", "run.step.end"]);
  assertEquals(told[1]?.data["outcome"], "refused");
});

Deno.test("run progress: a huge number of steps is told up to the limit and the rest are counted out", () => {
  const { told, run } = progress();
  for (let at = 0; at < 5_000; at++) {
    run.hear({ type: "step.start", callId: `call-${at}`, name: "board.block.add", count: at });
    run.hear({ type: "step.end", callId: `call-${at}`, outcome: "done", sentence: "" });
  }
  run.finish({ outcome: "step-limit", code: "agent.step-limit" });
  assertEquals(told.length, MAX_RUN_STEPS * 2 + 1);
  assertEquals(told.at(-1)?.name, "run.end");
});

Deno.test("run progress: words are cut to the answer's limit and to events of the limit's size, never between a character's halves", async () => {
  const { told, run } = progress();
  const emoji = "\u{1F600}";
  for (let sent = 0; sent < MAX_AGENT_ANSWER + 50_000; sent += 10_000) {
    run.hear({ type: "text", text: emoji.repeat(5_000) });
  }
  run.finish({ outcome: "answered", code: null });
  const words = told.filter((event) => event.name === "run.text").map((event) =>
    String(event.data["text"])
  );
  assertEquals(words.join("").length, MAX_AGENT_ANSWER);
  for (const piece of words) {
    assert(piece.length <= MAX_RUN_TEXT);
    // A piece never begins or ends with half of a character.
    assertFalse(/^[\udc00-\udfff]/.test(piece) || /[\ud800-\udbff]$/.test(piece));
  }
  await pastBatch();
});

Deno.test("run progress: pieces cuts at the limit and keeps every character", () => {
  assertEquals(pieces(""), []);
  assertEquals(pieces("abc", 2), ["ab", "c"]);
  assertEquals(pieces("a\u{1F600}b", 2), ["a", "\u{1F600}", "b"]);
  assertEquals(pieces("x".repeat(40_000)).map((piece) => piece.length), [16_000, 16_000, 8_000]);
});

Deno.test("run progress: hostile: prototype names and script-shaped text are words and step ids like any other", () => {
  const { told, run } = progress();
  const script = "<script>alert(1)</script>\u202e{{constructor}}";
  run.hear({ type: "text", text: script });
  for (const word of PROTOTYPE_WORDS) {
    run.hear({ type: "step.start", callId: word, name: word, count: 1 });
    run.hear({ type: "step.end", callId: word, outcome: "done", sentence: word });
  }
  run.finish({ outcome: "answered", code: null });
  assertEquals(told[0]?.data["text"], script);
  assertEquals(
    told.filter((event) => event.name === "run.step.start").length,
    new Set(PROTOTYPE_WORDS).size,
  );
  assertEquals(Object.getPrototypeOf(told[0]?.data), Object.prototype);
});

Deno.test("run progress: a waiting note and the model's capability notes are told as notes", () => {
  const { told, run } = progress();
  run.hear({ type: "waiting" });
  run.hear({ type: "notice", notice: "no-tools" });
  run.hear({ type: "notice", notice: "no-streaming" });
  assertEquals(told.map((event) => event.data["note"]), ["waiting", "no-tools", "no-streaming"]);
});

Deno.test("run progress: runOf reads an id and nothing else", () => {
  assertEquals(runOf("abcdefgh"), { run: "abcdefgh" });
  for (
    const bad of [
      undefined,
      null,
      5,
      {},
      "short",
      "has space here",
      "../../x/../../y",
      "x".repeat(65),
      "__proto__\n",
    ]
  ) {
    assertEquals(runOf(bad), {}, String(bad));
  }
});

/**
 * A turn source that plays `play` once the turn starts, with a handle that records Stop and the
 * answers to calls.
 */
function scripted(
  play: (report: (report: TurnReport) => void, handle: { stopped: boolean }) => void,
) {
  const handle = { stopped: false };
  const source: TurnSource = {
    available: true,
    start: (_call, onReport) => {
      queueMicrotask(() => play(onReport, handle));
      return { answer: () => {}, stop: () => void (handle.stopped = true) };
    },
  };
  return { source, handle };
}

/**
 * A run over `source` with a session that holds no tools, and the events it told under `RUN`.
 */
async function runOver(source: TurnSource, signal?: AbortSignal, follow = true) {
  const told: RunEventOut[] = [];
  let closed = 0;
  // A session with no tools, which counts how many times it is closed.
  const session: AgentRunSession = {
    name: "gpt (built-in agent)",
    thread: "T1",
    board: null,
    tools: () => Promise.resolve([]),
    call: () => Promise.resolve({ text: "", refusal: null }),
    close: () => {
      closed += 1;
      return Promise.resolve();
    },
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
  const answer = await runAgent(
    parts,
    { model: "m1", question: "Hi", board: null, ids: [], ...(follow ? { run: RUN } : {}) },
    signal,
  );
  return { answer, told, closes: closed };
}

Deno.test("run progress: a run tells its words, its steps and its end in order, and the answer holds the whole reply", async () => {
  const { source } = scripted((report) => {
    report({ kind: "event", event: { type: "text", text: "Adding " } });
    report({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "board.block.add", count: 1 },
    });
    report({
      kind: "event",
      event: { type: "step.end", callId: "c1", outcome: "done", sentence: "" },
    });
    report({ kind: "event", event: { type: "text", text: "a note." } });
    report({ kind: "ended", outcome: "answered", code: null });
  });
  const { answer, told } = await runOver(source);
  assertEquals(answer.text, "Adding a note.");
  assertEquals(names(told), ["run.text", "run.step.start", "run.step.end", "run.text", "run.end"]);
  assertEquals(told.at(-1)?.data["outcome"], "answered");
});

Deno.test("run progress: a run nobody follows tells nothing and still answers", async () => {
  const { source } = scripted((report) => {
    report({ kind: "event", event: { type: "text", text: "Hi" } });
    report({ kind: "ended", outcome: "answered", code: null });
  });
  const { answer, told } = await runOver(source, undefined, false);
  assertEquals(answer.text, "Hi");
  assertEquals(told, []);
});

Deno.test("run progress: Stop with a call waiting for approval closes its step and ends as stopped", async () => {
  const stop = new AbortController();
  const { source } = scripted((report, handle) => {
    report({
      kind: "event",
      event: { type: "step.start", callId: "held", name: "board.block.delete", count: 1 },
    });
    // The person presses Stop; the worker ends the turn without ever ending the held step.
    queueMicrotask(() => {
      stop.abort();
      assert(handle.stopped);
      report({ kind: "ended", outcome: "stopped", code: null });
    });
  });
  const { answer, told } = await runOver(source, stop.signal);
  assertFalse(answer.ok);
  assertEquals(names(told), ["run.step.start", "run.step.end", "run.end"]);
  assertEquals(told[1]?.data["outcome"], "closed");
  assertEquals(told[2]?.data["outcome"], "stopped");
});

Deno.test("run progress: a worker that dies in the middle of a step ends the run as failed, the step closed, the session closed", async () => {
  const { source } = scripted((report) => {
    report({ kind: "event", event: { type: "text", text: "Starting" } });
    report({
      kind: "event",
      event: { type: "step.start", callId: "c1", name: "board.block.add", count: 1 },
    });
    report({ kind: "ended", outcome: "failed", code: "model.unreachable" });
  });
  const { answer, told, closes } = await runOver(source);
  assertFalse(answer.ok);
  assertEquals(answer.code, "model.unreachable");
  assertEquals(names(told), ["run.text", "run.step.start", "run.step.end", "run.end"]);
  assertEquals(told.at(-1)?.data, {
    run: RUN,
    version: 1,
    at: 4,
    outcome: "failed",
    code: "model.unreachable",
  });
  assertEquals(closes, 1);
});

Deno.test("run progress: a run that throws before the turn still tells its end once", async () => {
  const told: RunEventOut[] = [];
  const parts: AgentRunParts = {
    credentials: () =>
      Promise.resolve({ endpoint: "https://models.example.com/v1", model: "gpt", key: null }),
    blocks: () => Promise.resolve([]),
    turns: { available: true, start: () => ({ answer: () => {}, stop: () => {} }) },
    open: () => Promise.reject(new TypeError("the session failed")),
    keep: () => Promise.resolve(),
    progress: (_run, event) => told.push(event),
  };
  let failed = false;
  try {
    await runAgent(parts, { model: "m1", question: "Hi", board: null, ids: [], run: RUN });
  } catch (error) {
    failed = error instanceof TypeError;
  }
  assert(failed);
  assertEquals(names(told), ["run.end"]);
  assertEquals(told[0]?.data["outcome"], "failed");
});

Deno.test("run progress: a source that never speaks and ends at once tells only the end", async () => {
  const { source } = scripted((report) =>
    report({ kind: "ended", outcome: "answered", code: null })
  );
  const { answer, told } = await runOver(source);
  assertFalse(answer.ok);
  assertEquals(names(told), ["run.end"]);
});

Deno.test("agent runs: a progress id that is running is refused by name, is free again after the run, and another window's id is its own", async () => {
  const { AgentRuns } = await import("../src/agentRuns.ts");
  const runs = new AgentRuns();
  let finish: () => void = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  const { source } = scripted((report) => {
    void held.then(() => report({ kind: "ended", outcome: "answered", code: null }));
  });
  const parts = (): AgentRunParts => ({
    credentials: () =>
      Promise.resolve({ endpoint: "https://models.example.com/v1", model: "gpt", key: null }),
    blocks: () => Promise.resolve([]),
    turns: source,
    open: () =>
      Promise.resolve({
        name: "gpt (built-in agent)",
        thread: "T1",
        board: null,
        tools: () => Promise.resolve([]),
        call: () => Promise.resolve({ text: "", refusal: null }),
        close: () => Promise.resolve(),
      }),
    keep: () => Promise.resolve(),
  });
  const question = { model: "m1", question: "Hi", board: null, ids: [], run: RUN };
  const first = runs.ask(parts(), question, "main");
  await new Promise((resolve) => setTimeout(resolve, 20));
  // The same id in the same window would interleave two runs on one topic.
  let refused = "";
  try {
    await runs.ask(parts(), question, "main");
  } catch (error) {
    refused = error instanceof Error ? error.name : "";
  }
  assertEquals(refused, "InvalidOperationError");
  // Another window's topic is its own, and a run with no id has none to clash with.
  const other = runs.ask(parts(), question, "second");
  const plain = runs.ask(parts(), { model: "m1", question: "Hi", board: null, ids: [] }, "main");
  finish();
  await Promise.all([first, other, plain]);
  // The id is free again once the run has ended.
  finish();
  const again = await runs.ask(parts(), question, "main");
  assertFalse(again.ok);
});
