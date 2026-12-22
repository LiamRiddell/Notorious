/**
 * @module
 * The migration of the models a person added before providers (ADR-0539 decision 8, agent chat
 * step 12a). Where the data lives today is app state on this device (`agentModels`, a list of up
 * to 20 records, and `agentDefaultModel`) and one key store entry for each model id. Nothing is in
 * a vault, so no vault format changes. The core runs the migration once at start, and every step
 * can be repeated, so a crash between any two leaves nothing lost and the next start finishes it.
 *
 * The steps, in the order they are written:
 * 1. Read every key of every model, and write nothing until all are read. A key file that is shut
 *    ends the run there, with nothing changed, and the person is told to unlock it.
 * 2. Group the records by kind and address. Each group is one provider, which is found again by
 *    its kind and address on a repeat. The group keeps the key of the default model's record, else
 *    the first added; a group whose keys differ is said so in one line.
 * 3. For each provider, write the record, write the credential, read it back, and only then delete
 *    the old entries of its records.
 * 4. Every old record becomes a favorite under its provider, keeping its id and the person's name.
 * 5. The built-in agent's record gets the default model's reference, else the first added.
 * 6. The old list is kept as `agentModelsBefore`, without keys, for one release (removed in 0.36.0),
 *    `agentModels` is cleared, and `modelSetupVersion` is set to 1.
 *
 * ```mermaid
 * flowchart TD
 *   START["start"] --> VERSION{"modelSetupVersion is 1?"}
 *   VERSION -->|"yes"| DONE["nothing to do"]
 *   VERSION -->|"no"| READ["1 read every old key, write nothing"]
 *   READ -->|"shut file"| WAIT["wait: unlock, then run again"]
 *   READ --> GROUP["2 group by kind and address"]
 *   GROUP --> EACH["3 record, credential, read back, then delete the old keys"]
 *   EACH --> FAV["4 favorites"]
 *   FAV --> AGENT["5 the built-in agent's model"]
 *   AGENT --> KEEP["6 agentModelsBefore, clear agentModels, version 1"]
 * ```
 */
import {
  AGENT_MODEL_ID,
  AGENT_MODELS,
  type AgentModelView,
  keyEnds,
  modelProviderKind,
} from "@notorious/protocol";
import {
  addressProblem,
  type ModelFavorite,
  type ModelReference,
  normalizedAddress,
  type ProviderRecord,
} from "@notorious/protocol/providers";
import { check, checkJson } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { effectiveKey } from "@notorious/ai-providers/discovery";
import type { AppState } from "@notorious/vault";
import { KeyStoreLocked } from "./encryptedKeyStore.ts";
import { logFailure } from "./failureLog.ts";
import type { KeyStore } from "./keyStore.ts";
import { AGENTS_SETTING, type ModelChoices, startingAgents } from "./modelChoices.ts";
import { PROVIDERS_SETTING, readProviders } from "./providerStore.ts";

/**
 * The app state setting the old models were kept under.
 */
export const MODELS_SETTING = "agentModels";

/**
 * The app state setting the old default model's id was kept under.
 */
export const DEFAULT_MODEL_SETTING = "agentDefaultModel";

/**
 * The app state setting the old models are kept under, without keys, for one release.
 */
export const MODELS_BEFORE_SETTING = "agentModelsBefore";

/**
 * The app state setting that marks the layout: absent or 0 is the models list, 1 is providers.
 */
export const SETUP_VERSION_SETTING = "modelSetupVersion";

/**
 * The app state setting the one line to say next time Settings opens is kept under.
 */
export const SETUP_NOTE_SETTING = "modelSetupNote";

/**
 * The longest old list read back; a value past it reads as no models.
 */
export const MAX_MODELS_LENGTH = 64_000;

/**
 * The layout this build writes.
 */
export const MODEL_SETUP_VERSION = 1;

/**
 * What the person is told about the migration, in one code the page says in words: two models of
 * one provider had different keys (`keys-differed`), the key file is shut and the models wait for
 * it (`keys-locked`), the key store could not be reached and the models wait (`keys-unavailable`),
 * or models were set up by a newer version of Notorious (`newer-version`).
 */
