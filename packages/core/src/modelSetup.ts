/**
 * @module
 * Where the core keeps a person's model setup (ADR-0539, agent chat step 12a): the providers with
 * their one credential each (`providerStore.ts`), what the person chose from them (favorites,
 * recents and the agents' models, `modelChoices.ts`), and the migration of the models added before
 * providers (`modelMigration.ts`), which this runs once at start.
 *
 * Every command that changes the setup waits for the migration, so it never meets half a list. A
 * read for the app snapshot never waits: it shows what is kept now, and the core tells the page to
 * read again when the migration ends, so the first paint waits for nothing.
 *
 * Until the model menu replaces the chat's model list (steps 12c and 12d), the chat still asks a
 * model by an id: a favorite keeps the id its model record had, so the list the chat reads
 * (`modelViews`) is the favorites, the default is the built-in agent's model, and `credentials`
 * resolves an id to its provider's address and one key.
 *
 * ```mermaid
 * flowchart LR
 *   START["start"] --> MIGRATE["migrateModels"]
 *   MIGRATE --> READY["ready: commands run"]
 *   PROVIDERS["ProviderStore"] --> VIEWS["providerViews: no key"]
 *   CHOICES["ModelChoices"] --> LIST["modelViews: favorites, for the chat"]
 *   CHOICES --> DEFAULT["defaultModel: the built-in agent's model"]
 *   LIST --> CREDENTIALS["credentials(id): provider address, one key"]
 *   PROVIDERS --> CREDENTIALS
 * ```
 */
