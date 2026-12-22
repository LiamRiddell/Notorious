/**
 * @module
 * A turn source over a model that answers one request at a time (ADR-0536): the evaluation harness
 * drives its own models and the core's tests play a model with one function, each as a source with
 * `complete`, as every model's answer was before the turn moved to the stream worker. The source
 * does what the worker's SDK loop does: it asks, hands each tool call the model asks for to the core
 * as a report and waits for its answer, adds both to the conversation and asks again, until the model
 * answers in words, fails, is stopped or has asked `MAX_AGENT_STEPS` times. The words of a reply go
 * out as one text event. The app never uses it: its turns run in the stream worker.
 */
import { MAX_AGENT_STEPS } from "../src/agentRun.ts";
import { RUN_TOOLS } from "../src/agentToolCalls.ts";
import type {
  ModelCall,
  ModelFailure,
  ModelMessage,
  ModelOutcome,
  ModelToolCall,
} from "../src/modelProvider.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import type { TurnCall, TurnHandle, TurnReport, TurnSource } from "../src/turnSourcePort.ts";

/**
 * The code a provider failure ends a turn with, as the stream worker reports it.
 */
export const FAILURE_CODES: Readonly<Record<ModelFailure, string>> = {
  "The request was not valid.": "model.request-refused",
  "The provider refused the key.": "model.rejected",
  "The provider is limiting requests. Try again soon.": "model.busy",
  "The provider could not be reached.": "model.unreachable",
  "The provider took too long to answer.": "model.stalled",
  "The provider answered with something Notorious could not read.": "model.not-protocol",
  "The provider's answer was too large.": "model.too-large",
  "The provider reported an error.": "model.rejected",
};

/**
 * The turn's history as the model source takes it.
 */
function modelMessages(call: TurnCall): ModelMessage[] {
  return call.messages.map((message): ModelMessage => {
    if (message.role === "tool") {
      return { role: "tool", call: message.callId, content: message.text };
    }
    if (message.role === "assistant") {
      return { role: "assistant", content: message.text };
    }
    return { role: message.role, content: message.text };
  });
}

/**
 * The input of a call, as the worker's gate reads it: JSON, or nothing for text that is not.
 */
function inputOf(asked: ModelToolCall): unknown {
  try {
    return JSON.parse(asked.arguments);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

/**
 * A turn source over `source.complete`.
 */
export function turnsFromComplete(source: Pick<ModelSource, "available" | "complete">): TurnSource {
  return {
    available: source.available,
    start: (call, onReport): TurnHandle => {
      const waiting = new Map<string, (text: string) => void>();
      let stop = () => {};
      const stopped = new Promise<"stopped">((resolve) => stop = () => resolve("stopped"));
      const end = (
        outcome: "answered" | "stopped" | "step-limit" | "failed",
        code: string | null,
      ) => onReport({ kind: "ended", outcome, code } satisfies TurnReport);
      void play(source, call, onReport, waiting, stopped).then((ended) =>
        end(ended.outcome, ended.code)
      );
      return {
        answer: (callId, _ok, text) => waiting.get(callId)?.(text),
        stop: () => stop(),
      };
    },
  };
}

/**
 * Plays the turn: the requests, the calls and the end it came to.
 */
async function play(
  source: Pick<ModelSource, "complete">,
  call: TurnCall,
  onReport: (report: TurnReport) => void,
  waiting: Map<string, (text: string) => void>,
  stopped: Promise<"stopped">,
): Promise<
  { readonly outcome: "answered" | "stopped" | "step-limit" | "failed"; code: string | null }
> {
  const messages = modelMessages(call);
  const base: Omit<ModelCall, "messages"> = {
    endpoint: call.endpoint,
    model: call.model,
    key: call.key,
    tools: RUN_TOOLS,
  };
  for (let step = 0; step < MAX_AGENT_STEPS; step++) {
    const asked = source.complete({ ...base, messages: [...messages] });
    const outcome: ModelOutcome | "stopped" = await Promise.race([asked, stopped]);
    if (outcome === "stopped") return { outcome: "stopped", code: null };
    if (!outcome.ok) return { outcome: "failed", code: FAILURE_CODES[outcome.reason] };
    if (outcome.text !== "") {
      onReport({ kind: "event", event: { type: "text", text: outcome.text } });
    }
    const calls = outcome.calls ?? [];
    if (calls.length === 0) return { outcome: "answered", code: null };
    messages.push({ role: "assistant", content: outcome.text, calls });
    for (const each of calls) {
      const result = new Promise<string>((resolve) => waiting.set(each.id, resolve));
      onReport({ kind: "tool", callId: each.id, name: each.name, input: inputOf(each) });
      const text = await Promise.race([result, stopped]);
      if (text === "stopped") return { outcome: "stopped", code: null };
      messages.push({ role: "tool", call: each.id, content: text });
    }
  }
  return { outcome: "step-limit", code: null };
}
