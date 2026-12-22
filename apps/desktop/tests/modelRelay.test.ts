/**
 * @module
 * The host's relay of the core's turns (modelRelay.ts, ADR-0536) when the core's worker ends: the
 * turns it started are stopped and forgotten, and the stream worker of one of them, which still
 * holds its key and may go on talking, never reaches the core that replaces it, whose turn ids
 * start again at the same numbers.
 */
import { assertEquals } from "@std/assert";
import type { HostMessage, TurnCall, TurnHandle, TurnReport } from "@notorious/core";
import { ModelRelay } from "../modelRelay.ts";

const CALL = {
  type: "turn.start",
  id: 1,
  shape: "openai-compatible",
  endpoint: "http://127.0.0.1:11434/v1",
  model: "m",
  key: "sk-SECRET",
  messages: [],
  tools: [],
} as const;

/**
 * A relay over a source whose turns the test speaks for, and what the core was sent.
 */
function relay() {
  const sent: HostMessage[] = [];
  const speakers: Array<(report: TurnReport) => void> = [];
  const stops: number[] = [];
  const answers: string[] = [];
  const relayed = new ModelRelay({
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    turns: {
      available: true,
      start: (_call: TurnCall, onReport): TurnHandle => {
        const index = speakers.push(onReport) - 1;
        return {
          answer: (callId) => answers.push(`${index}:${callId}`),
          stop: () => stops.push(index),
        };
      },
    },
  }, (message) => sent.push(message));
  return { relayed, sent, speakers, stops, answers };
}

Deno.test("model relay: when the core restarts, its running turns are stopped and the old worker's reports never reach the new core's turn", () => {
  const { relayed, sent, speakers, stops, answers } = relay();
  relayed.handle(CALL);
  speakers[0]?.({ kind: "event", event: { type: "text", text: "from the first core" } });
  assertEquals(sent.length, 1);
  // The core crashes mid-turn; the host stops what it started.
  relayed.stopAll();
  assertEquals(stops, [0]);
  // The new core's first turn has the same id, and the old stream worker keeps talking.
  relayed.handle(CALL);
  speakers[0]?.({ kind: "event", event: { type: "text", text: "LEAKED" } });
  speakers[0]?.({ kind: "tool", callId: "c9", name: "call_tool", input: {} });
  speakers[0]?.({ kind: "ended", outcome: "answered", code: null });
  assertEquals(sent.length, 1, "nothing of the old turn reached the new core");
  // The new turn works, and a call answered for it goes to it and not to the old one.
  speakers[1]?.({ kind: "event", event: { type: "text", text: "from the second core" } });
  relayed.handle({ type: "turn.tool", turn: 1, callId: "c1", ok: true, text: "done" });
  assertEquals(sent.length, 2);
  assertEquals(answers, ["1:c1"]);
  speakers[1]?.({ kind: "ended", outcome: "answered", code: null });
  assertEquals(sent.length, 3);
});

Deno.test("model relay: stopping every turn with none running does nothing, and twice is as once", () => {
  const { relayed, stops } = relay();
  relayed.stopAll();
  relayed.handle(CALL);
  relayed.stopAll();
  relayed.stopAll();
  assertEquals(stops, [0]);
});

Deno.test("model relay: a discovery is the source's answer under the core's id, and a source that cannot discover is unreachable", async () => {
  // A source that can discover answers under the core's id; one that cannot answers unreachable.
  const sent: HostMessage[] = [];
  const found = { offered: true, models: ["m1"], truncated: false } as const;
  const asked: unknown[] = [];
  const can = new ModelRelay({
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
    discover: (call) => {
      asked.push(call);
      return Promise.resolve(found);
    },
  }, (message) => sent.push(message));
  can.handle({
    type: "model.discover",
    id: 7,
    endpoint: "http://127.0.0.1:11434/v1",
    kind: "ollama",
    key: null,
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(asked, [{ endpoint: "http://127.0.0.1:11434/v1", kind: "ollama", key: null }]);
  assertEquals(sent, [{ type: "reply", id: 7, ok: true, value: found, message: "" }]);
  const sentNone: HostMessage[] = [];
  const cannot = new ModelRelay({
    available: true,
    complete: () => Promise.resolve({ ok: true, text: "" }),
  }, (message) => sentNone.push(message));
  cannot.handle({ type: "model.discover", id: 8, endpoint: "x", kind: "hosted", key: "k" });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertEquals(sentNone, [{
    type: "reply",
    id: 8,
    ok: true,
    value: { offered: false, reason: "unreachable" },
    message: "",
  }]);
});
