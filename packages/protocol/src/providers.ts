/**
 * @module
 * The providers a person sets up (ADR-0539, agent chat step 12a): one record for each service or
 * local server, with one credential for all its models. A provider is `{ id, kind, address,
 * label? }` in app state on this device; its key, when its kind needs one, is kept apart from
 * that state under the provider's id, and is never part of anything the core sends back: a
 * provider as listed (`PROVIDER_VIEW`) says only that a key is kept and the few characters at
 * its ends a row shows (`keyEnds`).
 *
 * The models a person chose are references (`{ provider, model }`), not records: a favorite
 * (`MODEL_FAVORITE`) is one a person keeps in the model menu, and an agent (`AGENT_RECORD`)
 * stores the reference of the model it was set to. A removed provider takes its credential, its
 * favorites and its recents with it.
 *
 * ```mermaid
 * flowchart LR
 *   FORM["Set up a provider: kind, address, key once"] -->|"app.provider.add"| CORE["Core"]
 *   CORE -->|"key, under the provider's id"| STORE[("Key store")]
 *   CORE -->|"id, kind, address, label"| STATE[("App state: providers")]
 *   STATE -->|"providers in app.snapshot, keyed and key ends"| PAGE["Settings, the chat"]
 *   FAV[("modelFavorites: provider, model")] --> STATE
 *   AGENT[("agents: model reference")] --> STATE
 * ```
 */
import {
  AGENT_MODEL_ID,
  AGENT_MODEL_KEY,
  AGENT_MODEL_LABEL,
  AGENT_MODEL_NAME,
} from "./agentModel.ts";
import {
  ENDPOINT_FIELD,
  endpointProblem,
  hasUnseen,
  KEY_PATTERN,
  MAX_MODEL_ENDPOINT,
  MAX_MODEL_KEY,
  MAX_MODEL_LABEL,
  modelProviderKind,
  PROVIDER_FIELD,
} from "./agentModel.ts";
export { KEY_PATTERN, MAX_MODEL_ENDPOINT, MAX_MODEL_KEY } from "./agentModel.ts";
import { object as commandObject } from "./schema.ts";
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
 * The name a person gives a provider: visible characters, no space at either end.
 */
export const PROVIDER_LABEL = refine(
  text({ min: 1, max: MAX_MODEL_LABEL, description: "The name the person calls the provider" }),
  (name) => name === name.trim() && !hasUnseen(name),
  "must be a name of visible characters with no space at either end",
);

/**
 * The most providers a person keeps: more than anyone uses, so the list, and the credentials
 * behind it, stay small.
 */
export const MAX_PROVIDERS = 20;

/**
 * The most favorite models kept (ADR-0539 decision 4).
 */
export const MAX_MODEL_FAVORITES = 50;

/**
 * The most recently used models kept (ADR-0539 decision 4).
 */
export const MAX_MODEL_RECENTS = 8;

/**
 * The most agent records kept; the list is a list so named agents can follow without another
 * migration (ADR-0539 decision 5).
 */
export const MAX_AGENT_RECORDS = 20;

/**
 * The id of the built-in agent's record.
 */
export const BOARD_AGENT_ID = "board";

/**
 * What the built-in agent is called.
 */
export const BOARD_AGENT_NAME = "Board agent";

/**
 * The finer reason a refusal carries to the page as its `problem` when a provider of that kind and
 * address is already set up, so the page can use it as it is instead of saying a failure.
 */
export const PROVIDER_EXISTS_PROBLEM = "provider.exists";

/**
 * The id of a provider as kept: a ULID the core makes.
 */
export const PROVIDER_ID = text({
  min: 26,
  max: 26,
  pattern: /^[0-9A-HJKMNP-TV-Z]{26}$/,
  description: "The provider's id",
});

/**
 * The address of a provider in the one form two records of it are compared in: the address as the
 * URL standard writes it, with no trailing slash, so `HTTP://LocalHost:11434/v1/` and
 * `http://localhost:11434/v1` are one address. A text that is not an address is returned as given.
 */
export function normalizedAddress(address: string): string {
  const url = URL.parse(address);
  return (url === null ? address : url.href).replace(/\/+$/, "");
}

/**
 * Why an address does not fit a kind of provider, or null when it does: a kind with an address of
 * its own takes that address and no other, and every address passes the one address rule. It is
 * asked again before a stored provider's key is read, so a record that was edited by hand, or kept
 * by an older build, never sends a key to a host its kind does not allow.
 */
