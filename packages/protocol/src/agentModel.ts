/**
 * @module
 * The kinds of provider and the shapes the models of a provider are read in (#926, ADR-0207,
 * ADR-0539): the kinds as data, the one place a provider is named, and a model as the chat's
 * model list still shows it (`AgentModelView`) while the model menu is built (ADR-0539 steps
 * 12c and 12d). A provider is set up once, with one credential (`providers.ts`); a key travels
 * one way, from the form to the core in `app.provider.add` or `app.provider.key.replace`, and is
 * never part of anything the core sends back: a view has no key field at all, only that one is
 * kept and the few characters at its ends a row shows (`keyEnds`).
 *
 * ```mermaid
 * flowchart LR
 *   KINDS["MODEL_PROVIDER_KINDS: a row each"] --> PROBLEM["providerProblem: address and key fit the kind"]
 *   KINDS --> DISCOVERY["discovery shape: which list reader a kind uses"]
 *   VIEW["AgentModelView: no key, only its ends"] --> PAGE["Settings, the chat"]
 * ```
 */
import { isHiddenCharacter } from "./hiddenCharacters.ts";
import { isPrivateHost } from "./privateHost.ts";
import {
  boolean,
  type InferReadonly,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  refine,
  text,
} from "@notorious/validation";

/**
 * The most models a person keeps: more than anyone uses, so the list, and the keys behind it,
 * stay small.
 */
export const MAX_AGENT_MODELS = 20;

/**
 * The longest model name accepted, in characters.
 */
export const MAX_MODEL_NAME = 100;

/**
 * The longest endpoint address accepted, in characters.
 */
export const MAX_MODEL_ENDPOINT = 2_048;

/**
 * The longest key accepted, in characters. Real keys are well under 300.
 */
export const MAX_MODEL_KEY = 512;

/**
 * One kind of provider a person can add, as data. A provider here is a way of reaching a model,
 * and the adapter for it speaks the one request shape many services and local runtimes share.
 * A row's label may name the provider the row picks, or the request shape it speaks; nothing
 * else in the interface names a vendor (ADR-0207 addendum, #1440).
 */
export interface ModelProviderKind {
  /**
   * The id kept with the model and sent when a provider is set up.
   */
  readonly id: string;
  /**
   * What the provider is called in Settings.
   */
  readonly label: string;
  /**
   * A line saying what to enter for it.
   */
  readonly hint: string;
  /**
   * The address the endpoint field starts with, or empty when the person must give one.
   */
  readonly endpoint: string;
  /**
   * Whether the model needs a key. A model on this computer may need none.
   */
  readonly keyRequired: boolean;
  /**
   * Whether the endpoint may be a plain `http` address on this computer (127.0.0.1, localhost).
   */
  readonly local: boolean;
  /**
   * Whether `endpoint` is the provider's own and the only one it takes: the form asks for no
   * address, and any other, a look-alike host included, is refused.
   */
  readonly fixedEndpoint: boolean;
  /**
   * The shape of the list a provider of this kind answers its models with (ADR-0539 decision 2):
   * a new kind that speaks a shape already read is a row, not a new reader.
   */
  readonly discovery: "openai-compatible" | "anthropic";
}

/**
 * The provider kinds, as data, in the order the provider list shows them. Adding a kind is a row
 * here and, when it speaks another request shape, an adapter in the core. The ids of the second
 * and third rows are the ones models were kept under before OpenRouter joined the list.
 */
export const MODEL_PROVIDER_KINDS: readonly ModelProviderKind[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "Many models through one account. Paste your OpenRouter key.",
    endpoint: "https://openrouter.ai/api/v1",
    keyRequired: true,
    local: false,
    fixedEndpoint: true,
    discovery: "openai-compatible",
  },
  {
    id: "openai",
    label: "OpenAI",
    hint: "Your OpenAI account. Paste your OpenAI key.",
    endpoint: "https://api.openai.com/v1",
    keyRequired: true,
    local: false,
    fixedEndpoint: true,
    discovery: "openai-compatible",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    hint: "Your Anthropic account. Paste your Anthropic key.",
    endpoint: "https://api.anthropic.com/v1",
    keyRequired: true,
    local: false,
    fixedEndpoint: true,
    discovery: "anthropic",
  },
  {
    id: "hosted",
    label: "Any OpenAI-compatible service",
    hint: "A service you have an account with. Use its address and your own key.",
    endpoint: "",
    keyRequired: true,
    local: false,
    fixedEndpoint: false,
    discovery: "openai-compatible",
  },
  {
    id: "ollama",
    label: "Ollama",
    hint: "Ollama on this computer or network. It needs no key.",
    endpoint: "http://127.0.0.1:11434/v1",
    keyRequired: false,
    local: true,
    fixedEndpoint: false,
    discovery: "openai-compatible",
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    hint: "LM Studio on this computer or network. It needs no key.",
    endpoint: "http://127.0.0.1:1234/v1",
    keyRequired: false,
    local: true,
    fixedEndpoint: false,
    discovery: "openai-compatible",
  },
  {
    id: "local",
    label: "A model on this computer",
    hint: "A model you run yourself. It needs no key unless you set one.",
    endpoint: "http://127.0.0.1:11434/v1",
    keyRequired: false,
    local: true,
    fixedEndpoint: false,
    discovery: "openai-compatible",
  },
];

