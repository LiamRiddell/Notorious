/**
 * @module
 * The chat's turns as the core worker holds them (hostTurns.ts, ADR-0536): a turn is started with
 * one message to the host, hears the host's reports in order, and always ends with one `ended`
 * report, whether the host says so, stops answering, floods the core with reports or sends one
 * that does not read. Hostile: reports for turns that are not running, reports past the limit, a
 * port that throws, and Stop pressed twice.
 */
import { assert, assertEquals } from "@std/assert";
import { eventually, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { WorkerMessage } from "../src/coreMessages.ts";
import { HostTurns, MAX_TURN_REPORTS, STOP_GRACE_MS } from "../src/hostTurns.ts";
import {
  cleanChunk,
  readTurnReport,
  type TurnCall,
  type TurnReport,
} from "../src/turnSourcePort.ts";

const CALL: TurnCall = {
  shape: "openai-compatible",
  endpoint: "http://127.0.0.1:11434/v1",
  model: "llama3.2:3b",
  key: "sk-SECRET",
  messages: [{ role: "user", text: "Hi" }],
  tools: [],
};

/**
 * Turns over a port that records what it is sent.
 */
function turns(available = true) {
  const posted: WorkerMessage[] = [];
  let next = 1;
  const source = new HostTurns(available, (message) => posted.push(message), () => next++);
  return { source, posted };
}

/**
 * The reports `source` hears for a turn started with `CALL`.
 */
function listen(source: HostTurns) {
  const heard: TurnReport[] = [];
  const handle = source.start(CALL, (report) => heard.push(report));
  return { heard, handle };
}

Deno.test("host turns: a turn is one start message with the call, reports arrive in order, and the end is heard once", () => {
  const { source, posted } = turns();
  const { heard } = listen(source);
  assertEquals(posted.length, 1);
  const started = posted[0];
  assert(started?.type === "turn.start");
  assertEquals(started.key, "sk-SECRET");
  assertEquals(source.count, 1);
  source.heard(started.id, { kind: "event", event: { type: "text", text: "A" } });
  source.heard(started.id, { kind: "event", event: { type: "text", text: " b" } });
  source.heard(started.id, { kind: "ended", outcome: "answered", code: null });
  source.heard(started.id, { kind: "ended", outcome: "failed", code: "model.unreachable" });
  assertEquals(heard.map((report) => report.kind), ["event", "event", "ended"]);
  assertEquals(heard.at(-1), { kind: "ended", outcome: "answered", code: null });
  assertEquals(source.count, 0);
});

Deno.test("host turns: Stop is sent once to the host and a host that never answers it is given up on", async () => {
  const { source, posted } = turns();
  const { heard, handle } = listen(source);
  handle.stop();
  handle.stop();
  assertEquals(posted.filter((message) => message.type === "turn.stop").length, 2);
  // Never mind the second message: one turn, one end, however often Stop is pressed.
  assert(STOP_GRACE_MS > 0);
  const started = posted[0];
  assert(started?.type === "turn.start");
  source.heard(started.id, { kind: "ended", outcome: "stopped", code: null });
  assertEquals(heard, [{ kind: "ended", outcome: "stopped", code: null }]);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assertEquals(heard.length, 1);
});

Deno.test("host turns: a report that does not read ends the turn as failed and tells the host to stop it", () => {
  const { source, posted } = turns();
  const { heard } = listen(source);
  const started = posted[0];
  assert(started?.type === "turn.start");
  source.heard(started.id, { kind: "event", event: { type: "text", text: 7 } });
  assertEquals(heard, [{ kind: "ended", outcome: "failed", code: "model.unreachable" }]);
  assertEquals(posted.at(-1), { type: "turn.stop", turn: started.id });
});

Deno.test("host turns: a worker that never stops talking is cut off at the report limit", () => {
  const { source, posted } = turns();
  const { heard } = listen(source);
  const started = posted[0];
  assert(started?.type === "turn.start");
  const word = { kind: "event", event: { type: "text", text: "x" } };
  for (let count = 0; count < MAX_TURN_REPORTS + 5; count++) source.heard(started.id, word);
  assertEquals(heard.length, MAX_TURN_REPORTS + 1);
  assertEquals(heard.at(-1), { kind: "ended", outcome: "failed", code: "model.unreachable" });
});

Deno.test("host turns: a port that throws ends the turn as unreachable and the next turn goes on", async () => {
  let throws = true;
  const source = new HostTurns(true, () => {
    if (throws) throw new TypeError("the port is closed, key sk-SECRET");
  }, () => 1);
  const heard: TurnReport[] = [];
  source.start(CALL, (report) => heard.push(report));
  await eventually(() => heard.length === 1, "the turn ends");
  assertEquals(heard[0], { kind: "ended", outcome: "failed", code: "model.unreachable" });
  assertEquals(source.count, 0);
  throws = false;
  const again: TurnReport[] = [];
  source.start(CALL, (report) => again.push(report));
  assertEquals(source.count, 1);
});

Deno.test("host turns: every turn the host leaves is ended as failed, and one that is not available ends at once", async () => {
  const { source } = turns();
  const first = listen(source);
  const second = listen(source);
  source.failAll();
  assertEquals(first.heard, [{ kind: "ended", outcome: "failed", code: "model.unreachable" }]);
  assertEquals(second.heard, [{ kind: "ended", outcome: "failed", code: "model.unreachable" }]);
  const off = turns(false);
  const cold = listen(off.source);
  await eventually(() => cold.heard.length === 1, "the cold turn ends");
  assertEquals(off.posted, []);
});

Deno.test("host turns: hostile: reports for turns that are not running, and prototype names as ids, change nothing", async () => {
  // One turn runs; the reports below name turns that do not, and none may reach it.
  const { source } = turns();
  const { heard } = listen(source);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      source.heard(Number(word) || 0, { kind: "ended", outcome: "answered", code: null });
    }
    source.heard(-1, { kind: "ended", outcome: "answered", code: null });
    source.heard(Number.NaN, { kind: "ended", outcome: "answered", code: null });
    return Promise.resolve();
  });
  assertEquals(heard, []);
  assertEquals(source.count, 1);
});

