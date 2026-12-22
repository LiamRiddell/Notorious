/**
 * @module
 * The providers a person sets up (ADR-0539 decisions 1 and 7, agent chat step 12a): one record for
 * each service or local server, `{ id, kind, address, label? }` in app state on this device, with
 * one credential kept apart from that state in the key store under the provider's id. A provider
 * of a kind that needs no key (Ollama, LM Studio, any local server) is only its address.
 *
 * The credential leaves the key store only in `credentials`, for a call, and never appears in app
 * state, a snapshot, a log line, an error or the page: a record says whether a key is kept and the
 * few characters at its ends a row shows. One provider is kept for each kind and address, a second
 * is refused with a pointer to Replace key, and removing a provider removes its credential, its
 * model list, its favorites and its recents with it.
 *
 * ```mermaid
 * flowchart LR
 *   ADD["add: kind, address, key once"] -->|"1 credential"| KEYS{{KeyStore}}
 *   ADD -->|"2 id, kind, address, key ends"| STATE[("app state: providers")]
 *   REPLACE["replaceKey"] -->|"credential"| KEYS
 *   REMOVE["remove"] -->|"1 credential"| KEYS
 *   REMOVE -->|"2 the record"| STATE
 *   REMOVE -->|"3 favorites, recents, agents, list"| CHOICES[("modelChoices, model lists")]
 *   CALL["credentials"] -->|"get"| KEYS
 * ```
 */
