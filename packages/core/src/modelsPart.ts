/**
 * @module
 * The core's whole model setup in one part (ADR-0539, agent chat steps 12a and 12b): the providers
 * with their one credential each, what the person chose from them, the migration of the models
 * added before providers, and the discovery of each provider's models. The core makes one, starts
 * it in the background so the first paint waits for nothing, answers the provider commands through
 * it, reads the app snapshot's model fields from it and resolves a model's id to a call through it.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["AppCore"] -->|"start"| MIGRATE["migrate, then ask every provider"]
 *   CORE -->|"app.provider.*, app.model.favorite, app.agent.model.set"| PART["ModelsPart"]
 *   PART --> SETUP["ModelSetup: providers, choices"]
 *   PART --> DISCOVERY["ProviderDiscovery: fenced worker, last good lists"]
 *   CORE -->|"snapshot"| FIELDS["models, providers, agents, favorites, recents"]
 *   CORE -->|"app.provider.models"| LISTS["the last good lists, asked again when stale"]
 *   CORE -->|"app.agent.run"| TARGET["the agent's model, or agent.disabled"]
 * ```
 *
 * An agent stores the reference of the model it was set to (ADR-0547). Whether it can run is
 * derived from what is known on every read (`agentStanding.ts`), and a turn runs on the agent's
 * model and nothing else: the core never picks another for a turned off agent.
 */
import { type AgentModelView } from "@notorious/protocol";
import {
  AGENT_MODEL_SET_INPUT,
  type AgentView,
  type FavoriteView,
  type ModelReference,
  PROVIDER_INPUT,
  PROVIDER_MODELS_INPUT,
  type ProviderModelList,
  type ProviderModels,
  type ProviderTest,
  type ProviderView,
  TRY_PROVIDER,
} from "@notorious/protocol/providers";
import {
  InvalidOperationError,
  isNotoriousError,
  NotFoundError,
} from "@notorious/validation/errors";
import type { AppState } from "@notorious/vault";
import { disabledReason } from "./agentStanding.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { logFailure } from "./failureLog.ts";
import type { KeyStore } from "./keyStore.ts";
import { type ModelAddress, ModelSetup } from "./modelSetup.ts";
import type { ModelSource } from "./modelSourcePort.ts";
import { runSetupCommand } from "./providerCommands.ts";
import { ProviderDiscovery } from "./providerDiscovery.ts";
import { type ModelList, ProviderLists } from "./providerLists.ts";

/**
 * The model fields of the app snapshot.
 */
export interface ModelsSnapshot {
  readonly models: readonly AgentModelView[];
  readonly defaultModel: string | null;
  readonly providers: readonly ProviderView[];
  readonly modelSetup: string | null;
  readonly agents: readonly AgentView[];
  readonly modelFavorites: readonly FavoriteView[];
  readonly modelRecents: readonly ModelReference[];
}

/**
 * What a turn needs to run on an agent's model: where it is reached and the model it was set to.
 */
export interface RunTarget {
  readonly address: ModelAddress;
  readonly reference: ModelReference;
}

/**
 * The model fields of a core with no model setup.
 */
export const NO_MODELS: ModelsSnapshot = {
  models: [],
  defaultModel: null,
  providers: [],
  modelSetup: null,
  agents: [],
  modelFavorites: [],
  modelRecents: [],
};

/**
 * The core's model setup.
 */
export class ModelsPart {
  readonly setup: ModelSetup;
  readonly discovery: ProviderDiscovery;
  readonly #lists: ProviderLists;
  readonly #changed: () => void;
  #starting: Promise<void> = Promise.resolve();

  /**
   * A part over `state` and `keys`, asking providers through `source` and keeping their lists in
   * `folder` (in memory when null). `changed` tells the page to read again.
   */
  constructor(
    state: AppState,
    keys: KeyStore,
    newId: () => string,
    source: ModelSource,
    folder: string | null,
    changed: () => void,
  ) {
    const lists = new ProviderLists(folder);
    this.#lists = lists;
    this.#changed = changed;
    this.setup = new ModelSetup(state, keys, newId, {
      changed,
      forgetList: (provider) => lists.remove(provider),
    });
    this.discovery = new ProviderDiscovery(this.setup, source, lists);
  }