export function addressProblem(kindId: string, address: string): string | null {
  const kind = modelProviderKind(kindId);
  if (kind === undefined) return "that kind of provider is not known";
  if (kind.fixedEndpoint && address !== kind.endpoint) {
    return `The address must be ${kind.endpoint}.`;
  }
  const problem = endpointProblem(address, kind.local);
  return problem === null ? null : `The address ${problem}.`;
}

/**
 * Why a provider as given cannot be set up, or null when it can: the address and the key must fit
 * the kind. A provider with an address of its own takes that address and no other, so a look-alike
 * host is never handed the key. The reason never holds the key.
 */
export function providerProblem(
  input: { readonly kind: string; readonly address: string; readonly key?: string | undefined },
): string | null {
  const kind = modelProviderKind(input.kind);
  const problem = addressProblem(input.kind, input.address);
  if (kind === undefined || problem !== null) return problem;
  if (kind.keyRequired && input.key === undefined) return "This provider needs your key.";
  if (
    input.key !== undefined && (input.key.length > MAX_MODEL_KEY || !KEY_PATTERN.test(input.key))
  ) {
    return "The key holds a space or a character keys never hold. Copy it again.";
  }
  return null;
}

/**
 * How a provider stood when it was last asked for its models (ADR-0539 decision 3): not asked yet,
 * answered, not reachable, its key refused, no list to give, or an answer that is not a list.
 */
export const PROVIDER_STATUSES = [
  "unchecked",
  "reachable",
  "unreachable",
  "key-refused",
  "not-offered",
  "not-protocol",
] as const;

/**
 * How a provider stood when it was last asked for its models.
 */
export type ProviderStatus = (typeof PROVIDER_STATUSES)[number];

/**
 * A provider as kept in app state: its id, kind, address, the person's name for it, whether a
 * credential is kept and the ends of it a row shows. Never the credential.
 */
export const PROVIDER_RECORD = object({
  id: PROVIDER_ID,
  kind: PROVIDER_FIELD,
  address: text({ min: 1, max: MAX_MODEL_ENDPOINT }),
  label: optional(PROVIDER_LABEL),
  keyed: boolean(),
  keyStart: optional(text({ min: 1, max: 6, pattern: KEY_PATTERN })),
  keyEnd: optional(text({ min: 4, max: 4, pattern: KEY_PATTERN })),
});

/**
 * A provider as kept.
 */
export type ProviderRecord = InferReadonly<typeof PROVIDER_RECORD>;

/**
 * The providers as kept.
 */
export const PROVIDER_RECORDS = list(PROVIDER_RECORD, { max: MAX_PROVIDERS });

/**
 * A provider as the app snapshot lists it: the record and how it stood when last asked for its
 * models, with how many it listed. No credential, ever.
 */
export const PROVIDER_VIEW = object({
  id: PROVIDER_ID,
  kind: PROVIDER_FIELD,
  address: text({ min: 1, max: MAX_MODEL_ENDPOINT }),
  label: optional(PROVIDER_LABEL),
  keyed: boolean(),
  keyStart: optional(text({ min: 1, max: 6, pattern: KEY_PATTERN })),
  keyEnd: optional(text({ min: 4, max: 4, pattern: KEY_PATTERN })),
  status: oneOf(PROVIDER_STATUSES),
  models: optional(number({ min: 0, max: 100_000, whole: true })),
});

/**
 * A provider as the snapshot lists it.
 */
export type ProviderView = InferReadonly<typeof PROVIDER_VIEW>;

/**
 * The providers as the snapshot lists them.
 */
export const PROVIDER_VIEWS = list(PROVIDER_VIEW, { max: MAX_PROVIDERS });

/**
 * What `app.provider.add` takes (ADR-0539 decision 7): the kind, the address (the kind's own for a
 * kind that has one), the person's key (once, and none for a kind that needs none) and a name. The
 * fields are read here; that the address and the key fit the kind is `providerProblem`'s, which the
 * core and the form both ask.
 */
export const ADD_PROVIDER = commandObject({
  kind: PROVIDER_FIELD,
  address: ENDPOINT_FIELD,
  key: optional(AGENT_MODEL_KEY),
  label: optional(PROVIDER_LABEL),
});

/**
 * What `app.provider.add` takes.
 */
export type AddProvider = InferReadonly<typeof ADD_PROVIDER>;

