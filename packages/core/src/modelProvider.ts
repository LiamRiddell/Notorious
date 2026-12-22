/**
 * @module
 * The provider adapter (#926, ADR-0207): the one place that speaks to a model's provider. It is
 * a small interface Notorious owns (`ModelProvider`) and one adapter behind it that uses `fetch`
 * and nothing else, for the request shape many services and local runtimes share: a JSON `POST`
 * to `<endpoint>/chat/completions` with the key as a bearer token. No SDK package is involved.
 *
 * The adapter treats the provider as hostile. A reply is read with a size cap and a time limit,
 * never from a redirect (a redirect would carry the key to another host), checked against a
 * schema, and cut to a limit with hidden characters taken out. Every failure is one of a few
 * fixed reasons in plain words. A reason never holds the key, the address, the provider's own
 * text or a raw JavaScript error, so nothing in a refusal can leak what the person gave.
 *
 * Nothing calls the adapter yet: the core worker has no network grant for a model host, and
 * giving it one needs an ADR of its own. Sending a question is the headless core's work; it
 * will pass this adapter the platform's `fetch` and read the key from the key store.
 *
 * ```mermaid
 * flowchart LR
 *   ASK["A question (later)"] --> ADAPTER["ModelProvider.complete"]
 *   ADAPTER -->|"POST, key in a header"| HOST["The person's provider"]
 *   HOST -->|"capped, checked reply"| ADAPTER
 *   ADAPTER --> REPLY["text, or one fixed reason"]
 * ```
 */
import { endpointProblem, MAX_MODEL_ENDPOINT, messageText } from "@notorious/protocol";
import {
  check,
  checkJson,
  dictionary,
  fieldsOf,
  type InferReadonly,
  list,
  literal,
  nullable,
  object,
  optional,
  text,
  unknownValue,
  variant,
} from "@notorious/validation";
import { logFailure } from "./failureLog.ts";

/**
 * The most the adapter reads of a reply, in bytes.
 */
export const MAX_REPLY_BYTES = 1_048_576;

/**
 * The longest reply text kept, in characters.
 */
export const MAX_REPLY_TEXT = 100_000;

/**
 * The most text a request may carry, in characters, over all its messages.
 */
export const MAX_REQUEST_TEXT = 400_000;

/**
 * The most messages a request may carry.
 */
export const MAX_REQUEST_MESSAGES = 200;

/**
 * How long a call may take before it is given up, in milliseconds.
 */
export const CALL_TIMEOUT_MS = 120_000;

/**
 * The most tools a call offers the model (#1441).
 */
export const MAX_MODEL_TOOLS = 16;

/**
 * The most tool calls read from one reply; a reply that asks for more is read with the first.
 */
export const MAX_MODEL_TOOL_CALLS = 8;

/**
 * The longest arguments of one tool call, in characters of JSON.
 */
export const MAX_TOOL_ARGUMENTS = 100_000;

/**
 * A tool's name, as the chat completions shape allows it.
 */
export const MODEL_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * The id a provider gives a tool call, which the next request names again: printable ASCII with
 * no space, so it is sent back as it came and holds nothing hidden.
 */
export const MODEL_TOOL_CALL_ID_PATTERN = /^[!-~]{1,128}$/;

/**
 * One tool call the model asked for: its id, the tool's name and its arguments as JSON text.
 */
export const MODEL_TOOL_CALL = object({
  id: text({ min: 1, max: 128, pattern: MODEL_TOOL_CALL_ID_PATTERN }),
  name: text({ min: 1, max: 64, pattern: MODEL_TOOL_NAME_PATTERN }),
  arguments: text({ max: MAX_TOOL_ARGUMENTS }),
});

/**
 * One tool call the model asked for.
 */
export type ModelToolCall = InferReadonly<typeof MODEL_TOOL_CALL>;

/**
 * The tool calls of one reply.
 */
export const MODEL_TOOL_CALLS = list(MODEL_TOOL_CALL, { max: MAX_MODEL_TOOL_CALLS });

/**
 * One message of a conversation: the instructions, the person's words, the model's reply (with
 * the tool calls it asked for), or the result of one of those calls, named by the call's id.
 */
export const MODEL_MESSAGE = variant("role", [
  object({ role: literal("system"), content: text({ max: MAX_REQUEST_TEXT }) }),
  object({ role: literal("user"), content: text({ max: MAX_REQUEST_TEXT }) }),
  object({
    role: literal("assistant"),
    content: text({ max: MAX_REQUEST_TEXT }),
    calls: optional(MODEL_TOOL_CALLS),
  }),
  object({
    role: literal("tool"),
    call: text({ min: 1, max: 128, pattern: MODEL_TOOL_CALL_ID_PATTERN }),
    content: text({ max: MAX_REQUEST_TEXT }),
  }),
]);

