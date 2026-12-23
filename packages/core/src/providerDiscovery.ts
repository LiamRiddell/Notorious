/**
 * @module
 * Knowing which models each provider offers (ADR-0539 decision 3, agent chat step 12b). A provider
 * with its credential, or one that needs none, is asked for its models through the model source
 * (the shell host's model worker, fenced to that provider's one host and port), and the last good
 * list is kept in a device file (`providerLists.ts`) so the model menu opens at once and offline.
 *
 * It happens when a provider is set up (Test is this call), once at the start of the app for each
 * provider in the background, at most three at a time, so the first paint waits for nothing; when
 * the model menu opens and its list is more than ten minutes old; and on Refresh. A call that
 * finds no list never replaces the last good one: the provider's standing says why (reachable,
 * unreachable, key refused, offers no list, not a model provider) and the last good list stays.
 *
 * ```mermaid
 * flowchart TD
 *   WHEN["setup, start, menu open and stale, Refresh"] --> KEY["credentials: the key stays in the core"]
 *   KEY --> ASK["model source: discover, fenced to the provider's host"]
 *   ASK -->|"a list"| KEEP["last good list kept, standing: reachable"]
 *   ASK -->|"a reason"| STAND["standing: the reason, last good list kept"]
 * ```
 */
import {
  providerProblem,
  type ProviderRecord,
  type ProviderStatus,
  type ProviderTest,
  type TryProvider,
} from "@notorious/protocol/providers";
import { type Discovery, effectiveKey } from "@notorious/ai-providers/discovery";
import { ArgumentError, isNotoriousError, NotFoundError } from "@notorious/validation/errors";
import { KeyStoreLocked } from "./encryptedKeyStore.ts";
import { logFailure } from "./failureLog.ts";
import { discoveryFault, UNREACHABLE_DISCOVERY } from "./modelDiscover.ts";
import type { ModelSetup } from "./modelSetup.ts";
import type { ModelSource } from "./modelSourcePort.ts";
import { type ModelList, ProviderLists } from "./providerLists.ts";

/**
 * How old a list may be before opening the model menu asks the provider again: ten minutes.
 */
export const LIST_STALE_MILLISECONDS = 10 * 60 * 1000;

/**
 * The most providers asked at once when the app starts.
 */
export const MAX_START_DISCOVERIES = 3;

/**
 * The status a discovery stands for.
 */
function statusOf(discovery: Discovery): ProviderStatus {
  return discovery.offered ? "reachable" : discovery.reason;
}

/**
 * The test a discovery answers: whether it listed models, how it stood, how many and whether the
 * list was cut. Never a word the server sent.
 */
export function testOf(discovery: Discovery): ProviderTest {
  return {
    ok: discovery.offered,
    status: statusOf(discovery),
    models: discovery.offered ? discovery.models.length : 0,
    cut: discovery.offered && discovery.truncated,
  };
}

/**
 * Discovers the models of the providers of one device.
 */
export class ProviderDiscovery {
  readonly #setup: ModelSetup;
  readonly #source: ModelSource;
  readonly #lists: ProviderLists;
  readonly #now: () => number;
  readonly #running = new Map<string, Promise<ProviderTest>>();

  constructor(
    setup: ModelSetup,
    source: ModelSource,
    lists: ProviderLists,
    now: () => number = Date.now,
  ) {
    this.#setup = setup;
    this.#source = source;
    this.#lists = lists;
    this.#now = now;
  }

  /**
   * Asks a provider that is set up for its models and keeps the list when it is a good one. Answers
   * how it stood; a provider that is not set up, or whose key the store lost, is refused by name.
   * Two asks of one provider at once are one call.
   */
  refresh(provider: string): Promise<ProviderTest> {
    const running = this.#running.get(provider);
    if (running !== undefined) return running;
    const started = this.#refresh(provider).finally(() => this.#running.delete(provider));
    this.#running.set(provider, started);
    return started;
  }

  /**
   * Asks the provider again only when its list is older than ten minutes or there is none (the
   * model menu opening); answers the last good list either way, or null when there is none.
   */
  async refreshIfStale(provider: string): Promise<ModelList | null> {
    if (await this.isStale(provider)) {
      await this.refresh(provider).catch((error) => {
        logFailure(error);
        // A provider that could not be asked, with no list kept, is not "still being read": it
        // stands as unreachable, so the menu says so instead of drawing a skeleton for ever.
        if (
          error instanceof KeyStoreLocked ||
          isNotoriousError(error, "provider.credential-missing") ||
          isNotoriousError(error, "provider.not-found")
        ) return;
        return this.#unaskable(provider);
      });
    }
    return await this.listOf(provider);
  }