/**
 * What `app.provider.try` takes: a provider as typed into setup, read as `app.provider.add` reads
 * one, whose key is used for one call and kept nowhere.
 */
export const TRY_PROVIDER = commandObject({
  kind: PROVIDER_FIELD,
  address: ENDPOINT_FIELD,
  key: optional(AGENT_MODEL_KEY),
});

/**
 * What `app.provider.try` takes.
 */
export type TryProvider = InferReadonly<typeof TRY_PROVIDER>;

/**
 * What a command about one provider takes: the provider, by its id.
 */
export const PROVIDER_INPUT = commandObject({ provider: PROVIDER_ID });

/**
 * What renaming a provider takes: the provider, and the name of the person's own, left out to show
 * the kind's name again.
 */
export const PROVIDER_RENAME_INPUT = commandObject({
  provider: PROVIDER_ID,
  label: optional(AGENT_MODEL_LABEL),
});

/**
 * What replacing a provider's key takes: the provider and the new key, sent once.
 */
export const PROVIDER_KEY_REPLACE_INPUT = commandObject({
  provider: PROVIDER_ID,
  key: AGENT_MODEL_KEY,
});

/**
 * A model as an agent or a favorite names it: the provider's id and the model's id as that
 * provider lists it.
 */
export const MODEL_REFERENCE = object({
  provider: PROVIDER_ID,
  model: AGENT_MODEL_NAME,
});

/**
 * A model reference.
 */
export type ModelReference = InferReadonly<typeof MODEL_REFERENCE>;

/**
 * A favorite model as kept: the model under its provider, the name the person gave it (a model a
 * person added before ADR-0539 keeps its name) and the id the chat still asks it by until the
 * model menu replaces the list (steps 12c and 12d).
 */
export const MODEL_FAVORITE = object({
  id: AGENT_MODEL_ID,
  provider: PROVIDER_ID,
  model: AGENT_MODEL_NAME,
  name: optional(AGENT_MODEL_LABEL),
});

/**
 * A favorite model as kept.
 */
export type ModelFavorite = InferReadonly<typeof MODEL_FAVORITE>;

/**
 * The favorites as kept.
 */
export const MODEL_FAVORITES = list(MODEL_FAVORITE, { max: MAX_MODEL_FAVORITES });

/**
 * The recently used models as kept, newest first.
 */
export const MODEL_RECENTS = list(MODEL_REFERENCE, { max: MAX_MODEL_RECENTS });

/**
 * One agent as kept (ADR-0539 decision 5): its id, its name and the model it was set to, null
 * when it has none.
 */
export const AGENT_RECORD = object({
  id: text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]*$/ }),
  name: AGENT_MODEL_LABEL,
  model: nullable(MODEL_REFERENCE),
});

/**
 * One agent as kept.
 */
export type AgentRecord = InferReadonly<typeof AGENT_RECORD>;

/**
 * The agents as kept.
 */
export const AGENT_RECORDS = list(AGENT_RECORD, { max: MAX_AGENT_RECORDS });

/**
 * The codes an agent is disabled for (ADR-0539 decision 6, ADR-0547): its provider was removed, its
 * credential is gone, or the provider refused it, its model is no longer in the provider's last good list, or
 * its provider has not answered for good. Each is a registered error code, and the words a person
 * reads come from the catalog by it.
 */
export const AGENT_DISABLED_CODES = [
  "provider.not-found",
  "provider.credential-missing",
  "provider.credential-refused",
  "model.not-listed",
  "provider.unreachable-for-good",
] as const;

/**
 * Why an agent is disabled.
 */
export type AgentDisabledCode = (typeof AGENT_DISABLED_CODES)[number];

/**
 * Why an agent is turned off: one of the codes, and for a provider that has not answered, the whole
 * days it has been silent. Never a word a server sent.
 */
export const AGENT_DISABLED = object({
  code: oneOf(AGENT_DISABLED_CODES),
  days: optional(number({ min: 0, max: 36_500, whole: true })),
});

/**
 * Why an agent is turned off.
 */
export type AgentDisabled = InferReadonly<typeof AGENT_DISABLED>;

/**
 * One agent as the app snapshot lists it: the record, and, derived on every read and never kept,
 * why it is turned off when it is. The model is a reference, the provider's id and the model's id.
 */
export const AGENT_VIEW = object({
  id: text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]*$/ }),
  name: AGENT_MODEL_LABEL,
  model: nullable(MODEL_REFERENCE),
  disabled: optional(AGENT_DISABLED),
});

