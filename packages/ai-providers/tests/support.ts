/**
 * @module
 * What the adapter tests share: a model built over a fixture server through the fenced `fetch`,
 * and the way a one-request turn's events and calls are collected.
 */
import { checkModelAddress } from "../src/addressRule.ts";
import { createFencedFetch, type FenceOptions } from "../src/fencedFetch.ts";
import type { ProviderMessage, ProviderTool, ProviderToolCall } from "../src/providerTypes.ts";
import { type CapableModel, createSdkModel, type SdkKind } from "../src/sdkAdapter.ts";
import { runTurn, type TurnEvent } from "../src/turnRunner.ts";

/**
 * The conversation and the tools a test asks with.
 */
export interface TestRequest {
  readonly messages: readonly ProviderMessage[];
  readonly tools: readonly ProviderTool[];
  readonly signal?: AbortSignal;
}

/**
 * A request with one user message and the one tool the fixtures call.
 */
export const MOVE_TOOL_REQUEST: TestRequest = {
  messages: [{ role: "user", text: "Move the block b1 to x 120." }],
  tools: [{
    name: "board_block_move",
    description: "Moves a block",
    inputSchema: {
      type: "object",
      properties: { id: { type: "string" }, x: { type: "number" } },
      required: ["id"],
    },
  }],
};

/**
 * A provider for `address`, its calls through a fenced `fetch` that records what it was asked.
 */
export function providerFor(
  address: string,
  kind: SdkKind = "openai-compatible",
  key: string | null = null,
  fence: Partial<FenceOptions> = {},
): { provider: CapableModel; fetched: string[] } {
  const checked = checkModelAddress(address);
  const fetched: string[] = [];
  const fenced = createFencedFetch({
    address: checked,
    fetcher: (input, settings) => {
      fetched.push(input instanceof Request ? input.url : String(input));
      return fetch(input, settings);
    },
    ...fence,
  });
  return {
    provider: createSdkModel({ kind, address: checked, model: "m", key, fetcher: fenced }),
    fetched,
  };
}

/**
 * What one request of a turn came to: the turn's events, the calls the gateway was asked to run
 * (each answered as done) and the typed error it ended with, if any. The turn is held to one request,
 * so a call is the end of it.
 */
export async function collect(
  model: CapableModel,
  request: TestRequest,
  maxSteps = 1,
): Promise<{ events: TurnEvent[]; calls: ProviderToolCall[]; error: unknown }> {
  const events: TurnEvent[] = [];
  const calls: ProviderToolCall[] = [];
  for await (
    const event of runTurn({
      model,
      messages: request.messages,
      tools: request.tools,
      maxSteps,
      signal: request.signal ?? new AbortController().signal,
      executeTool: (call) => {
        calls.push(call);
        return Promise.resolve({ ok: true, text: "moved" });
      },
    })
  ) events.push(event);
  const end = events.at(-1);
  return { events, calls, error: end?.type === "end" ? end.error : undefined };
}

/**
 * The text of all `text` events joined.
 */
export function textOf(events: readonly TurnEvent[]): string {
  return events.flatMap((event) => event.type === "text" ? [event.text] : []).join("");
}

/**
 * Server-sent events for the given chunks, ended the way OpenAI-style servers end them.
 */
export function sseOf(chunks: readonly unknown[]): string {
  return chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n";
}

/**
 * The stream of a model that asks for one call with the given name and argument text.
 */
export function toolCallStream(name: string, argumentText: string): string {
  const base = { id: "c1", object: "chat.completion.chunk", created: 1, model: "m" };
  const call = {
    index: 0,
    id: "call_1",
    type: "function",
    function: { name, arguments: argumentText },
  };
  const opening = { role: "assistant", tool_calls: [call] };
  return sseOf([
    { ...base, choices: [{ index: 0, delta: opening, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] },
  ]);
}

/**
 * Every field of a recorded request body, read as JSON.
 */
export function bodyOf(text: string): Record<string, unknown> {
  const value: unknown = JSON.parse(text);
  return typeof value === "object" && value !== null
    ? Object.fromEntries(Object.entries(value))
    : {};
}
