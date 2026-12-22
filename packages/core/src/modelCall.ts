/**
 * @module
 * One call to a model, as the model worker runs it (#107, ADR-0213). The shell host starts a
 * worker fenced to the one host of the model asked, hands it the call, and the worker runs the
 * provider adapter (modelProvider.ts) with the platform's `fetch`. Only the model worker runs
 * this; every other thread has no network beyond this computer.
 *
 * The call is read before it is used, the worker answers one message and nothing else, and its
 * answer is the adapter's: the reply text, or one fixed reason that holds neither the key nor
 * the address.
 */
import { errorReply } from "@notorious/protocol";
import { type DiscoverCall, discoverCall, MODEL_DISCOVER } from "./modelDiscover.ts";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { logFailure } from "./failureLog.ts";
import {
  check,
  list,
  literal,
  nullable,
  number,
  object,
  optional,
  ownField,
  text,
} from "@notorious/validation";
import {
  chatCompletionsProvider,
  type Fetcher,
  MAX_MODEL_TOOLS,
  MAX_REQUEST_MESSAGES,
  MODEL_MESSAGE,
  MODEL_TOOL,
  type ModelOutcome,
  type ModelProvider,
} from "./modelProvider.ts";
import { MAX_MODEL_ENDPOINT, MAX_MODEL_KEY, MAX_MODEL_NAME } from "@notorious/protocol";

/**
 * The fields of a call, checked wherever one is read: in the core's message to the host and in
 * the host's message to the model worker.
 */
export const MODEL_CALL_FIELDS = {
  endpoint: text({ min: 1, max: MAX_MODEL_ENDPOINT }),
  model: text({ min: 1, max: MAX_MODEL_NAME }),
  key: nullable(text({ min: 1, max: MAX_MODEL_KEY })),
  messages: list(MODEL_MESSAGE, { max: MAX_REQUEST_MESSAGES }),
  // The tools the model may ask for (#1441), each a name, a description and a JSON Schema.
  tools: optional(list(MODEL_TOOL, { max: MAX_MODEL_TOOLS })),
};

/**
 * The model worker's one message: make this call.
 */
export const MODEL_COMPLETE = object({
  type: literal("model.complete"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  ...MODEL_CALL_FIELDS,
});

/**
 * What the model worker answers: the outcome, or an error that holds no part of the call.
 */
export type ModelReply =
  | { readonly type: "model.completed"; readonly id: number; readonly outcome: ModelOutcome }
  | { readonly type: "model.discovered"; readonly id: number; readonly discovery: Discovery }
  | ReturnType<typeof errorReply>;

/**
 * Offers a message to the model worker: answers false when it is not one of its own, and
 * otherwise makes the call and posts its outcome. The adapter never throws; should anything
 * else, the error is replaced by a fixed sentence, since its own text could hold the call.
 */
export function handleModelMessage(
  data: unknown,
  post: (reply: ModelReply) => void,
  fetcher: Fetcher = fetch,
  provider: ModelProvider = chatCompletionsProvider,
): boolean {
  if (ownField(data, "type") === "model.discover") return handleDiscover(data, post);
  if (ownField(data, "type") !== "model.complete") return false;
  const message = check(MODEL_COMPLETE, data, "model.complete");
  if (!message.ok) {
    // The problem names a field, never its value, so the key cannot ride along.
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id, endpoint, model, key, messages, tools } = message.value;
  const call = { endpoint, model, key, messages, ...(tools === undefined ? {} : { tools }) };
  provider.complete(call, fetcher).then(
    (outcome) => post({ type: "model.completed", id, outcome }),
    (error) => {
      // The provider answers each failure it expects as an outcome; one it threw is logged.
      logFailure(error);
      post(errorReply(id, "handler_failed", "The provider could not be reached."));
    },
  );
  return true;
}

/**
 * Runs one discovery for the model worker (ADR-0539): reads the message, discovers through the
 * fence and posts the reasons or the list. The problem of a bad message names a field, never its
 * value, so the key cannot ride along.
 */
function handleDiscover(
  data: unknown,
  post: (reply: ModelReply) => void,
): boolean {
  const message = check(MODEL_DISCOVER, data, "model.discover");
  if (!message.ok) {
    post(errorReply(null, "invalid_message", message.problem.path));
    return true;
  }
  const { id, endpoint, kind, key } = message.value;
  const call: DiscoverCall = { endpoint, kind, key };
  discoverCall(call).then(
    (discovery) => post({ type: "model.discovered", id, discovery }),
    (error) => {
      // Discovery answers each failure it expects as a reason; one it threw is logged.
      logFailure(error);
      post(errorReply(id, "handler_failed", "The provider could not be reached."));
    },
  );
  return true;
}