import {
  ArgumentError,
  ConflictError,
  IOError,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import { keyEnds, modelProviderKind } from "@notorious/protocol";
import {
  type AddProvider,
  addressProblem,
  MAX_PROVIDERS,
  normalizedAddress,
  PROVIDER_RECORDS,
  providerProblem,
  type ProviderRecord,
} from "@notorious/protocol/providers";
import { checkJson } from "@notorious/validation";
import { loggedFallback } from "@notorious/validation/errorReports";
import { effectiveKey } from "@notorious/ai-providers/discovery";
import type { AppState } from "@notorious/vault";
import { KeyStoreLocked } from "./encryptedKeyStore.ts";
import { logFailure } from "./failureLog.ts";
import type { KeyStore } from "./keyStore.ts";
import { keyStoreFailure, type KeyStoreRequest } from "./keyStoreFailure.ts";

/**
 * The app state setting the providers are kept under.
 */
export const PROVIDERS_SETTING = "providers";

/**
 * The longest providers value read back; a value past it reads as no providers.
 */
export const MAX_PROVIDERS_LENGTH = 64_000;

/**
 * What a refusal says when the key store cannot keep, read or delete a credential. It holds no key.
 */
export const CREDENTIAL_REFUSED = "Notorious could not keep the key on this device.";

/**
 * What a refusal says for a provider that is not set up.
 */
export const PROVIDER_NOT_SET_UP = "That provider is not set up.";

/**
 * What a refusal says for a provider whose credential is no longer in the key store.
 */
export const CREDENTIAL_MISSING = "The key for that provider is missing. Replace the key.";

/**
 * The providers as kept, read back whole: none for a value that is not the list's shape.
 */
export function readProviders(value: unknown): readonly ProviderRecord[] {
  if (typeof value !== "string" || value.length > MAX_PROVIDERS_LENGTH) return [];
  const read = checkJson(PROVIDER_RECORDS, value);
  return read.ok ? read.value : [];
}

/**
 * The refusal for a provider that is not in the list.
 */
function notSetUp(): NotFoundError {
  return new NotFoundError({
    code: "provider.not-found",
    message: PROVIDER_NOT_SET_UP,
    context: { what: "provider" },
  });
}

/**
 * What a call to a provider needs: where it is, what kind it is and its key, null when it keeps
 * none.
 */
export interface ProviderCredentials {
  readonly provider: ProviderRecord;
  readonly key: string | null;
}

/**
 * What the store tells whoever keeps a provider's other data, when a provider goes.
 */
export interface ProviderRemoval {
  /**
   * Lets go of everything else that names the provider: favorites, recents, agents' models and
   * the list of its models. Called after the record is gone; a failure is logged and the next
   * start sweeps again.
   */
  readonly forget: (provider: string) => Promise<void>;
}

/**
 * The providers, a key never among them.
 */
export class ProviderStore {
  readonly #state: AppState;
  readonly #keys: KeyStore;
  readonly #newId: () => string;
  readonly #removal: ProviderRemoval;
  #writes: Promise<void> = Promise.resolve();

  constructor(state: AppState, keys: KeyStore, newId: () => string, removal: ProviderRemoval) {
    this.#state = state;
    this.#keys = keys;
    this.#newId = newId;
    this.#removal = removal;
  }

  /**
   * The providers now.
   */
  async list(): Promise<readonly ProviderRecord[]> {
    const kept = await this.#state.getSetting(PROVIDERS_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    return readProviders(kept);
  }

  /**
   * The provider with this id, or undefined.
   */
  async get(id: string): Promise<ProviderRecord | undefined> {
    return (await this.list()).find((provider) => provider.id === id);
  }

  /**
   * Sets up a provider and answers it. Refuses an address or a key that does not fit its kind, a
   * second provider at one kind and address (`provider.exists`) and one past the most a person
   * keeps, with a reason that holds no key.
   */
  add(input: AddProvider): Promise<ProviderRecord> {
    return this.#change(async (providers) => {
      const kind = this.#checked(input);
      const same = providers.find((provider) =>
        provider.kind === input.kind &&
        normalizedAddress(provider.address) === normalizedAddress(input.address)
      );
      if (same !== undefined) {
        throw new ConflictError({
          code: "provider.exists",
          message: "That provider is already set up. Use Replace key to change its key.",
          context: { kind: input.kind },
        });
      }
      if (providers.length >= MAX_PROVIDERS) {
        throw new LimitExceededError({
          message: `You can set up to ${MAX_PROVIDERS} providers. Remove one first.`,
          context: { limit: MAX_PROVIDERS },
        });
      }
      const key = effectiveKey(input.key);
      if (kind.keyRequired && key === null) {
        throw new ArgumentError({
          message: "This provider needs your key.",
          context: { argument: "key" },
        });
      }
      const id = this.#newId();
      // A crash between keeping the credential and saving the record leaves a credential under an id
      // no record names: it is never read and cannot be listed (the stores list nothing), and the
      // next provider has an id of its own (ADR-0544 consequences).
      await this.#keep(id, key);
      const added: ProviderRecord = {
        id,
        kind: input.kind,
        address: input.address,
        ...(input.label === undefined ? {} : { label: input.label }),
        keyed: key !== null,
        ...(key === null ? {} : keyEnds(key)),
      };
      await this.#save([...providers, added]).catch(async (error) => {
        // The record was not kept, so its credential must not be either.
        await this.#discard(id);
        throw new IOError({ message: CREDENTIAL_REFUSED, part: "core", cause: error });
      });
      return added;
    });
  }

  /**
   * Gives a provider a name of the person's own, or takes it away (`label` undefined), and answers
   * the record.
   */
  rename(id: string, label: string | undefined): Promise<ProviderRecord> {
    return this.#change(async (providers) => {
      const found = providers.find((provider) => provider.id === id);
      if (found === undefined) throw notSetUp();
      const { label: _old, ...rest } = found;
      const renamed: ProviderRecord = label === undefined ? rest : { ...rest, label };
      await this.#save(providers.map((provider) => provider.id === id ? renamed : provider));
      return renamed;
    });
  }

  /**
   * Replaces a provider's credential and answers the record. The old key is kept until the new one
   * is, so a refusal leaves the provider as it was.
   */
  replaceKey(id: string, key: string): Promise<ProviderRecord> {
    return this.#change(async (providers) => {
      const found = providers.find((provider) => provider.id === id);
      if (found === undefined) throw notSetUp();
      const kept = effectiveKey(key);
      if (kept === null) {
        throw new ArgumentError({
          message: "That is not a key. Copy it again.",
          context: { argument: "key" },
        });
      }
      const problem = providerProblem({ kind: found.kind, address: found.address, key: kept });
      if (problem !== null) {
        throw new ArgumentError({ message: problem, context: { argument: "key" } });
      }
      const old = found.keyed
        ? await this.#keys.get(id, "provider").catch((error) =>
          loggedFallback(this.#failure("get", error), null, "core")
        )
        : null;
      await this.#keep(id, kept);
      const { keyStart: _start, keyEnd: _end, ...rest } = found;
      const replaced: ProviderRecord = { ...rest, keyed: true, ...keyEnds(kept) };
      await this.#save(providers.map((provider) => provider.id === id ? replaced : provider))
        .catch(async (error) => {
          // The record keeps the ends of the old key, so the old key is put back with them.
          if (old !== null) {
            await this.#keys.put(id, old, "provider")
              .catch((putting) => logFailure(this.#failure("put", putting)));
          } else await this.#discard(id);
          throw error;
        });
      return replaced;
    });
  }

  /**
   * Removes a provider and everything kept for it, and answers the providers left. A provider that
   * is not set up is refused.
   */
  remove(id: string): Promise<readonly ProviderRecord[]> {
    return this.#change(async (providers) => {
      if (!providers.some((provider) => provider.id === id)) throw notSetUp();
      // The credential goes first: if it cannot be deleted the record stays, so removing can be
      // tried again and no key is left behind with nothing to show it.
      await this.#keys.remove(id, "provider").catch(this.#refuse("remove"));
      const left = providers.filter((provider) => provider.id !== id);
      await this.#save(left);
      // What else names the provider is let go after the record, and a failure is logged: the
      // readers ignore what names a provider that is gone, and the next start sweeps it again.
      await this.#removal.forget(id).catch((error) => logFailure(error));
      return left;
    });
  }

  /**
   * What a call to the provider needs: the record and its key (null when it keeps none), or null
   * when the person has not set it up. The key leaves the store only here, for a call, and the
   * caller hands it to nothing but the model source.
   */
  async credentials(id: string): Promise<ProviderCredentials | null> {
    const provider = await this.get(id);
    if (provider === undefined) return null;
    // The stored address is checked again before any key is read, so a record that does not fit its
    // kind (edited by hand, or kept by another build) is never sent a key.
    const wrong = addressProblem(provider.kind, provider.address);
    if (wrong !== null) {
      throw new ArgumentError({ message: wrong, context: { argument: "address" } });
    }
    const key = provider.keyed
      ? await this.#keys.get(id, "provider").catch((error) => {
        // A key file that is shut is not a key that was lost: the person is told to unlock it.
        if (error instanceof KeyStoreLocked) throw error;
        return loggedFallback(this.#failure("get", error), null, "core");
      })
      : null;
    // A provider that should have a key and does not (a store that lost it) is not called without
    // one: the service would only refuse it, so the person is told to replace the key.
    if (provider.keyed && key === null) {
      throw new NotFoundError({
        code: "provider.credential-missing",
        message: CREDENTIAL_MISSING,
        context: { what: "key" },
      });
    }
    return { provider, key };
  }

  /**
   * The kind of `input`, or a refusal that holds no key.
   */
  #checked(input: AddProvider): NonNullable<ReturnType<typeof modelProviderKind>> {
    const problem = providerProblem(input);
    const kind = modelProviderKind(input.kind);
    if (problem !== null || kind === undefined) {
      throw new ArgumentError({
        message: problem ?? "that kind of provider is not known",
        context: { argument: "provider" },
      });
    }
    return kind;
  }

  /**
   * Keeps a provider's credential, or nothing for a provider with none.
   */
  async #keep(id: string, key: string | null): Promise<void> {
    if (key === null) return;
    await this.#keys.put(id, key, "provider").catch(this.#refuse("put"));
  }

  /**
   * Drops a credential made for a record that was not kept; a failure is logged.
   */
  async #discard(id: string): Promise<void> {
    await this.#keys.remove(id, "provider")
      .catch((removing) => logFailure(this.#failure("remove", removing)));
  }

  /**
   * Turns whatever the key store failed with into the one sentence the person is told, with safe
   * facts alone. A file that is shut says so in its own sentence.
   */
  #refuse(request: KeyStoreRequest): (error: unknown) => never {
    return (error) => {
      if (error instanceof KeyStoreLocked) throw error;
      throw this.#failure(request, error);
    };
  }

  /**
   * What the key store failed with in `request`, told by safe facts alone: the store's own error,
   * which a careless store could fill with the key, is never kept.
   */
  #failure(request: KeyStoreRequest, error: unknown): IOError {
    return keyStoreFailure(error, {
      message: CREDENTIAL_REFUSED,
      store: this.#keys.kind,
      request,
      secret: "provider",
    });
  }

  /**
   * The providers, written.
   */
  async #save(providers: readonly ProviderRecord[]): Promise<void> {
    await this.#state.setSetting(PROVIDERS_SETTING, JSON.stringify(providers));
  }

  /**
   * Runs one change at a time, so two windows setting up at once each keep their provider.
   */
  async #change<Result>(
    change: (providers: readonly ProviderRecord[]) => Promise<Result>,
  ): Promise<Result> {
    const run = this.#writes.then(async () => change(await this.list()));
    // The next change waits for this one to settle; its failure is this caller's, thrown by the
    // await below.
    this.#writes = Promise.allSettled([run]).then(() => {});
    return await run;
  }
}
