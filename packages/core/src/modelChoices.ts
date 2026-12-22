/**
 * @module
 * What a person chose from their providers' models, kept by the core in app state on this device
 * (ADR-0539 decisions 4 and 5): the favorites, the models used last, and the agents with the model
 * each was set to. A model is always a reference, the provider's id and the model's id as that
 * provider lists it; nothing here holds a key, and a model a provider no longer lists is not
 * removed from here: an agent set to it is turned off (`agentStanding.ts`), never changed.
 *
 * Each list is one setting, read through its schema on every read: a value that is oversized or
 * is not the list's shape reads as an empty list and is logged with a code, never as a crash.
 *
 * ```mermaid
 * flowchart LR
 *   STATE[("app state")] --> FAV["modelFavorites: up to 50"]
 *   STATE --> REC["modelRecents: up to 8, newest first"]
 *   STATE --> AGENTS["agents: board and later named agents"]
 *   FORGET["a provider removed"] -->|"forgetProvider"| FAV
 *   FORGET --> REC
 *   FORGET -.->|"an agent keeps its reference and is turned off"| AGENTS
 * ```
 */
import {
  AGENT_RECORDS,
  type AgentRecord,
  BOARD_AGENT_ID,
  BOARD_AGENT_NAME,
  MAX_MODEL_FAVORITES,
  MAX_MODEL_RECENTS,
  MODEL_FAVORITES,
  MODEL_RECENTS,
  type ModelFavorite,
  type ModelReference,
} from "@notorious/protocol/providers";
import { checkJson } from "@notorious/validation";
import { IOError, LimitExceededError } from "@notorious/validation/errors";
import { loggedFallback } from "@notorious/validation/errorReports";
import type { AppState } from "@notorious/vault";

/**
 * The app state setting the favorite models are kept under.
 */
export const FAVORITES_SETTING = "modelFavorites";

/**
 * The app state setting the recently used models are kept under.
 */
export const RECENTS_SETTING = "modelRecents";

/**
 * The app state setting the agents are kept under.
 */
export const AGENTS_SETTING = "agents";

/**
 * The longest list value read back; a value past it reads as an empty list.
 */
export const MAX_CHOICES_LENGTH = 64_000;

/**
 * A value of a list setting, read whole: an empty list for a value that is missing, too long or
 * not the list's shape. A value that is there and is not read is logged with its code, or, when
 * the caller is about to write the list back (`strict`), refused, since writing over what could not
 * be read would lose every choice in it.
 */
function readList<Item>(
  value: unknown,
  read: (text: string) => { readonly ok: true; readonly value: readonly Item[] } | {
    readonly ok: false;
  },
  setting: string,
  strict = false,
): readonly Item[] {
  if (value === null || value === undefined) return [];
  const result = typeof value === "string" && value.length <= MAX_CHOICES_LENGTH
    ? read(value)
    : { ok: false } as const;
  if (result.ok) return result.value;
  unreadable(setting, strict);
  return [];
}

/**
 * Logs a setting that held something other than its list, with the code of an incomplete setup.
 * Only the setting's name is kept, never its value.
 */
function unreadable(setting: string, strict: boolean): void {
  const failure = new IOError({
    code: "provider.unreadable",
    message: "a model setting could not be read and is read as empty",
    context: { setting },
  });
  if (strict) throw failure;
  loggedFallback(failure, null, "core");
}

/**
 * Reads the favorites out of the value kept.
 */
export function readFavorites(value: unknown, strict = false): readonly ModelFavorite[] {
  return readList(value, (text) => checkJson(MODEL_FAVORITES, text), FAVORITES_SETTING, strict);
}

/**
 * Reads the recently used models out of the value kept.
 */
export function readRecents(value: unknown, strict = false): readonly ModelReference[] {
  return readList(value, (text) => checkJson(MODEL_RECENTS, text), RECENTS_SETTING, strict);
}

/**
 * Reads the agents out of the value kept.
 */
