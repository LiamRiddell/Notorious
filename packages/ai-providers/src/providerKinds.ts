/**
 * @module
 * The provider kinds as data (ADR-0530 decision 4): a row says which request shape a kind speaks,
 * its address and whether that is fixed, whether a key is required and whether the kind runs on
 * this computer or network. A new provider that speaks a shape the adapter knows is a row, not new
 * tested code. The stored kinds `local` and `hosted` keep their ids, so no stored entry changes
 * (decision 6, item 6). The list moves to `@notorious/protocol` when the model menu is built
 * (chat step 11); until then it lives here so the spike's rows and their tests sit together.
 */

/**
 * One kind of provider the person can pick.
 */
export interface AiProviderKind {
  readonly id: string;
  readonly label: string;
  /**
   * The request shape the adapter uses for it.
   */
  readonly shape: "openai-compatible" | "anthropic";
  /**
   * The address filled in, or empty when the person gives one.
   */
  readonly address: string;
  readonly addressFixed: boolean;
  readonly keyRequired: boolean;
  /**
   * True when the model runs on this computer or network, so its first token may take minutes.
   */
  readonly local: boolean;
  /**
   * Names a list of this kind holds that cannot chat (embeddings, speech, images, moderation), left
   * out of the models offered (ADR-0539 decision 2); absent when every name can.
   */
  readonly notChat?: RegExp;
}

/**
 * Names in a hosted list that cannot chat: embedding, speech, transcription, image, moderation
 * and legacy completion models. It is a filter on what the model menu offers, not a claim about any
 * one service (ADR-0539 "Not proven here"): a fixture test, until recorded against the service.
 */
export const NOT_CHAT_NAMES =
  /(embedding|whisper|tts|transcribe|dall-e|gpt-image|moderation|davinci|babbage|realtime|audio)/i;

/**
 * The kinds, in the order Settings, Agents lists them.
 */
export const AI_PROVIDER_KINDS: readonly AiProviderKind[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    shape: "openai-compatible",
    address: "https://openrouter.ai/api/v1",
    addressFixed: true,
    keyRequired: true,
    local: false,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    shape: "anthropic",
    address: "https://api.anthropic.com/v1",
    addressFixed: true,
    keyRequired: true,
    local: false,
  },
  {
    id: "openai",
    label: "OpenAI",
    shape: "openai-compatible",
    address: "https://api.openai.com/v1",
    addressFixed: true,
    keyRequired: true,
    local: false,
    notChat: NOT_CHAT_NAMES,
  },
  {
    id: "hosted",
    label: "Any OpenAI-compatible address",
    shape: "openai-compatible",
    address: "",
    addressFixed: false,
    keyRequired: true,
    local: false,
  },
  {
    id: "ollama",
    label: "Ollama",
    shape: "openai-compatible",
    address: "http://127.0.0.1:11434/v1",
    addressFixed: false,
    keyRequired: false,
    local: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    shape: "openai-compatible",
    address: "http://127.0.0.1:1234/v1",
    addressFixed: false,
    keyRequired: false,
    local: true,
  },
  {
    id: "local",
    label: "A model on this computer or network",
    shape: "openai-compatible",
    address: "http://localhost:11434/v1",
    addressFixed: false,
    keyRequired: false,
    local: true,
  },
];

/**
 * The kind with this id, or undefined for anything else (an inherited property name included).
 */
export function aiProviderKind(id: unknown): AiProviderKind | undefined {
  if (typeof id !== "string") return undefined;
  return AI_PROVIDER_KINDS.find((kind) => kind.id === id);
}

/**
 * The words a key may be typed as when a server needs none (Ollama and LM Studio documents tell
 * people to type one): they are read as no key, and no authorization header is sent.
 */
const PLACEHOLDER_KEYS: ReadonlySet<string> = new Set([
  "",
  "ollama",
  "lm-studio",
  "not-needed",
  "none",
]);

/**
 * The key to send, or null when there is none to send: an empty text or a placeholder is no key,
 * so `keyed` is false and no authorization header is built.
 */
export function effectiveKey(key: string | null | undefined): string | null {
  if (key === null || key === undefined) return null;
  const trimmed = key.trim();
  return PLACEHOLDER_KEYS.has(trimmed.toLowerCase()) ? null : trimmed;
}