/**
 * One agent as the snapshot lists it.
 */
export type AgentView = InferReadonly<typeof AGENT_VIEW>;

/**
 * The agents as the snapshot lists them.
 */
export const AGENT_VIEWS = list(AGENT_VIEW, { max: MAX_AGENT_RECORDS });

/**
 * A favorite model as the snapshot lists it, for the model menu: the model under its provider and
 * the name the person gave it.
 */
export const FAVORITE_VIEW = object({
  provider: PROVIDER_ID,
  model: AGENT_MODEL_NAME,
  name: optional(AGENT_MODEL_LABEL),
});

/**
 * A favorite model as the snapshot lists it.
 */
export type FavoriteView = InferReadonly<typeof FAVORITE_VIEW>;

/**
 * The fields of the app snapshot that are about providers (ADR-0539): the providers set up, each
 * with `keyed` and the ends of its key and never a key, one code saying what the person is told
 * about carrying the models added before providers over (null when nothing), the agents with the
 * reason each is turned off, and what the person chose for the model menu: the favorites and the
 * models used last. All are absent from an older core.
 */
export const PROVIDER_SNAPSHOT_FIELDS = {
  providers: optional(PROVIDER_VIEWS),
  modelSetup: optional(nullable(text({ max: 64 }))),
  agents: optional(AGENT_VIEWS),
  modelFavorites: optional(list(FAVORITE_VIEW, { max: MAX_MODEL_FAVORITES })),
  modelRecents: optional(MODEL_RECENTS),
};

/**
 * What `app.model.favorite` takes: a model under a provider kept as a favorite or let go, with the
 * name the person gives it (left out to show the provider's name for it).
 */
export const MODEL_FAVORITE_INPUT = commandObject({
  provider: PROVIDER_ID,
  model: AGENT_MODEL_NAME,
  favorite: optional(boolean()),
  name: optional(AGENT_MODEL_LABEL),
});

/**
 * What `app.agent.model.set` takes: the agent (the built-in one when left out) and the model it
 * is set to.
 */
export const AGENT_MODEL_SET_INPUT = commandObject({
  agent: optional(text({ min: 1, max: 40, pattern: /^[a-z][a-z0-9-]*$/ })),
  provider: PROVIDER_ID,
  model: AGENT_MODEL_NAME,
});

/**
 * What `app.provider.test` and `app.provider.try` answer: whether the provider answered with its
 * models, how it stood, how many it listed and whether the list was cut. No word the server sent.
 */
export const PROVIDER_TEST = object({
  test: object({
    ok: boolean(),
    status: oneOf(PROVIDER_STATUSES),
    models: number({ min: 0, max: 100_000, whole: true }),
    cut: boolean(),
  }),
});

/**
 * What a provider test answers.
 */
export type ProviderTest = InferReadonly<typeof PROVIDER_TEST>["test"];

/**
 * What `app.provider.models` takes (ADR-0547): the provider whose models are wanted (every provider
 * when left out), and whether to ask a provider again when its list is none or older than ten
 * minutes, which is what opening the model menu does. Left out, only the lists kept are read.
 */
export const PROVIDER_MODELS_INPUT = commandObject({
  provider: optional(PROVIDER_ID),
  refresh: optional(boolean()),
});

/**
 * What `app.provider.models` takes.
 */
export type ProviderModelsInput = InferReadonly<typeof PROVIDER_MODELS_INPUT>;

/**
 * The last good list of one provider's models as the model menu reads it: when it was read, whether
 * it was cut at the most kept, and the models' names as the provider lists them. Names only, no
 * address and no key; the page draws every one as text.
 */
export const PROVIDER_MODEL_LIST = object({
  provider: PROVIDER_ID,
  read: number({ min: 0, max: 8_640_000_000_000_000, whole: true }),
  cut: boolean(),
  models: list(AGENT_MODEL_NAME, { max: 500 }),
});

/**
 * The last good list of one provider's models.
 */
export type ProviderModelList = InferReadonly<typeof PROVIDER_MODEL_LIST>;

/**
 * What `app.provider.models` answers: the lists kept, for the providers that have one.
 */
export const PROVIDER_MODELS = object({
  lists: list(PROVIDER_MODEL_LIST, { max: MAX_PROVIDERS }),
});

/**
 * What `app.provider.models` answers.
 */
export type ProviderModels = InferReadonly<typeof PROVIDER_MODELS>;