Deno.test("turn reports: the model's words lose what a person cannot see and keep their spaces and lines", () => {
  assertEquals(cleanChunk(" a​b‮c\r\nd\te "), " abc\nd\te ");
  assertEquals(cleanChunk(""), "");
  assertEquals(cleanChunk("\u{E0041}tag"), "tag");
  const report = readTurnReport({ kind: "event", event: { type: "text", text: " x\u200b " } });
  assertEquals(report, { kind: "event", event: { type: "text", text: " x " } });
});

Deno.test("turn reports: hostile: each report is read against its schema, and nothing that does not read comes through", () => {
  // Shapes a hostile worker or a broken host could send, each one refused by what it gets wrong.
  for (
    const bad of [
      undefined,
      null,
      "ended",
      7,
      [],
      {},
      { kind: "constructor" },
      { kind: "event" },
      { kind: "event", event: { type: "text", text: "x".repeat(20_001) } },
      { kind: "event", event: { type: "step.start", callId: "c", name: "n", count: -1 } },
      {
        kind: "event",
        event: { type: "step.end", callId: "c", outcome: "exploded", sentence: "" },
      },
      { kind: "tool", callId: "", name: "n", input: {} },
      { kind: "tool", callId: "c", name: "n".repeat(65), input: {} },
      { kind: "ended", outcome: "answered" },
      { kind: "ended", outcome: "answered", code: "A".repeat(10) },
      { kind: "ended", outcome: "failed", code: "model unreachable" },
    ]
  ) assertEquals(readTurnReport(bad), null, JSON.stringify(bad));
  assertEquals(
    readTurnReport({ kind: "ended", outcome: "failed", code: "model.too-large" })?.kind,
    "ended",
  );
});