export type SetupNote = "keys-differed" | "keys-locked" | "keys-unavailable" | "newer-version";

/**
 * How a run of the migration ended: whether the layout is now this one, and what to tell.
 */
export interface MigrationOutcome {
  readonly done: boolean;
  readonly note: SetupNote | null;
}

/**
 * What the migration works with.
 */
export interface MigrationParts {
  readonly state: AppState;
  readonly keys: KeyStore;
  readonly choices: ModelChoices;
  readonly newId: () => string;
}

/**
 * The old models as kept: the list, or none for a value that is missing, too long or not a list.
 * `unreadable` is true for a value that is there and was not read, which is logged with its code.
 */
export function readOldModels(
  value: unknown,
): { readonly models: readonly AgentModelView[]; readonly unreadable: boolean } {
  if (value === null || value === undefined) return { models: [], unreadable: false };
  const read = typeof value === "string" && value.length <= MAX_MODELS_LENGTH
    ? checkJson(AGENT_MODELS, value)
    : null;
  if (read === null || !read.ok) return { models: [], unreadable: true };
  return { models: read.value, unreadable: false };
}

/**
 * One group of old records that become one provider: its kind and address, and its records with
 * the default model's first.
 */
interface Group {
  readonly kind: string;
  readonly address: string;
  readonly records: AgentModelView[];
}

/**
 * Groups the records by kind and normalized address, in the order they were added, each group's
 * records ordered with the default model's first so its key wins.
 */
export function groupRecords(
  models: readonly AgentModelView[],
  defaultId: string | null,
): readonly Group[] {
  const groups = new Map<string, Group>();
  for (const model of models) {
    // A kind this build does not know has nowhere to go; its record stays in the old list.
    if (modelProviderKind(model.provider) === undefined) continue;
    // So is one whose address its kind does not allow: no key of it is read or carried anywhere.
    if (addressProblem(model.provider, model.endpoint) !== null) continue;
    const name = `${model.provider}|${normalizedAddress(model.endpoint)}`;
    const group = groups.get(name) ??
      { kind: model.provider, address: model.endpoint, records: [] };
    group.records.push(model);
    groups.set(name, group);
  }
  return [...groups.values()].map((group) => ({
    ...group,
    records: [...group.records].sort((left, right) =>
      Number(right.id === defaultId) - Number(left.id === defaultId)
    ),
  }));
}

/**
 * The key a group keeps and whether its records held different keys: the first key read, in the
 * group's order (the default model's record first), and true when another record held another.
 */
export function chosenKey(
  read: readonly (string | null)[],
): { readonly key: string | null; readonly differed: boolean } {
  const present = read.filter((key): key is string => key !== null && effectiveKey(key) !== null);
  const key = present[0] ?? null;
  return { key, differed: present.some((other) => other !== key) };
}

/**
 * The old models, the old default and the keys read for every record, all read before anything is
 * written. Rejects with `KeyStoreLocked` when the key file is shut.
 */
async function readEverything(parts: MigrationParts, groups: readonly Group[]) {
  const keysRead = new Map<string, string | null>();
  for (const group of groups) {
    for (const record of group.records) {
      keysRead.set(record.id, record.keyed ? await parts.keys.get(record.id) : null);
    }
  }
  return keysRead;
}

/**
 * The providers that will hold the groups, found again by kind and address when a run before this
 * one made them.
 */
function providerOf(
  providers: readonly ProviderRecord[],
  group: Group,
  newId: () => string,
): ProviderRecord {
  const found = providers.find((provider) =>
    provider.kind === group.kind &&
    normalizedAddress(provider.address) === normalizedAddress(group.address)
  );
  return found ?? { id: newId(), kind: group.kind, address: group.address, keyed: false };
}

/**
 * Writes the providers list.
 */
async function saveProviders(state: AppState, providers: readonly ProviderRecord[]): Promise<void> {
  await state.setSetting(PROVIDERS_SETTING, JSON.stringify(providers));
}

