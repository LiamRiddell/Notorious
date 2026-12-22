/// <reference no-default-lib="true" />
/// <reference lib="deno.worker" />
/**
 * @module
 * The worker that streams one turn (ADR-0530): started by the shell host fenced to the model
 * entry's one host and port (`net` only, no read, no write, no environment, no system), it reads
 * a `stream.start` message, builds the provider through the fenced `fetch`, runs the turn and
 * posts each turn event back. A call the model asks for is posted to the host as `tool.call` and
 * waits for its `tool.result`, so the gateway, the approval hold and the per-turn undo stay in the
 * core. Every message is read through its schema before it is used, and a failure ends the turn
 * with its code and never with a word the server sent.
 *
 * The shell host starts it for each turn as a thread of the `model` role (chat step 6, ADR-0536):
 * the supervisor's ping and life messages are answered by `serveWorker`, and the turn's own
 * messages, which carry the turn's id, reach the core through the channel's stream.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Host as Shell host
 *   participant Worker as Stream worker
 *   participant Model as Model server
 *   Host->>Worker: stream.start (the call, the key)
 *   Worker->>Model: request through the fenced fetch
 *   Model-->>Worker: stream
 *   Worker-->>Host: stream.event (text, step, notice)
 *   Worker->>Host: tool.call
 *   Host-->>Worker: tool.result
 *   Worker-->>Host: stream.ended
 * ```
 */
import {
  boolean,
  check,
  type Infer,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  ownField,
  text,
} from "@notorious/validation";
import { serveWorker } from "@notorious/protocol";
import { toNotoriousError } from "@notorious/validation/errors";
import { checkModelAddress } from "./addressRule.ts";
import { ModelCanceledError, ModelRequestError } from "./modelErrors.ts";
import { createFencedFetch } from "./fencedFetch.ts";
import type { ProviderMessage, ProviderToolCall } from "./providerTypes.ts";
import { effectiveKey } from "./providerKinds.ts";
import {
  MAX_STREAM_MESSAGES,
  MAX_STREAM_TEXT,
  MAX_STREAM_TOOLS,
  STREAM_MESSAGE,
  STREAM_TOOL,
} from "./streamMessages.ts";
import { createSdkModel } from "./sdkAdapter.ts";
import { readToolInput } from "./toolInput.ts";
import { runTurn, type TurnEvent } from "./turnRunner.ts";

/**
 * The host's one request: stream this turn.
 */