/**
 * One message of a conversation.
 */
export type ModelMessage = InferReadonly<typeof MODEL_MESSAGE>;

/**
 * A tool offered to the model: its name, what it does and the JSON Schema of its arguments.
 */
export const MODEL_TOOL = object({
  name: text({ min: 1, max: 64, pattern: MODEL_TOOL_NAME_PATTERN }),
  description: text({ max: 10_000 }),
  parameters: dictionary(unknownValue(), { max: 64 }),
});

/**
 * A tool offered to the model.
 */
export type ModelTool = InferReadonly<typeof MODEL_TOOL>;

/**
 * What a call needs. The key is optional because a model on this computer may need none. A call
 * that offers tools lets the model answer with tool calls as well as text (#1441).
 */
export interface ModelCall {
  readonly endpoint: string;
  readonly model: string;
  readonly key: string | null;
  readonly messages: readonly ModelMessage[];
  readonly tools?: readonly ModelTool[];
}

/**
 * Every reason a call fails, in plain words that hold nothing the provider or the person wrote.
 */
export const MODEL_FAILURES = [
  "The request was not valid.",
  "The provider refused the key.",
  "The provider is limiting requests. Try again soon.",
  "The provider could not be reached.",
  "The provider took too long to answer.",
  "The provider answered with something Notorious could not read.",
  "The provider's answer was too large.",
  "The provider reported an error.",
] as const;

/**
 * Why a call failed.
 */
export type ModelFailure = (typeof MODEL_FAILURES)[number];

/**
 * A call's outcome: the reply text and any tool calls the model asked for, or one fixed reason.
 */
export type ModelOutcome =
  | {
    readonly ok: true;
    readonly text: string;
    readonly calls?: readonly ModelToolCall[];
  }
  | { readonly ok: false; readonly reason: ModelFailure };

/**
 * The part of `fetch` the adapter uses, so a test hands it a stand-in and the core hands it the
 * platform's.
 */
export type Fetcher = (url: string, request: RequestInit) => Promise<Response>;

/**
 * A way of reaching a model.
 */
export interface ModelProvider {
  /**
   * The provider kind this adapter serves (an id from MODEL_PROVIDER_KINDS).
   */
  readonly kinds: readonly string[];
  /**
   * Sends a conversation and answers the reply, or why there is none. Never throws.
   */
  complete(call: ModelCall, fetcher: Fetcher): Promise<ModelOutcome>;
}

/**
 * One tool call as the provider sends it: only its id, name and arguments are read.
 */
const REPLY_TOOL_CALL = fieldsOf({
  id: text({ max: 4_096 }),
  function: fieldsOf({ name: text({ max: 4_096 }), arguments: text({ max: MAX_REPLY_BYTES }) }),
});

/**
 * The reply shape read: the first choice's message text and tool calls, nothing else is used. A
 * message that asks for tools may carry no text, or null.
 */
const REPLY = fieldsOf({
  choices: list(
    fieldsOf({
      message: fieldsOf({
        content: optional(nullable(text({ max: 4 * MAX_REPLY_TEXT }))),
        tool_calls: optional(nullable(list(REPLY_TOOL_CALL, { max: 1_000 }))),
      }),
    }),
    { max: 64 },
  ),
});

/**
 * A fixed failure.
 */
function failed(reason: ModelFailure): ModelOutcome {
  return { ok: false, reason };
}

/**
 * The address a call posts to, or null when the endpoint is not one the adapter will use.
 */
export function callAddress(endpoint: string, local: boolean): string | null {
  if (endpoint.length > MAX_MODEL_ENDPOINT || endpointProblem(endpoint, local) !== null) {
    return null;
  }
  return `${endpoint.replace(/\/+$/, "")}/chat/completions`;
}

/**
 * The characters a message carries: its text, and the arguments of the calls it asked for.
 */
export function messageSize(message: ModelMessage): number {
  let size = message.content.length;
  if (message.role === "assistant") {
    for (const call of message.calls ?? []) size += call.arguments.length;
  }
  return size;
}

/**
 * Whether a conversation, with the tools it offers, is within the limits.
 */
export function withinLimits(
  messages: readonly ModelMessage[],
  tools: readonly ModelTool[] = [],
): boolean {
  if (messages.length === 0 || messages.length > MAX_REQUEST_MESSAGES) return false;
  if (tools.length > MAX_MODEL_TOOLS) return false;
  let total = tools.length === 0 ? 0 : JSON.stringify(tools).length;
  for (const message of messages) total += messageSize(message);
  return total <= MAX_REQUEST_TEXT;
}