/**
 * Carries one group over: its provider record, its credential read back, then the old keys
 * deleted. Answers the provider as kept, or throws; each step can be repeated.
 */
async function carryGroup(
  parts: MigrationParts,
  providers: ProviderRecord[],
  group: Group,
  key: string | null,
): Promise<ProviderRecord> {
  let provider = providerOf(providers, group, parts.newId);
  if (!providers.some((one) => one.id === provider.id)) {
    providers.push(provider);
    await saveProviders(parts.state, providers);
  }
  // A credential already kept for the provider by the person (the record is marked keyed) is never
  // written over by an older key. One kept by a run that never read it back (not marked keyed) and
  // that differs from the key to carry is a bad write, and is written again.
  const present = await parts.keys.get(provider.id, "provider");
  const rewrite = key !== null && present !== null && present !== key && !provider.keyed;
  const kept = rewrite ? key : present ?? key;
  if ((present === null || rewrite) && key !== null) {
    await parts.keys.put(provider.id, key, "provider");
    if (await parts.keys.get(provider.id, "provider") !== key) {
      // The bad credential goes, so a rerun starts clean and no old key is deleted for it.
      await parts.keys.remove(provider.id, "provider");
      throw new IOError({
        code: "provider.migration-incomplete",
        message: "a credential could not be read back after it was written",
        context: { step: "read-back" },
      });
    }
  }
  if (kept !== null && !provider.keyed) {
    provider = { ...provider, keyed: true, ...keyEnds(kept) };
    providers.splice(providers.findIndex((one) => one.id === provider.id), 1, provider);
    await saveProviders(parts.state, providers);
  }
  // The new credential is read back, so the old entries can go.
  for (const record of group.records) await parts.keys.remove(record.id);
  return provider;
}

/**
 * The agent's model: the default model's reference when it is among the records, else the first.
 */
function startingModel(
  models: readonly AgentModelView[],
  defaultId: string | null,
  providerOfRecord: ReadonlyMap<string, string>,
): ModelReference | null {
  const chosen = models.find((model) => model.id === defaultId) ?? models[0];
  const provider = chosen === undefined ? undefined : providerOfRecord.get(chosen.id);
  return chosen === undefined || provider === undefined ? null : { provider, model: chosen.model };
}

/**
 * Keeps the old list without its keys' ends, clears it and sets the layout. In this order, so a
 * crash between two leaves the old list readable.
 */
async function closeMigration(
  parts: MigrationParts,
  models: readonly AgentModelView[],
  note: SetupNote | null,
  clear: boolean,
): Promise<void> {
  const { state } = parts;
  const before = models.map(({ keyStart: _start, keyEnd: _end, ...rest }) => rest);
  if (before.length > 0) await state.setSetting(MODELS_BEFORE_SETTING, JSON.stringify(before));
  await state.setSetting(SETUP_NOTE_SETTING, note);
  if (clear) await state.setSetting(MODELS_SETTING, null);
  await state.setSetting(SETUP_VERSION_SETTING, MODEL_SETUP_VERSION);
}

/**
 * Makes the favorites of the records and the built-in agent, once every group is carried over.
 */
async function keepChoices(
  parts: MigrationParts,
  models: readonly AgentModelView[],
  defaultId: string | null,
  providerOfRecord: ReadonlyMap<string, string>,
): Promise<void> {
  // Read and written in the one queue, and refused when what is kept cannot be read.
  await parts.choices.serial(async () => {
    const known = await parts.choices.favorites(true);
    const added: ModelFavorite[] = models.flatMap((model) => {
      const provider = providerOfRecord.get(model.id);
      if (provider === undefined || known.some((favorite) => favorite.id === model.id)) return [];
      return [{
        id: model.id,
        provider,
        model: model.model,
        ...(model.name === undefined ? {} : { name: model.name }),
      }];
    });
    if (added.length > 0) await parts.choices.saveFavorites([...known, ...added]);
  });
  // The agent is made once; an agent a person (or an earlier run) set is never written over.
  const agents = await parts.state.getSetting(AGENTS_SETTING);
  if (agents === undefined || agents === null) {
    const model = startingModel(models, defaultId, providerOfRecord);
    await parts.choices.saveAgents(startingAgents(model));
  }
}