import { AGENT_MODEL_ID, type AgentModelView, MAX_AGENT_MODELS } from "@notorious/protocol";
import {
  type AgentRecord,
  BOARD_AGENT_ID,
  MAX_MODEL_FAVORITES,
  type ModelFavorite,
  type ModelReference,
  type ProviderRecord,
  type ProviderStatus,
  type ProviderView,
} from "@notorious/protocol/providers";
import { LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import type { AppState } from "@notorious/vault";
import { check } from "@notorious/validation";
import { logFailure } from "./failureLog.ts";
import type { KeyStore } from "./keyStore.ts";
import { migrateModels, type MigrationOutcome, type SetupNote } from "./modelMigration.ts";
import { ModelChoices, startingAgents } from "./modelChoices.ts";
import { PROVIDER_NOT_SET_UP, ProviderStore } from "./providerStore.ts";

/**
 * What a refusal says for a model that is not in the list the chat asks.
 */
export const MODEL_NOT_ADDED = "That model is not added.";

/**
 * Where a model is reached and what it is called there, with the key it needs.
 */
export interface ModelAddress {
  readonly endpoint: string;
  readonly model: string;
  readonly key: string | null;
}

/**
 * How a provider stood when last asked for its models, in what the views read.
 */
export interface ProviderStanding {
  readonly status: ProviderStatus;
  readonly models?: number;
  /**
   * The key store no longer holds the key the provider needs, so the provider is shown as having
   * none: a key that was lost is not a key the provider refused.
   */
  readonly keyLost?: true;
}

/**
 * What the setup tells its owner.
 */
export interface SetupHooks {
  /**
   * The page should read again: the migration ended, or the setup changed.
   */
  readonly changed: () => void;
  /**
   * Lets go of the model list kept for a provider that was removed.
   */
  readonly forgetList: (provider: string) => Promise<void>;
}

/**
 * The model setup of this device.
 */
export class ModelSetup {
  readonly providers: ProviderStore;
  readonly choices: ModelChoices;
  readonly #state: AppState;
  readonly #newId: () => string;
  readonly #hooks: SetupHooks;
  readonly #keys: KeyStore;
  readonly #standing = new Map<string, ProviderStanding>();
  #started: Promise<MigrationOutcome> | null = null;
  #outcome: MigrationOutcome = { done: false, note: null };
  #settled = false;

  constructor(state: AppState, keys: KeyStore, newId: () => string, hooks: SetupHooks) {
    this.#state = state;
    this.#keys = keys;
    this.#newId = newId;
    this.#hooks = hooks;
    this.choices = new ModelChoices(state);
    this.providers = new ProviderStore(state, keys, newId, {
      forget: async (provider) => {
        this.#standing.delete(provider);
        await this.choices.forgetProvider(provider);
        await hooks.forgetList(provider).catch((error) => logFailure(error));
      },
    });
  }

  /**
   * Runs the migration once, and again when called after a run that waited (a key file that was
   * shut and is now open). Answers how it ended.
   */
  start(): Promise<MigrationOutcome> {
    if (this.#started !== null && (this.#outcome.done || !this.#settled)) return this.#started;
    this.#settled = false;
    this.#started = migrateModels({
      state: this.#state,
      keys: this.#keys,
      choices: this.choices,
      newId: this.#newId,
    }).then(async (outcome) => {
      this.#outcome = outcome;
      if (outcome.done) await this.#sweep().catch((error) => logFailure(error));
      this.#settled = true;
      this.#hooks.changed();
      return outcome;
    });
    return this.#started;
  }

  /**
   * Waits for the migration, so a command never meets half a list.
   */
  async ready(): Promise<void> {
    await this.start();
  }

  /**
   * What the person is told about the setup, in one code the page says in words, or null.
   */
  get note(): SetupNote | null {
    return this.#outcome.note;
  }

  /**
   * Records how a provider stood when last asked for its models.
   */
  setStanding(provider: string, standing: ProviderStanding): void {
    this.#standing.set(provider, standing);
  }

  /**
   * The providers as the snapshot lists them: no key, only whether one is kept and its ends.
   */
  async providerViews(): Promise<readonly ProviderView[]> {
    return (await this.providers.list()).map((record) =>
      viewOf(record, this.#standing.get(record.id))
    );
  }

  /**
   * The models the chat asks, as the list it reads: the favorites whose provider is set up, at
   * most the most the list holds, the built-in agent's model first so that the model the chat
   * shows is the model it asks even when there are more favorites than the list holds. A key is
   * never among them.
   */
  async modelViews(): Promise<readonly AgentModelView[]> {
    const providers = await this.providers.list();
    const chosen = await this.defaultModel();
    const views: AgentModelView[] = [];
    for (const favorite of await this.choices.favorites()) {
      const provider = providers.find((one) => one.id === favorite.provider);
      if (provider === undefined) continue;
      const view = modelViewOf(favorite, provider);
      if (favorite.id === chosen) views.unshift(view);
      else views.push(view);
    }
    return views.slice(0, MAX_AGENT_MODELS);
  }

  /**
   * The id of the model the chat asks: the favorite the built-in agent's model is, else null.
   */
  async defaultModel(): Promise<string | null> {
    const agents = await this.choices.agents();
    const model = (agents.find((agent) => agent.id === BOARD_AGENT_ID) ?? agents[0])?.model;
    if (model === null || model === undefined) return null;
    const favorite = (await this.choices.favorites()).find((one) =>
      one.provider === model.provider && one.model === model.model
    );
    return favorite?.id ?? null;
  }

  /**
   * What a call to the model with this id needs, or null when it is not one of the favorites. The
   * key leaves the store only here, for a call.
   */
  async credentials(id: string): Promise<ModelAddress | null> {
    await this.ready();
    const read = check(AGENT_MODEL_ID, id);
    if (!read.ok) return null;
    const favorite = (await this.choices.favorites()).find((one) => one.id === read.value);
    if (favorite === undefined) return null;
    const found = await this.providers.credentials(favorite.provider);
    if (found === null) return null;
    return { endpoint: found.provider.address, model: favorite.model, key: found.key };
  }

  /**
   * Where a model is reached and the key it needs, from a reference, or null when its provider is
   * not set up. The key leaves the store only here, for a call.
   */
  async addressOf(reference: ModelReference): Promise<ModelAddress | null> {
    const found = await this.providers.credentials(reference.provider);
    if (found === null) return null;
    return { endpoint: found.provider.address, model: reference.model, key: found.key };
  }

  /**
   * An agent as kept: the built-in one when `id` is left out.
   */
  async agentRecord(id: string = BOARD_AGENT_ID): Promise<AgentRecord | undefined> {
    return (await this.choices.agents()).find((agent) => agent.id === id);
  }

  /**
   * Keeps a model under a provider as a favorite, or lets it go (`favorite` false), with the name
   * the person gives it. A provider that is not set up is refused.
   */
  async favorite(
    input: {
      provider: string;
      model: string;
      favorite?: boolean | undefined;
      name?: string | undefined;
    },
  ): Promise<void> {
    await this.ready();
    await this.#requireProvider(input.provider);
    await this.choices.serial(async () => {
      const kept = await this.choices.favorites(true);
      const same = (one: ModelFavorite) =>
        one.provider === input.provider && one.model === input.model;
      if (input.favorite === false) {
        await this.choices.saveFavorites(kept.filter((one) => !same(one)));
        return;
      }
      await this.choices.saveFavorites(this.#withFavorite(kept, input, same));
    });
  }

  /**
   * Sets the model an agent uses (the built-in agent when `agent` is left out) and keeps it as the
   * model used last. It does not become a favorite: the menu lists what the provider offers, so
   * choosing among five hundred models is never limited by the fifty a person may star.
   */
  async setAgentModel(
    input: { agent?: string | undefined; provider: string; model: string },
  ): Promise<void> {
    await this.ready();
    await this.#requireProvider(input.provider);
    await this.choices.serial(async () => {
      const id = input.agent ?? BOARD_AGENT_ID;
      const agents = await this.choices.agents(true);
      const model = { provider: input.provider, model: input.model };
      const present = agents.some((agent) => agent.id === id);
      if (!present && id !== BOARD_AGENT_ID) {
        throw new NotFoundError({
          message: "That agent is not there.",
          context: { what: "agent" },
        });
      }
      const next = present
        ? agents.map((agent) => agent.id === id ? { ...agent, model } : agent)
        : startingAgents(model);
      await this.choices.saveAgents(next);
    });
    await this.choices.recordRecent({ provider: input.provider, model: input.model });
  }

  /**
   * The favorites with this model kept, its name as given: the favorite already there with the
   * name changed, else a new one. Refused past the most kept.
   */
  #withFavorite(
    kept: readonly ModelFavorite[],
    input: { provider: string; model: string; name?: string | undefined },
    same: (one: ModelFavorite) => boolean,
  ): readonly ModelFavorite[] {
    const found = kept.find(same);
    const named = (one: ModelFavorite): ModelFavorite => {
      const { name: _old, ...rest } = one;
      return input.name === undefined ? rest : { ...rest, name: input.name };
    };
    if (found !== undefined) return kept.map((one) => same(one) ? named(one) : one);
    if (kept.length >= MAX_MODEL_FAVORITES) {
      throw new LimitExceededError({
        message: `You can keep up to ${MAX_MODEL_FAVORITES} favorite models.`,
        context: { limit: MAX_MODEL_FAVORITES },
      });
    }
    return [...kept, named({ id: this.#newId(), provider: input.provider, model: input.model })];
  }

  async #requireProvider(id: string): Promise<void> {
    if (await this.providers.get(id) === undefined) {
      throw new NotFoundError({
        code: "provider.not-found",
        message: PROVIDER_NOT_SET_UP,
        context: { what: "provider" },
      });
    }
  }

  /**
   * Lets go of what names a provider that is gone, which a crash between removing the record and
   * letting the rest go leaves behind.
   */
  async #sweep(): Promise<void> {
    const known = new Set((await this.providers.list()).map((provider) => provider.id));
    for (const favorite of await this.choices.favorites()) {
      if (!known.has(favorite.provider)) await this.choices.forgetProvider(favorite.provider);
    }
    for (const recent of await this.choices.recents()) {
      if (!known.has(recent.provider)) await this.choices.forgetProvider(recent.provider);
    }
  }
}

/**
 * A provider as the snapshot lists it.
 */
function viewOf(record: ProviderRecord, standing: ProviderStanding | undefined): ProviderView {
  return {
    ...record,
    ...(standing?.keyLost === true ? { keyed: false } : {}),
    status: standing?.status ?? "unchecked",
    ...(standing?.models === undefined ? {} : { models: standing.models }),
  };
}

/**
 * A favorite as the list the chat reads shows it.
 */
function modelViewOf(favorite: ModelFavorite, provider: ProviderRecord): AgentModelView {
  return {
    id: favorite.id,
    provider: provider.kind,
    model: favorite.model,
    endpoint: provider.address,
    keyed: provider.keyed,
    ...(favorite.name === undefined ? {} : { name: favorite.name }),
    ...(provider.keyStart === undefined ? {} : { keyStart: provider.keyStart }),
    ...(provider.keyEnd === undefined ? {} : { keyEnd: provider.keyEnd }),
  };
}