export const STREAM_START = object({
  type: literal("stream.start"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  shape: oneOf(["openai-compatible", "anthropic"]),
  address: text({ min: 1, max: 2048 }),
  model: text({ min: 1, max: 200 }),
  key: nullable(text({ min: 1, max: 4096 })),
  messages: list(STREAM_MESSAGE, { max: MAX_STREAM_MESSAGES }),
  tools: list(STREAM_TOOL, { max: MAX_STREAM_TOOLS }),
  waitingAfterMilliseconds: optional(number({ min: 1, max: 60_000, whole: true })),
});

/**
 * The host's answer to a `tool.call`.
 */
export const TOOL_RESULT = object({
  type: literal("tool.result"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  callId: text({ min: 1, max: 128 }),
  ok: boolean(),
  text: text({ max: MAX_STREAM_TEXT }),
});

/**
 * The host's order to stop the turn.
 */
export const STREAM_STOP = object({
  type: literal("stream.stop"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

type StreamStart = Infer<typeof STREAM_START>;

/**
 * The turn's history as provider messages. A call the history holds is read like any call a model
 * sends: its arguments must be one safe object, or the turn does not start.
 */
function historyOf(messages: StreamStart["messages"]): ProviderMessage[] {
  // The fence, the key and the tools are built from the one start message; the turn then streams.
  return messages.map((message): ProviderMessage => {
    switch (message.role) {
      case "system":
      case "user":
        return message;
      case "assistant":
        return {
          role: "assistant",
          text: message.text,
          toolCalls: message.calls.map((call): ProviderToolCall => ({
            id: call.id,
            name: call.name,
            input: readToolInput(call.arguments),
          })),
        };
      case "tool":
        return {
          role: "tool",
          toolCallId: message.callId,
          toolName: message.name,
          text: message.text,
        };
    }
  });
}

/**
 * What the worker tells the host: a turn event, or the end with its code and never an error's text.
 */
function reportOf(id: number, event: TurnEvent) {
  if (event.type !== "end") return { type: "stream.event" as const, id, event };
  return {
    type: "stream.ended" as const,
    id,
    outcome: event.outcome,
    ...(event.error === undefined ? {} : { code: event.error.code }),
    ...(event.truncated === undefined ? {} : { truncated: event.truncated }),
  };
}

// Keyed by the turn and the call together, so two turns or a repeated id never cross results.
const waitingForResults = new Map<string, (result: { ok: boolean; text: string }) => void>();
const stoppers = new Map<number, AbortController>();

/**
 * Runs one turn and posts what happens, always ending with `stream.ended`.
 */
async function serve(start: StreamStart): Promise<void> {
  const stop = new AbortController();
  stoppers.set(start.id, stop);
  try {
    const address = checkModelAddress(start.address);
    const fetcher = createFencedFetch({ address });
    const model = createSdkModel({
      kind: start.shape,
      address,
      model: start.model,
      key: effectiveKey(start.key),
      fetcher,
    });
    const tools = start.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
    }));
    for await (
      const event of runTurn({
        model,
        messages: historyOf(start.messages),
        tools,
        signal: stop.signal,
        ...(start.waitingAfterMilliseconds === undefined
          ? {}
          : { waitingAfterMilliseconds: start.waitingAfterMilliseconds }),
        executeTool: (call, signal) => askHost(start.id, call, signal),
      })
    ) self.postMessage(reportOf(start.id, event));
  } catch (error) {
    // Anything that stopped the turn before it began (a refused address, a refused history).
    const typed = toNotoriousError(error, "agent");
    self.postMessage({ type: "stream.ended", id: start.id, outcome: "failed", code: typed.code });
  } finally {
    stoppers.delete(start.id);
  }
}

/**
 * Posts a call to the host and waits for its result, or for Stop.
 */
function askHost(id: number, call: ProviderToolCall, signal: AbortSignal) {
  const key = `${id}:${call.id}`;
  return new Promise<{ ok: boolean; text: string }>((resolve, reject) => {
    // A turn stopped before this call is posted sends nothing, and a repeated id is refused.
    if (signal.aborted) return reject(new ModelCanceledError());
    if (waitingForResults.has(key)) return reject(new ModelRequestError("a call id was repeated"));
    const onStop = () => {
      waitingForResults.delete(key);
      reject(new ModelCanceledError());
    };
    waitingForResults.set(key, (result) => {
      signal.removeEventListener("abort", onStop);
      resolve(result);
    });
    signal.addEventListener("abort", onStop, { once: true });
    self.postMessage({
      type: "tool.call",
      id,
      callId: call.id,
      name: call.name,
      input: call.input,
    });
  });
}

/**
 * Offers one message to the worker. A message that is not one of its own is ignored; one that is
 * but does not read is answered with a refusal that names no value.
 */
function handle(data: unknown): void {
  const type = ownField(data, "type");
  if (type === "stream.start") {
    const start = check(STREAM_START, data, "stream.start");
    if (start.ok && stoppers.has(start.value.id)) {
      self.postMessage({ type: "stream.refused", path: "id" });
    } else if (start.ok) void serve(start.value);
    else self.postMessage({ type: "stream.refused", path: start.problem.path });
  } else if (type === "tool.result") {
    const result = check(TOOL_RESULT, data, "tool.result");
    if (result.ok) {
      const key = `${result.value.id}:${result.value.callId}`;
      waitingForResults.get(key)?.({ ok: result.value.ok, text: result.value.text });
      waitingForResults.delete(key);
    }
  } else if (type === "stream.stop") {
    const stop = check(STREAM_STOP, data, "stream.stop");
    if (stop.ok) stoppers.get(stop.value.id)?.abort(new ModelCanceledError());
  }
}

// The thread's own messages are the stream's and the call results'; `serveWorker` answers the
// supervisor's (ping, life) and says what it cannot read.
serveWorker("model", self, (data) => {
  const type = ownField(data, "type");
  if (typeof type !== "string" || !(type.startsWith("stream.") || type === "tool.result")) {
    return false;
  }
  handle(data);
  return true;
});
// A failure nothing caught ends every turn the worker holds with a code, then the worker waits for
// the host to restart it (ADR-0319); nothing here is a word of the server's.
const endAll = () => {
  for (const [id, stop] of stoppers) {
    stop.abort(new ModelCanceledError());
    self.postMessage({ type: "stream.ended", id, outcome: "failed", code: "unexpected" });
  }
};
self.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  endAll();
});
self.addEventListener("error", (event) => {
  event.preventDefault();
  endAll();
});
self.postMessage({ type: "stream.ready" });
