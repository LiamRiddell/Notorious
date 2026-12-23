/**
 * @module
 * Whether an agent can run (ADR-0539 decision 6, ADR-0547, agent chat step 12c). An agent stores
 * the reference of the model it was set to, and is turned off, never switched, when that model is
 * not available. This is derived from what is known now on every read and never kept as a flag, so
 * an agent set to an available model is on again the moment it is set, and nothing else changes.
 *
 * It is never decided on a guess: a provider whose list has not been read, one that offers none and
 * a list that was cut at the most kept leave the agent on until a turn or a refresh answers.
 *
 * ```mermaid
 * flowchart TD
 *   A["agent's model reference"] -->|"none"| ON["on: it has no model, which is not a fault"]
 *   A --> P{"provider set up?"}
 *   P -->|"no"| GONE["off: provider.not-found"]
 *   P -->|"yes"| K{"credential kept and not refused?"}
 *   K -->|"gone"| KEY["off: provider.credential-missing"]
 *   K -->|"refused"| REF["off: provider.credential-refused"]
 *   K -->|"yes"| L{"last good list, not cut, holds the model?"}
 *   L -->|"list has no such model"| NOT["off: model.not-listed"]
 *   L -->|"holds it, or there is no list"| U{"unreachable, last list over three days old?"}
 *   U -->|"yes"| GOOD["off: provider.unreachable-for-good"]
 *   U -->|"no"| ON2["on"]
 * ```
 */
import { modelProviderKind } from "@notorious/protocol";
import type { AgentDisabled, ModelReference, ProviderView } from "@notorious/protocol/providers";
import type { ModelList } from "./providerLists.ts";

/**
 * How long a provider may go unanswered, with a list kept, before the agents set to its models are
 * turned off: three days (open question 57).
 */
export const UNREACHABLE_FOR_GOOD_MILLISECONDS = 3 * 24 * 60 * 60 * 1000;

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Why an agent set to `model` cannot run now, or null when it can. `lists` holds the last good
 * list of each provider that has one; `now` is the time in milliseconds.
 */
export function disabledReason(
  model: ModelReference | null,
  providers: readonly ProviderView[],
  lists: ReadonlyMap<string, ModelList | null>,
  now: number,
): AgentDisabled | null {
  if (model === null) return null;
  const provider = providers.find((one) => one.id === model.provider);
  if (provider === undefined) return { code: "provider.not-found" };
  // A key the store no longer holds is gone, even though the provider's last answer was a refusal
  // (a call with no key is refused too); a key that is kept and was refused is not.
  if (credentialIsGone(provider)) return { code: "provider.credential-missing" };
  if (provider.status === "key-refused") return { code: "provider.credential-refused" };
  const list = lists.get(provider.id) ?? null;
  if (list === null) return null;
  // A list cut at the most kept may not reach the model, so its absence proves nothing.
  if (!list.cut && !list.models.includes(model.model)) return { code: "model.not-listed" };
  if (provider.status === "unreachable" && now - list.read > UNREACHABLE_FOR_GOOD_MILLISECONDS) {
    return {
      code: "provider.unreachable-for-good",
      days: Math.min(36_500, Math.floor((now - list.read) / MILLISECONDS_PER_DAY)),
    };
  }
  return null;
}

/**
 * Whether the provider's credential is gone: the credential store lost the key the provider needs.
 * A key the provider refused is kept, and is its own reason.
 */
function credentialIsGone(provider: ProviderView): boolean {
  const kind = modelProviderKind(provider.kind);
  return kind !== undefined && kind.keyRequired && !provider.keyed;
}
