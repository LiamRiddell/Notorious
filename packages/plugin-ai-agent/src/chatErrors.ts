/**
 * @module
 * The words of a turn that ended without a reply (agent chat step 6, ADR-0321, ADR-0536, section 13):
 * the code the turn failed with, which is a typed error's code (the model's errors of
 * `@notorious/ai-providers`, as the core reports them), or one of the chat's own, becomes the
 * message id of a calm sentence in the plugin's catalog. Never a word the model's server sent: the
 * only text that reaches a person is ours, with the model's name as the one fact put in it.
 */
import type { AiAgentTranslate, AiAgentWordId } from "./aiAgentWords.ts";

/**
 * What to say for a code, and whether the person's next move is in Settings, Agents.
 */
export interface FailureWords {
  readonly id: AiAgentWordId;
  /**
   * Whether the line offers Open settings: the fix is the model's key, address or name.
   */
  readonly settings: boolean;
}

/**
 * The words for each code a turn can end with, by the code. A map, so a code named like a plain
 * object's own property finds nothing and reads as the unexpected line.
 */
const FAILURE_WORDS: ReadonlyMap<string, FailureWords> = new Map<string, FailureWords>([
  ["model.unreachable", { id: "agentChat.error.unreachable", settings: true }],
  ["model.rejected", { id: "agentChat.error.rejected", settings: true }],
  ["model.connection-lost", { id: "agentChat.error.connectionLost", settings: false }],
  ["model.no-answer", { id: "agentChat.error.noAnswer", settings: false }],
  ["model.busy", { id: "agentChat.error.busy", settings: false }],
  ["model.stalled", { id: "agentChat.error.stalled", settings: false }],
  ["model.not-protocol", { id: "agentChat.error.notProtocol", settings: true }],
  ["model.too-large", { id: "agentChat.error.tooLarge", settings: false }],
  ["model.address-refused", { id: "agentChat.error.addressRefused", settings: true }],
  ["model.request-refused", { id: "agentChat.error.requestRefused", settings: false }],
  ["model.fenced", { id: "agentChat.error.requestRefused", settings: false }],
  ["model.tools-unsupported", { id: "agentChat.error.toolsUnsupported", settings: true }],
  ["agent.step-limit", { id: "agentChat.error.cap", settings: false }],
  // The agent's model went away (ADR-0547): the agent is turned off, never switched.
  ["model.not-listed", { id: "agentChat.error.turnModelGone", settings: false }],
  ["provider.credential-missing", { id: "agentChat.error.turnCredentialGone", settings: true }],
  ["provider.credential-refused", { id: "agentChat.error.turnCredentialRefused", settings: true }],
  ["provider.not-found", { id: "agentChat.error.turnProviderGone", settings: false }],
  [
    "provider.unreachable-for-good",
    { id: "agentChat.error.turnUnreachableForGood", settings: true },
  ],
  ["agent.disabled", { id: "agentChat.error.agentDisabled", settings: false }],
  ["chat.core", { id: "agentChat.error.core", settings: false }],
  ["chat.refused", { id: "agentChat.error.refused", settings: true }],
  // A turn that had not ended when the window reloaded, read back from the vault (ADR-0670).
  ["chat.interrupted", { id: "agentChat.error.interrupted", settings: false }],
]);

/**
 * The words for `code`: its own line, or the unexpected line for a code this build does not know
 * (a newer core's, or none).
 */
export function failureWords(code: string | null): FailureWords {
  const known = code === null ? undefined : FAILURE_WORDS.get(code);
  return known ?? { id: "agentChat.error.unexpected", settings: false };
}

/**
 * The sentence for `code`, said about `model`.
 */
export function failureSentence(
  code: string | null,
  model: string,
  translate: AiAgentTranslate,
): string {
  return translate(failureWords(code).id, { model });
}