  /**
   * Carries the models added before providers over and then asks each provider for its models, in
   * the background: the start awaits neither, no failure is left unhandled, and the page is told to
   * read again at the end.
   */
  start(): void {
    this.#starting = this.#start();
  }

  /**
   * Settles when the background start has told the page to read again; at once when none began.
   * It never rejects: a failure of the start is logged inside it.
   */
  started(): Promise<void> {
    return this.#starting;
  }

  async #start(): Promise<void> {
    try {
      await this.#finish(await this.setup.start());
    } catch (error) {
      logFailure(error);
    }
    this.#changed();
  }

  /**
   * After a migration that finished: list files of providers that are gone are swept, then every
   * provider is asked for its models.
   */
  async #finish(outcome: { readonly done: boolean }): Promise<void> {
    if (!outcome.done) return;
    const known = new Set((await this.setup.providers.list()).map((provider) => provider.id));
    await this.#lists.sweep(known).catch((error) => logFailure(error));
    await this.discovery.refreshAll();
  }

  /**
   * The model fields of the snapshot: what is kept now, never waiting for the migration.
   */
  async snapshot(): Promise<ModelsSnapshot> {
    const providers = [...await this.setup.providerViews()];
    return {
      models: [...await this.setup.modelViews()],
      defaultModel: await this.setup.defaultModel(),
      providers,
      modelSetup: this.setup.note,
      agents: await this.#agentViews(providers),
      modelFavorites: (await this.setup.choices.favorites()).map((favorite) => ({
        provider: favorite.provider,
        model: favorite.model,
        ...(favorite.name === undefined ? {} : { name: favorite.name }),
      })),
      modelRecents: [...await this.setup.choices.recents()],
    };
  }

  /**
   * The agents, each with why it is turned off when it is. Derived on every read from what is known
   * now, never kept: the last good list of the one provider an agent's model names is read, and
   * only that one.
   */
  async #agentViews(providers: readonly ProviderView[]): Promise<readonly AgentView[]> {
    const agents = await this.setup.choices.agents();
    const lists = new Map<string, ModelList | null>();
    const now = Date.now();
    for (const agent of agents) {
      const provider = agent.model?.provider;
      if (provider === undefined || lists.has(provider)) continue;
      if (providers.some((one) => one.id === provider)) {
        lists.set(
          provider,
          await this.discovery.listOf(provider).catch((error) =>
            loggedFallback(error, null, "core")
          ),
        );
      }
    }
    return agents.map((agent) => {
      const disabled = disabledReason(agent.model, providers, lists, now);
      return disabled === null ? agent : { ...agent, disabled };
    });
  }

  /**
   * What a turn on `agent` (the built-in one when left out) needs, or null when the agent has no
   * model or the caller names a model that is not the agent's. A turned off agent is refused by
   * code, `agent.disabled`, never run on another model, however obvious the choice. `model`, when
   * given, is a favorite's id and must be the agent's own model.
   */
  async runTarget(agent: string | undefined, model: string | undefined): Promise<RunTarget | null> {
    await this.setup.ready();
    const record = await this.setup.agentRecord(agent);
    const reference = record?.model ?? null;
    if (reference === null) return null;
    if (model !== undefined && !await this.#isFavoriteOf(model, reference)) return null;
    const views = await this.#agentViews([...await this.setup.providerViews()]);
    const disabled = views.find((view) => view.id === record?.id)?.disabled;
    if (disabled !== undefined) {
      throw new InvalidOperationError({
        code: "agent.disabled",
        message: "That agent is turned off because its model is not available.",
        context: { reason: disabled.code },
      });
    }
    const address = await this.setup.addressOf(reference);
    return address === null ? null : { address, reference };
  }

  async #isFavoriteOf(id: string, reference: ModelReference): Promise<boolean> {
    const favorite = (await this.setup.choices.favorites()).find((one) => one.id === id);
    return favorite !== undefined && favorite.provider === reference.provider &&
      favorite.model === reference.model;
  }

  /**
   * Whether the model a turn started on can still be asked, checked between its steps: null when it
   * can, else the code of what changed. The credential is read again, since a key removed while the
   * turn ran is what the turn must not keep using.
   */
  async availability(reference: ModelReference): Promise<string | null> {
    const providers = [...await this.setup.providerViews()];
    const lists = new Map([[reference.provider, await this.discovery.listOf(reference.provider)]]);
    const reason = disabledReason(reference, providers, lists, Date.now());
    if (reason !== null) return reason.code;
    try {
      await this.setup.providers.credentials(reference.provider);
    } catch (error) {
      if (isNotoriousError(error, "provider.credential-missing")) {
        return "provider.credential-missing";
      }
      throw error;
    }
    return null;
  }

  /**
   * The last good lists of the models of one provider, or of every provider that has one. With
   * `refresh`, a provider whose list is none or older than ten minutes is asked again first, which
   * is what opening the model menu does; the page asks without it first, so the menu opens at once
   * from what is kept. Names only: neither a key nor an address is in it.
   */
  async modelLists(input: unknown): Promise<ProviderModels> {
    const read = PROVIDER_MODELS_INPUT.read(input, "input");
    const providers = (await this.setup.providers.list()).map((one) => one.id);
    const wanted = read.provider === undefined
      ? providers
      : providers.filter((id) => id === read.provider);
    if (read.provider !== undefined && wanted.length === 0) {
      throw new NotFoundError({
        code: "provider.not-found",
        message: "That provider is not set up.",
        context: { what: "provider" },
      });
    }
    const lists: ProviderModelList[] = [];
    // The page is told to read again only when a provider was asked again, since only then can how it
    // stands have changed; a menu opened on fresh lists says nothing.
    let asked = false;
    for (const provider of wanted) {
      if (read.refresh === true && await this.discovery.isStale(provider)) asked = true;
      const kept = read.refresh === true
        ? await this.discovery.refreshIfStale(provider)
        : await this.discovery.listOf(provider);
      if (kept !== null) {
        lists.push({ provider, read: kept.read, cut: kept.cut, models: [...kept.models] });
      }
    }
    if (asked) this.#changed();
    return { lists };
  }

  /**
   * Unlocks nothing itself: runs the migration again once the key file is open, and then asks the
   * providers for their models as the start does.
   */
  async resume(): Promise<void> {
    const outcome = await this.setup.start();
    // The providers are asked in the background, so unlocking answers as soon as the models moved.
    void this.#finish(outcome).catch((error) => logFailure(error)).finally(() => this.#changed());
  }

  /**
   * Runs one of the provider commands. Answers a test for the commands that ask a provider
   * (`app.provider.try` and `app.provider.test`) and null for the rest, whose answer is the app
   * snapshot the caller makes. A command that changes how a provider stands tells the page.
   */
  async run(
    name: string,
    input: unknown,
  ): Promise<{ readonly test: ProviderTest } | ProviderModels | null> {
    if (name === "app.provider.try") {
      return { test: await this.discovery.tryProvider(TRY_PROVIDER.read(input, "input")) };
    }
    await this.setup.ready();
    if (name === "app.provider.models") return await this.modelLists(input);
    if (name === "app.agent.model.set") await this.#requireListed(input);
    if (name === "app.provider.test" || name === "app.provider.refresh") {
      const test = await this.#refresh(PROVIDER_INPUT.read(input, "input").provider);
      return name === "app.provider.test" ? { test } : null;
    }
    if (!await runSetupCommand(name, input, this.setup)) {
      throw new NotFoundError({
        message: "That command is not known.",
        context: { what: "command" },
      });
    }
    return null;
  }

  /**
   * Refuses to set an agent to a model the provider's last good list does not hold, which is a
   * model that disappeared between the menu opening and the pick: nothing is changed and the person
   * is told by code. A provider that offers no list, or whose list was cut, is trusted, since the
   * absence proves nothing there.
   */
  async #requireListed(input: unknown): Promise<void> {
    const read = AGENT_MODEL_SET_INPUT.read(input, "input");
    const list = await this.discovery.listOf(read.provider).catch((error) =>
      loggedFallback(error, null, "core")
    );
    if (list === null || list.cut || list.models.includes(read.model)) return;
    throw new NotFoundError({
      code: "model.not-listed",
      message: "The provider no longer lists that model.",
      context: { what: "model" },
    });
  }

  /**
   * Asks a provider for its models and tells the page to read again, since how it stands changed.
   */
  async #refresh(provider: string): Promise<ProviderTest> {
    const test = await this.discovery.refresh(provider);
    this.#changed();
    return test;
  }
}