/**
 * The provider kind with this id, or undefined for anything else (an inherited property name
 * included).
 */
export function modelProviderKind(id: unknown): ModelProviderKind | undefined {
  if (typeof id !== "string") return undefined;
  return MODEL_PROVIDER_KINDS.find((kind) => kind.id === id);
}

/**
 * True when the text holds a character a person cannot see, or a line break.
 */
export function hasUnseen(value: string): boolean {
  return Array.from(value).some((character) => isHiddenCharacter(character.codePointAt(0) ?? 0));
}

/**
 * Why an endpoint is refused, or null when it is one. An endpoint is `https`, or `http` only
 * for this computer; it carries no sign-in, no query and no fragment, so the key is the only
 * secret and it goes only in a header.
 */
export function endpointProblem(value: string, local: boolean): string | null {
  if (hasUnseen(value) || value !== value.trim()) return "must be a plain address";
  // The URL standard refuses the text, which is the answer: no address.
  const url = URL.parse(value);
  if (url === null) return "must be a web address";
  // The same rule the model worker applies to the address (ADR-0536): this computer and private
  // network addresses, so a model on another computer of the home or office network is added.
  if (url.protocol === "http:" && !(local && isPrivateHost(url.hostname))) {
    return "must start with https (plain http is only for a model on this computer or network)";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must start with https";
  if (url.username !== "" || url.password !== "") return "must not hold a sign-in";
  if (url.search !== "" || url.hash !== "") return "must not hold a query or a fragment";
  return null;
}

/**
 * The id of a model as kept: a ULID the core makes.
 */
export const AGENT_MODEL_ID = text({
  max: 26,
  min: 26,
  pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  description: "The model's id",
});

/**
 * A model's name as the provider knows it: visible characters only.
 */
export const AGENT_MODEL_NAME = refine(
  text({ min: 1, max: MAX_MODEL_NAME, description: "The model's name, as its provider knows it" }),
  (name) => name === name.trim() && !hasUnseen(name),
  "must be a name of visible characters with no space at either end",
);

/**
 * What a key may be made of: printable ASCII with no space.
 */
export const KEY_PATTERN = /^[\x21-\x7e]+$/;

/**
 * A key: printable ASCII with no space, which every provider's keys are. A look-alike letter, a
 * zero-width character or a line break would only make a key that never works, and a line break
 * in a header is how a request is split, so none is accepted. The refusal never repeats the key.
 */
export const AGENT_MODEL_KEY = text({
  min: 1,
  max: MAX_MODEL_KEY,
  pattern: KEY_PATTERN,
  description: "The person's own key. Kept on this device; never shown again",
});

/**
 * The provider kind a model input names.
 */
export const PROVIDER_FIELD = oneOf(
  MODEL_PROVIDER_KINDS.map((kind) => kind.id),
  "The kind of provider",
);

/**
 * The address a model input names: https, or a local address for a model on this computer.
 */
export const ENDPOINT_FIELD = refine(
  text({ min: 1, max: MAX_MODEL_ENDPOINT, description: "The provider's address" }),
  (value) => endpointProblem(value, true) === null,
  "must be an https address (or a local one, for a model on this computer)",
);

/**
 * The most characters of a key's start a row shows: its kind prefix, never more.
 */
export const MAX_KEY_START = 6;

/**
 * How many of a key's last characters a row shows.
 */
export const KEY_END_LENGTH = 4;

/**
 * The shortest key whose last characters are shown: shorter, they would be too much of it.
 */
export const MIN_KEY_FOR_END = 20;

/**
 * The longest name a person gives a model (Rename), in characters.
 */
export const MAX_MODEL_LABEL = 100;

/**
 * The ends of a key a row shows in place of it ("sk-or-… 4f2c"), worked out once when the key is
 * added and kept with the model, never the key itself. The start is the key's kind prefix only:
 * the characters up to its last `-` or `_` among the first MAX_KEY_START, which a provider prints
 * on every key it makes; with no such mark there is no start. The end is the last KEY_END_LENGTH
 * characters, and only of a key of at least MIN_KEY_FOR_END, so what is shown is never more than
 * a fifth of a key. A key that is not one (a space, a look-alike letter) shows nothing.
 */
export function keyEnds(key: string): { keyStart?: string; keyEnd?: string } {
  if (key.length > MAX_MODEL_KEY || !KEY_PATTERN.test(key)) return {};
  const head = key.slice(0, MAX_KEY_START);
  const mark = Math.max(head.lastIndexOf("-"), head.lastIndexOf("_"));
  const start = mark > 0 ? key.slice(0, mark + 1) : "";
  const end = key.length >= MIN_KEY_FOR_END ? key.slice(-KEY_END_LENGTH) : "";
  return { ...(start === "" ? {} : { keyStart: start }), ...(end === "" ? {} : { keyEnd: end }) };
}

/**
 * The name a person gives a model in Settings (Rename): visible characters, as a model's name.
 */
export const AGENT_MODEL_LABEL = refine(
  text({ min: 1, max: MAX_MODEL_LABEL, description: "The name the person calls the model" }),
  (name) => name === name.trim() && !hasUnseen(name),
  "must be a name of visible characters with no space at either end",
);

/**
 * A model as listed: no key, ever. `name` is what the person calls it (Rename; absent, the
 * model's own name is shown), and `keyStart` and `keyEnd` are the ends of the key a row shows
 * (`keyEnds`), absent for a key too short to show any of and for a model an older core kept.
 */
export const AGENT_MODEL_VIEW = object({
  id: AGENT_MODEL_ID,
  provider: text({ max: 32 }),
  model: AGENT_MODEL_NAME,
  endpoint: text({ max: MAX_MODEL_ENDPOINT }),
  // Whether a key is kept for it. The key itself is never sent.
  keyed: boolean(),
  name: optional(AGENT_MODEL_LABEL),
  keyStart: optional(text({ min: 1, max: MAX_KEY_START, pattern: KEY_PATTERN })),
  keyEnd: optional(text({ min: KEY_END_LENGTH, max: KEY_END_LENGTH, pattern: KEY_PATTERN })),
});

/**
 * The models, as the app snapshot lists them.
 */
export const AGENT_MODELS = list(AGENT_MODEL_VIEW, { max: MAX_AGENT_MODELS });

/**
 * A model as listed.
 */
export type AgentModelView = InferReadonly<typeof AGENT_MODEL_VIEW>;

/**
 * Where the core keeps the keys of the models (#1439, #1462, ADR-0207): `credentialManager` for
 * Windows Credential Manager, `keychain` for the macOS Keychain, `secretService` for the Linux
 * Secret Service (GNOME Keyring, KWallet), `encryptedFile` for the file in the app data folder a
 * Linux system with no running keyring keeps, encrypted under a passphrase the person unlocks it
 * with, `interimFile` for the file an earlier version kept (not encrypted, so Settings says it is
 * interim), and `memory` for a core that keeps nothing on disk, as a test's does.
 */
export const KEY_STORE_KINDS = [
  "credentialManager",
  "keychain",
  "secretService",
  "encryptedFile",
  "interimFile",
  "memory",
] as const;

/**
 * Where the core keeps the keys of the models.
 */
export type KeyStoreKind = (typeof KEY_STORE_KINDS)[number];

/**
 * The longest question the built-in agent is asked, in characters.
 */
export const MAX_AGENT_QUESTION = 4_000;

/**
 * The longest answer kept, in characters; the adapter cuts a reply to the same limit.
 */
export const MAX_AGENT_ANSWER = 100_000;

/**
 * What `app.agent.run` answers (#107, ADR-0213): the model's reply, or the one sentence saying
 * why it has none, and the thread the question and the run were kept in (null when the vault
 * could not keep them, #1441). The sentence holds no key and no address.
 */
export const AGENT_ANSWER = object({
  answer: object({
    ok: boolean(),
    text: text({ max: MAX_AGENT_ANSWER }),
    thread: nullable(text({ max: 64 })),
    // The code of the typed error a failed turn ended with, which the chat's words are looked up
    // by (ADR-0536); null when the run did not fail, and absent from an older core.
    code: optional(nullable(text({ max: 64 }))),
    // True when the model's length limit cut the reply short, so the chat can say it is not
    // finished and offer to go on; absent for a reply that ended by itself, and from an older core.
    cut: optional(boolean()),
    // What the turn changed on its board, which the chat's summary says and Undo is for (ADR-0542);
    // absent when the turn changed nothing, and from an older core.
    changes: optional(object({
      turn: text({ min: 1, max: 64 }),
      board: text({ min: 1, max: 26 }),
      blocks: number({ min: 0, max: 1_000_000, whole: true }),
      steps: number({ min: 0, max: 1_000, whole: true }),
      // The ids of the blocks the turn named or made, for the row's Show; absent from an older core.
      ids: optional(list(text({ min: 1, max: 64 }), { max: 1_000 })),
    })),
  }),
});

/**
 * What `app.agent.run` answers.
 */
export type AgentAnswer = InferReadonly<typeof AGENT_ANSWER>["answer"];

/**
 * What `app.agent.run.stop` answers (#1441): how many of the window's runs were stopped.
 */
export const AGENT_STOPPED = object({
  stopped: number({ min: 0, max: 1_000, whole: true }),
});

/**
 * The longest sentence a model test answers, in characters.
 */
export const MAX_MODEL_TEST_TEXT = 200;

/**
 * What the retired `app.model.test` and `app.model.try` answered (#1440; a provider test answers `PROVIDER_TEST`): whether the model answered a short
 * question, and in one sentence why not. The sentence is one of the adapter's fixed reasons or
 * the core's own refusal, and holds no key and no address.
 */
export const MODEL_TEST = object({
  test: object({
    ok: boolean(),
    text: text({ max: MAX_MODEL_TEST_TEXT }),
  }),
});

/**
 * What a model test answers.
 */
export type ModelTest = InferReadonly<typeof MODEL_TEST>["test"];