export function readAgents(value: unknown, strict = false): readonly AgentRecord[] {
  return readList(value, (text) => checkJson(AGENT_RECORDS, text), AGENTS_SETTING, strict);
}

/**
 * The agents a core starts with: the built-in one, with no model.
 */
export function startingAgents(model: ModelReference | null): readonly AgentRecord[] {
  return [{ id: BOARD_AGENT_ID, name: BOARD_AGENT_NAME, model }];
}

/**
 * The favorites, recents and agents of this device.
 */
export class ModelChoices {
  readonly #state: AppState;
  #writes: Promise<void> = Promise.resolve();

  constructor(state: AppState) {
    this.#state = state;
  }

  /**
   * The favorite models, in the order they were kept. Whoever reads them to write them back asks
   * `strict`: a setting that cannot be read, or a read that fails, is then refused and nothing is
   * written over it.
   */
  async favorites(strict = false): Promise<readonly ModelFavorite[]> {
    return readFavorites(await this.#setting(FAVORITES_SETTING, strict), strict);
  }

  /**
   * The models used last, newest first.
   */
  async recents(strict = false): Promise<readonly ModelReference[]> {
    return readRecents(await this.#setting(RECENTS_SETTING, strict), strict);
  }

  /**
   * The agents.
   */
  async agents(strict = false): Promise<readonly AgentRecord[]> {
    return readAgents(await this.#setting(AGENTS_SETTING, strict), strict);
  }

  /**
   * Keeps `favorites` whole. A list past the most kept is refused, not cut.
   */
  saveFavorites(favorites: readonly ModelFavorite[]): Promise<void> {
    if (favorites.length > MAX_MODEL_FAVORITES) {
      throw new LimitExceededError({
        message: `You can keep up to ${MAX_MODEL_FAVORITES} favorite models.`,
        context: { limit: MAX_MODEL_FAVORITES },
      });
    }
    return this.#write(FAVORITES_SETTING, favorites);
  }

  /**
   * Keeps `agents` whole.
   */
  saveAgents(agents: readonly AgentRecord[]): Promise<void> {
    return this.#write(AGENTS_SETTING, agents);
  }

  /**
   * Lets go of what a person chose from `provider`: its favorites and recents are removed. An agent
   * set to one of its models keeps the reference and is turned off (ADR-0547), never set to
   * something else: the reference holds only ids, so a removed provider leaves nothing to reuse.
   */
  forgetProvider(provider: string): Promise<void> {
    return this.serial(() => this.#forget(provider));
  }

  async #forget(provider: string): Promise<void> {
    const favorites = await this.favorites(true);
    const kept = favorites.filter((favorite) => favorite.provider !== provider);
    if (kept.length !== favorites.length) await this.saveFavorites(kept);
    const recents = await this.recents(true);
    const recent = recents.filter((model) => model.provider !== provider);
    if (recent.length !== recents.length) await this.#write(RECENTS_SETTING, recent);
  }

  /**
   * Keeps a model as the one used last: first in the recents, once, at most eight kept.
   */
  recordRecent(model: ModelReference): Promise<void> {
    return this.serial(async () => {
      const kept = await this.recents(true);
      const others = kept.filter((one) =>
        one.provider !== model.provider || one.model !== model.model
      );
      await this.#write(RECENTS_SETTING, [model, ...others].slice(0, MAX_MODEL_RECENTS));
    });
  }

  /**
   * Runs one write at a time, so two windows changing a list each keep their change.
   */
  async serial<Result>(change: () => Promise<Result>): Promise<Result> {
    const run = this.#writes.then(change);
    // The next change waits for this one to settle; its failure is this caller's.
    this.#writes = Promise.allSettled([run]).then(() => {});
    return await run;
  }

  async #setting(name: string, strict: boolean): Promise<unknown> {
    if (strict) return await this.#state.getSetting(name);
    return await this.#state.getSetting(name).catch((error) => loggedFallback(error, null, "core"));
  }

  #write(name: string, value: readonly unknown[]): Promise<void> {
    return this.#state.setSetting(name, JSON.stringify(value));
  }
}
