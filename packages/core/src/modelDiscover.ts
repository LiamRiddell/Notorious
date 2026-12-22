/**
 * @module
 * One discovery of a provider's models, as the model worker runs it (ADR-0539 decisions 3 and 9,
 * agent chat step 12b). The shell host starts a worker fenced to the one host and port of the
 * provider asked, hands it the call, and the worker asks `GET /models` through the fenced `fetch`
 * (`@notorious/ai-providers/discovery`): bound to that host and port, no redirect followed, a body
 * cap and timeouts that suit a list. The key is read in the worker that makes the request and goes
 * only in a header.
 *
 * What comes back is read as data by whoever receives it, the host and then the core
 * (`readDiscovery`): a list of at most 500 plain visible names with no duplicates and no prototype
 * names, or one of four reasons. Nothing a server wrote is passed on as a sentence.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["Core: provider, key from the key store"] -->|"model.discover"| HOST["Shell host"]
 *   HOST -->|"start, net: the provider's host and port only"| WORKER["Model worker"]
 *   WORKER -->|"GET /models, fenced, no redirect"| PROVIDER["The provider"]
 *   WORKER -->|"names, or one reason"| HOST
 *   HOST --> CORE
 * ```
 */
import {
  aiProviderKind,
  checkModelAddress,
  createFencedFetch,
  discoverModels,
  type Discovery,
  MAX_DISCOVERED_MODELS,
  MAX_DISCOVERED_NAME,
  modelNamesOf,
} from "@notorious/ai-providers/discovery";
import { KEY_PATTERN, MAX_MODEL_ENDPOINT, MAX_MODEL_KEY } from "@notorious/protocol/providers";
import {
  check,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  ownField,
  text,
} from "@notorious/validation";
import { IOError, isNotoriousError } from "@notorious/validation/errors";
import { logFailure } from "./failureLog.ts";

/**
 * How long the core waits for one discovery: the worker's own deadline and a little more, so the
 * worker's reason arrives before this gives up.
 */
export const DISCOVER_TIMEOUT_MS = 45_000;

/**
 * The most bytes of a list a provider may send: 2 MiB, far more than 500 names need.
 */
const MAX_LIST_BYTES = 2 * 1024 * 1024;

/**
 * The reasons a provider gives no list.
 */
export const DISCOVERY_REASONS = [
  "unreachable",
  "not-offered",
  "not-protocol",
  "key-refused",
] as const;

/**
 * What the core asks to discover: the provider's address, its kind (which says the list's shape and
 * which names cannot chat) and its key, or none.
 */
export interface DiscoverCall {
  readonly endpoint: string;
  readonly kind: string;
  readonly key: string | null;
}

/**
 * The fields of a discovery call, checked wherever one is read: in the core's message to the host
 * and in the host's message to the model worker.
 */
export const DISCOVER_CALL_FIELDS = {
  endpoint: text({ min: 1, max: MAX_MODEL_ENDPOINT }),
  kind: text({ min: 1, max: 32 }),
  key: nullable(text({ min: 1, max: MAX_MODEL_KEY, pattern: KEY_PATTERN })),
};

/**
 * The model worker's message for a discovery.
 */
export const MODEL_DISCOVER = object({
  type: literal("model.discover"),
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  ...DISCOVER_CALL_FIELDS,
});

/**
 * The reply a failed or unreadable discovery stands for: the provider could not be reached.
 */
export const UNREACHABLE_DISCOVERY: Discovery = { offered: false, reason: "unreachable" };

/**
 * Reads a discovery another thread sent. A list is read again by the rules that made it (at most
 * 500 plain names, none twice, no prototype name), so a thread that sent more is cut and one that
 * sent something else is read as no answer; a reason must be one of the four.
 */
export function readDiscovery(value: unknown): Discovery {
  if (typeof value !== "object" || value === null) return UNREACHABLE_DISCOVERY;
  if (ownField(value, "offered") === true) {
    const names = check(
      list(text({ min: 1, max: MAX_DISCOVERED_NAME }), { max: MAX_DISCOVERED_MODELS }),
      ownField(value, "models"),
    );
    if (!names.ok) return UNREACHABLE_DISCOVERY;
    const cleaned = modelNamesOf({ data: names.value.map((id) => ({ id })) });
    if (cleaned === null) return UNREACHABLE_DISCOVERY;
    return {
      offered: true,
      models: cleaned.models,
      truncated: ownField(value, "truncated") === true,
    };
  }
  const reason = check(oneOf(DISCOVERY_REASONS), ownField(value, "reason"));
  return reason.ok ? { offered: false, reason: reason.value } : UNREACHABLE_DISCOVERY;
}

/**
 * Discovers the models of the provider `call` names, as the model worker does: the address checked
 * by the rule, a fenced `fetch` for that host and port, and the kind's shape and filter. Never
 * throws: a refusal or a failure is a reason.
 */
export async function discoverCall(
  call: DiscoverCall,
  fetcher: typeof fetch = fetch,
): Promise<Discovery> {
  try {
    const address = checkModelAddress(call.endpoint);
    const kind = aiProviderKind(call.kind);
    const fenced = createFencedFetch({
      address,
      fetcher,
      maxResponseBytes: MAX_LIST_BYTES,
      firstByteMilliseconds: 15_000,
      quietMilliseconds: 10_000,
    });
    return await discoverModels(
      address,
      fenced,
      call.key,
      kind?.shape ?? "openai-compatible",
      undefined,
      kind?.notChat,
    );
  } catch (error) {
    // A refused address is an answer that is not a provider; anything else is a fault, logged by
    // its kind alone, since its message or cause can hold the key (ADR-0545 decision 8).
    if (!isNotoriousError(error)) logFailure(discoveryFault(error, "agent"));
    return { offered: false, reason: "not-protocol" };
  }
}

/**
 * The log entry of a discovery that failed beyond its worker's reasons: a fixed sentence and the
 * kind of what was thrown, never its message or cause, since either can hold the call and the key.
 */
export function discoveryFault(thrown: unknown, part: "core" | "agent"): IOError {
  const kind = thrown instanceof Error ? thrown.name : typeof thrown;
  return new IOError({
    code: "model.unreachable",
    message: "a provider could not be asked for its models",
    part,
    context: { kind: kind.slice(0, 40) },
  });
}