/**
 * Where the old models are read from: the list, or, when a run before this one cleared it before
 * it finished, the copy kept without keys. A value that is there and is not read is logged with its
 * code and read as no models, and is left where it is: nothing a person might recover is deleted.
 */
async function oldModels(
  state: AppState,
): Promise<{ readonly models: readonly AgentModelView[]; readonly unreadable: boolean }> {
  const kept = await state.getSetting(MODELS_SETTING);
  const read = readOldModels(kept);
  if (read.unreadable) {
    logFailure(
      new IOError({
        code: "provider.unreadable",
        message: "the models set up before providers could not be read and are read as none",
        context: { setting: MODELS_SETTING },
      }),
    );
    return read;
  }
  if (kept !== null && kept !== undefined) return read;
  return readOldModels(await state.getSetting(MODELS_BEFORE_SETTING));
}

/**
 * Carries the models a person added before providers over to providers (ADR-0539 decision 8).
 * Never throws: a failure is logged and ends the run with the layout unchanged, and the next start
 * finishes it. A shut key file or an unreachable key store ends it with nothing written.
 */
export async function migrateModels(parts: MigrationParts): Promise<MigrationOutcome> {
  const { state } = parts;
  try {
    const version = await state.getSetting(SETUP_VERSION_SETTING);
    if (typeof version === "number" && version > MODEL_SETUP_VERSION) {
      return { done: true, note: "newer-version" };
    }
    if (version === MODEL_SETUP_VERSION) return { done: true, note: await keptNote(state) };
    return await run(parts);
  } catch (error) {
    if (error instanceof KeyStoreLocked) return { done: false, note: "keys-locked" };
    logFailure(error);
    return { done: false, note: "keys-unavailable" };
  }
}

/**
 * The note kept for Settings to say, or null.
 */
async function keptNote(state: AppState): Promise<SetupNote | null> {
  const note = await state.getSetting(SETUP_NOTE_SETTING);
  return note === "keys-differed" ? note : null;
}

/**
 * One run, after the version says there is something to carry.
 */
async function run(parts: MigrationParts): Promise<MigrationOutcome> {
  const { state } = parts;
  const { models, unreadable } = await oldModels(state);
  const kept = check(AGENT_MODEL_ID, await state.getSetting(DEFAULT_MODEL_SETTING));
  const defaultId = kept.ok ? kept.value : null;
  const groups = groupRecords(models, defaultId);
  // Step 1: every key is read before anything is written.
  const keysRead = await readEverything(parts, groups);
  const providers = [...readProviders(await state.getSetting(PROVIDERS_SETTING))];
  const providerOfRecord = new Map<string, string>();
  const chosen = groups.map((group) =>
    chosenKey(group.records.map((record) => keysRead.get(record.id) ?? null))
  );
  // That keys differed is said once the person opens Settings, and the old keys are deleted below,
  // so it is kept before the first of them goes: a crash after must not lose it.
  const differed = chosen.some((one) => one.differed) || await keptNote(state) === "keys-differed";
  if (differed && await keptNote(state) !== "keys-differed") {
    await state.setSetting(SETUP_NOTE_SETTING, "keys-differed");
  }
  let failed = false;
  for (const [index, group] of groups.entries()) {
    try {
      const provider = await carryGroup(parts, providers, group, chosen[index]?.key ?? null);
      for (const record of group.records) providerOfRecord.set(record.id, provider.id);
    } catch (error) {
      if (error instanceof KeyStoreLocked) throw error;
      // This group stays as it was, with its old entries; the next start tries it again.
      logFailure(error);
      failed = true;
    }
  }
  if (failed) return { done: false, note: "keys-unavailable" };
  await keepChoices(parts, models, defaultId, providerOfRecord);
  const note = differed ? "keys-differed" : null;
  await closeMigration(parts, models, note, !unreadable);
  return { done: true, note };
}