/**
 * One tool call as the chat completions shape writes it: a function with its arguments as text.
 */
function wireCall(call: ModelToolCall): Readonly<Record<string, unknown>> {
  return {
    id: call.id,
    type: "function",
    function: { name: call.name, arguments: call.arguments },
  };
}

/**
 * One message as the chat completions shape writes it: a reply's tool calls as functions, and a
 * tool's result named by the call it answers.
 */
export function wireMessage(message: ModelMessage): Readonly<Record<string, unknown>> {
  switch (message.role) {
    case "tool":
      return { role: "tool", tool_call_id: message.call, content: message.content };
    case "assistant": {
      const calls = message.calls ?? [];
      if (calls.length === 0) return { role: "assistant", content: message.content };
      const content = message.content === "" ? null : message.content;
      return { role: "assistant", content, tool_calls: calls.map(wireCall) };
    }
    default:
      return { role: message.role, content: message.content };
  }
}

/**
 * The body of a request: the model, the conversation, and the tools offered as functions.
 */
export function requestBody(call: ModelCall): string {
  const tools = call.tools ?? [];
  const offered = tools.map((tool) => ({
    type: "function",
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
  return JSON.stringify({
    model: call.model,
    messages: call.messages.map(wireMessage),
    stream: false,
    ...(offered.length === 0 ? {} : { tools: offered }),
  });
}

/**
 * The body of a response as text, read up to the cap; null when it is longer.
 */
export async function readCapped(response: Response, cap: number): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > cap) return null;
  const reader = response.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > cap) {
      await reader.cancel().catch((error) => logFailure(error));
      return null;
    }
    chunks.push(part.value);
  }
  const joined = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    joined.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
}

/**
 * The failure a status code names.
 */
export function failureOfStatus(status: number): ModelFailure {
  if (status === 401 || status === 403) return "The provider refused the key.";
  if (status === 429) return "The provider is limiting requests. Try again soon.";
  if (status === 400 || status === 404 || status === 422) return "The request was not valid.";
  return "The provider reported an error.";
}

/**
 * The reply text in a body, cleaned: the first choice's message, hidden characters out, cut, and
 * the tool calls it asked for. A call whose id, name or arguments do not fit is no reply the core
 * could answer, so the reply reads as unreadable, as does a message with neither text nor calls;
 * calls past MAX_MODEL_TOOL_CALLS are left out.
 */
export function replyText(body: string): ModelOutcome {
  const unreadable = failed("The provider answered with something Notorious could not read.");
  const read = checkJson(REPLY, body);
  const first = read.ok ? read.value.choices[0] : undefined;
  if (first === undefined) return unreadable;
  const { content } = first.message;
  const text = messageText(content ?? "", MAX_REPLY_TEXT);
  const asked = (first.message.tool_calls ?? []).slice(0, MAX_MODEL_TOOL_CALLS).map((call) => ({
    id: call.id,
    name: call.function.name,
    arguments: call.function.arguments,
  }));
  // A message with neither text nor calls says nothing at all.
  if (asked.length === 0) return typeof content === "string" ? { ok: true, text } : unreadable;
  const calls = check(MODEL_TOOL_CALLS, asked);
  return calls.ok ? { ok: true, text, calls: calls.value } : unreadable;
}

/**
 * The adapter for the chat completions request shape.
 */
export const chatCompletionsProvider: ModelProvider = {
  kinds: ["openrouter", "hosted", "local"],
  async complete(call, fetcher) {
    const address = callAddress(call.endpoint, call.endpoint.startsWith("http://"));
    if (address === null || !withinLimits(call.messages, call.tools)) {
      return failed("The request was not valid.");
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (call.key !== null) headers["authorization"] = `Bearer ${call.key}`;
    try {
      const response = await fetcher(address, {
        method: "POST",
        headers,
        body: requestBody(call),
        // A redirect would send the key to a host the person never chose.
        redirect: "manual",
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel().catch((error) => logFailure(error));
        return failed(failureOfStatus(response.status));
      }
      const body = await readCapped(response, MAX_REPLY_BYTES);
      return body === null ? failed("The provider's answer was too large.") : replyText(body);
    } catch (error) {
      // Only the kind of failure is kept: the error's own text can hold the address.
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return failed("The provider took too long to answer.");
      }
      return failed("The provider could not be reached.");
    }
  },
};