  /**
   * Whether the provider's list is none or older than ten minutes, so opening the menu asks again.
   */
  async isStale(provider: string): Promise<boolean> {
    const kept = await this.listOf(provider);
    return kept === null || this.#now() - kept.read > LIST_STALE_MILLISECONDS;
  }

  async #unaskable(provider: string): Promise<void> {
    if (await this.listOf(provider) === null) {
      this.#setup.setStanding(provider, { status: "unreachable" });
    }
  }

  /**
   * Asks a provider as typed into setup, before anything is kept: the same checks as setting it up,
   * and the key used for the one call and kept nowhere.
   */
  async tryProvider(input: TryProvider): Promise<ProviderTest> {
    const problem = providerProblem(input);
    if (problem !== null) {
      throw new ArgumentError({ message: problem, context: { argument: "provider" } });
    }
    const discovery = await this.#ask(input.address, input.kind, effectiveKey(input.key));
    return testOf(discovery);
  }

  /**
   * The last good list of a provider, or null when there is none.
   */
  async listOf(provider: string): Promise<ModelList | null> {
    return await this.#lists.read(provider);
  }

  /**
   * Asks every provider, at most `MAX_START_DISCOVERIES` at a time, in the background. A provider
   * whose key file is shut waits; no failure of one stops the others, and none is thrown.
   */
  async refreshAll(): Promise<void> {
    const providers = [...await this.#setup.providers.list()];
    const asks = async () => {
      for (let provider = providers.shift(); provider !== undefined; provider = providers.shift()) {
        await this.refresh(provider.id).catch((error) => this.#failed(provider, error));
      }
    };
    await Promise.all(Array.from({ length: MAX_START_DISCOVERIES }, asks));
  }

  /**
   * Lets go of a removed provider's list.
   */
  async forget(provider: string): Promise<void> {
    await this.#lists.remove(provider);
  }

  async #refresh(id: string): Promise<ProviderTest> {
    const found = await this.#setup.providers.credentials(id).catch((error) => {
      // A key the store lost is a provider whose key is refused: the agents set to it are turned off.
      if (isNotoriousError(error, "provider.credential-missing")) {
        this.#setup.setStanding(id, { status: "key-refused", keyLost: true });
      }
      throw error;
    });
    if (found === null) {
      throw new NotFoundError({
        code: "provider.not-found",
        message: "That provider is not set up.",
        context: { what: "provider" },
      });
    }
    const discovery = await this.#ask(found.provider.address, found.provider.kind, found.key);
    if (discovery.offered) await this.#keep(id, discovery);
    const kept = discovery.offered
      ? discovery.models.length
      : (await this.listOf(id))?.models.length;
    this.#setup.setStanding(id, {
      status: statusOf(discovery),
      ...(kept === undefined ? {} : { models: kept }),
    });
    return testOf(discovery);
  }

  /**
   * Keeps a good list. A disk that refuses is logged and the list is still held for this run, so a
   * full disk never turns a good answer into a failure.
   */
  async #keep(id: string, discovery: Extract<Discovery, { offered: true }>): Promise<void> {
    const list: ModelList = {
      read: this.#now(),
      cut: discovery.truncated,
      models: discovery.models,
    };
    await this.#lists.write(id, list).catch((error) => logFailure(error));
  }

  /**
   * One discovery through the source. A source that cannot discover is a provider that cannot be
   * reached from here.
   */
  async #ask(address: string, kind: string, key: string | null): Promise<Discovery> {
    if (!this.#source.available || this.#source.discover === undefined) {
      return UNREACHABLE_DISCOVERY;
    }
    // A source never rejects; one that does anyway is read as unreachable and logged by safe facts
    // alone: its own error can hold the call, and the key with it.
    return await this.#source.discover({ endpoint: address, kind, key }).catch((error) => {
      logFailure(discoveryFault(error, "agent"));
      return UNREACHABLE_DISCOVERY;
    });
  }

  /**
   * What the start does with a provider it could not ask: a shut key file waits, a lost key is a
   * key the provider is not given, and anything else is logged.
   */
  #failed(provider: ProviderRecord, error: unknown): void {
    if (isNotoriousError(error, "provider.credential-missing")) {
      this.#setup.setStanding(provider.id, { status: "key-refused", keyLost: true });
      return;
    }
    logFailure(error);
  }
}
