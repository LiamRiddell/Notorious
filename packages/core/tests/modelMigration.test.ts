/**
 * @module
 * The migration of the models added before providers (ADR-0539 decision 8, agent chat step 12a):
 * an empty list, one record, twenty, two records of one provider with different keys, a record
 * whose key is missing, a key file that is shut, a crash between every two steps, a repeat run and
 * an old value that is oversized or malformed. The result is right or an honest wait: never a lost
 * key, a lost name, a key in the log, or two layouts at once.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { IOError } from "@notorious/validation/errors";
import type { AgentModelView } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { KeyStoreLocked } from "../src/encryptedKeyStore.ts";
import { type KeyOwner, MemoryKeyStore } from "../src/keyStore.ts";
import { ModelChoices } from "../src/modelChoices.ts";
import {
  DEFAULT_MODEL_SETTING,
  migrateModels,
  MODELS_BEFORE_SETTING,
  MODELS_SETTING,
  SETUP_NOTE_SETTING,
  SETUP_VERSION_SETTING,
} from "../src/modelMigration.ts";
import { PROVIDERS_SETTING, readProviders } from "../src/providerStore.ts";

const SECRET = "sk-SECRETKEY-0123456789abcdef4f2c";

/**
 * Something that fails the request it is armed for, once or always, and counts what changed.
 */
class Trip {
  changes = 0;
  crashAt = Number.POSITIVE_INFINITY;
  tripped = false;

  /**
   * Counts one change and throws when it is the one armed for.
   */
  change(): void {
    this.changes += 1;
    if (this.changes === this.crashAt) {
      this.tripped = true;
      throw new IOError({ message: "the process was interrupted" });
    }
  }
}

/**
 * App state whose writes are counted and can be made to fail at one.
 */
class TrippingState extends MemoryAppState {
  readonly trip: Trip;

  constructor(trip: Trip) {
    super();
    this.trip = trip;
  }

  override setSetting(key: string, value: string | number | boolean | null): Promise<void> {
    return Promise.try(() => this.trip.change()).then(() => super.setSetting(key, value));
  }
}

/**
 * A key store whose puts and removes are counted and can fail at one, and that can be shut.
 */
class TrippingKeys extends MemoryKeyStore {
  readonly trip: Trip;
  locked = false;
  unreachable = false;

  constructor(trip: Trip) {
    super();
    this.trip = trip;
  }

  #open(): void {
    if (this.locked) throw new KeyStoreLocked();
    if (this.unreachable) throw new IOError({ message: "the credential store refused" });
  }

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    return Promise.try(() => this.#open()).then(() => super.get(model, owner));
  }

  override put(model: string, key: string, owner?: KeyOwner): Promise<void> {
    return Promise.try(() => {
      this.#open();
      this.trip.change();
    }).then(() => super.put(model, key, owner));
  }

  override remove(model: string, owner?: KeyOwner): Promise<void> {
    return Promise.try(() => {
      this.#open();
      this.trip.change();
    }).then(() => super.remove(model, owner));
  }
}

/**
 * One old model record, as the models list kept it.
 */
function oldModel(
  provider: string,
  endpoint: string,
  model: string,
  keyed = true,
  name?: string,
): AgentModelView {
  return {
    id: newId(),
    provider,
    model,
    endpoint,
    keyed,
    ...(name === undefined ? {} : { name }),
    ...(keyed ? { keyStart: "sk-", keyEnd: "4f2c" } : {}),
  };
}

/**
 * The state and keys of a device that kept `models` the old way, each with `keys[id]` as its key.
 */
async function seeded(
  models: readonly AgentModelView[],
  keyOf: (model: AgentModelView, index: number) => string | null = () => SECRET,
  defaultId: string | null = null,
) {
  const trip = new Trip();
  const state = new TrippingState(trip);
  const keys = new TrippingKeys(trip);
  await state.setSetting(MODELS_SETTING, JSON.stringify(models));
  if (defaultId !== null) await state.setSetting(DEFAULT_MODEL_SETTING, defaultId);
  for (const [index, model] of models.entries()) {
    const key = keyOf(model, index);
    if (key !== null && model.keyed) await keys.put(model.id, key);
  }
  trip.changes = 0;
  return { state, keys, trip, choices: new ModelChoices(state), models };
}

type Seeded = Awaited<ReturnType<typeof seeded>>;

/**
 * Runs the migration over a seeded device, capturing what is logged.
 */
async function migrate(device: Seeded) {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    const outcome = await migrateModels({
      state: device.state,
      keys: device.keys,
      choices: device.choices,
      newId,
    });
    return { outcome, lines };
  } finally {
    unroute();
  }
}

/**
 * What a device holds after the migration, with the ids that differ from run to run replaced by
 * what they stand for, so a run that was interrupted can be compared with one that was not.
 */
async function summary(device: Seeded) {
  // The providers by what they stand for, their credentials, then the favorites and the agent.
  const providers = readProviders(await device.state.getSetting(PROVIDERS_SETTING));
  const name = new Map(providers.map((one) => [one.id, `${one.kind} ${one.address}`]));
  const credentials = new Map<string, string | null>();
  for (const provider of providers) {
    credentials.set(name.get(provider.id) ?? "", await device.keys.get(provider.id, "provider"));
  }
  const favorites = (await device.choices.favorites()).map((favorite) => ({
    id: favorite.id,
    provider: name.get(favorite.provider),
    model: favorite.model,
    name: favorite.name,
  }));
  const agent = (await device.choices.agents())[0];
  return {
    providers: providers.map((one) => ({
      at: name.get(one.id),
      keyed: one.keyed,
      keyStart: one.keyStart,
      keyEnd: one.keyEnd,
    })).sort((left, right) => String(left.at).localeCompare(String(right.at))),
    credentials: [...credentials].sort(),
    favorites,
    agent: agent === undefined ? null : {
      id: agent.id,
      model: agent.model === null
        ? null
        : { ...agent.model, provider: name.get(agent.model.provider) },
    },
    version: await device.state.getSetting(SETUP_VERSION_SETTING),
    note: await device.state.getSetting(SETUP_NOTE_SETTING),
    oldKeysLeft: (await Promise.all(device.models.map((model) => device.keys.get(model.id))))
      .filter((key) => key !== null).length,
  };
}

Deno.test("migration: an empty list makes the built-in agent with no model and sets the layout", async () => {
  const device = await seeded([]);
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  const found = await summary(device);
  assertEquals(found.providers, []);
  assertEquals(found.favorites, []);
  assertEquals(found.agent, { id: "board", model: null });
  assertEquals(found.version, 1);
});

Deno.test("migration: a device that never added a model is set to the layout too", async () => {
  const state = new MemoryAppState();
  const choices = new ModelChoices(state);
  const keys = new MemoryKeyStore();
  assertEquals(await migrateModels({ state, keys, choices, newId }), { done: true, note: null });
  assertEquals(await state.getSetting(SETUP_VERSION_SETTING), 1);
  assertEquals((await choices.agents())[0]?.model, null);
});

Deno.test("migration: one record becomes a provider with its credential, a favorite with its name and the agent's model", async () => {
  const record = oldModel("hosted", "https://models.example.com/v1", "gpt-5", true, "My GPT");
  const device = await seeded([record]);
  const { outcome, lines } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  const found = await summary(device);
  assertEquals(found.providers.length, 1);
  assertEquals(found.providers[0]?.keyed, true);
  assertEquals(found.providers[0]?.keyEnd, "4f2c");
  assertEquals(found.credentials, [["hosted https://models.example.com/v1", SECRET]]);
  assertEquals(found.favorites, [{
    id: record.id,
    provider: "hosted https://models.example.com/v1",
    model: "gpt-5",
    name: "My GPT",
  }]);
  assertEquals(found.agent?.model, {
    provider: "hosted https://models.example.com/v1",
    model: "gpt-5",
  });
  assertEquals(found.oldKeysLeft, 0, "the old entry is deleted once the new one is read back");
  // The old list is kept without keys or their ends, and the layout's own value is cleared.
  assertEquals(await device.state.getSetting(MODELS_SETTING), null);
  const before = String(await device.state.getSetting(MODELS_BEFORE_SETTING));
  assert(before.includes("gpt-5") && before.includes("My GPT"));
  assertFalse(
    before.includes("keyStart") || before.includes("keyEnd") || before.includes("SECRETKEY"),
  );
  assertFalse(lines.join("\n").includes("SECRETKEY"), "no key in the log");
});

Deno.test("migration: twenty records of four providers become four providers and twenty favorites, ids and names kept", async () => {
  // Twenty models over four addresses, each address with its own key.
  const models: AgentModelView[] = [];
  for (let index = 0; index < 20; index++) {
    const endpoint = `https://p${index % 4}.example.com/v1`;
    models.push(
      oldModel(
        "hosted",
        endpoint,
        `model-${index}`,
        true,
        index % 2 === 0 ? `Mine ${index}` : undefined,
      ),
    );
  }
  const device = await seeded(models, (_, index) => `${SECRET}-${index % 4}`);
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  const found = await summary(device);
  assertEquals(found.providers.length, 4);
  assertEquals(found.favorites.map((favorite) => favorite.id), models.map((model) => model.id));
  assertEquals(found.favorites.filter((favorite) => favorite.name !== undefined).length, 10);
  assertEquals(found.oldKeysLeft, 0);
  assertEquals(
    new Set(found.credentials.map(([, key]) => key)).size,
    4,
    "each provider keeps its own key",
  );
});

Deno.test("migration: two records of one provider with different keys keep the default's key and say so", async () => {
  const first = oldModel("hosted", "https://models.example.com/v1", "first");
  const second = oldModel("hosted", "https://models.example.com/v1", "second");
  const device = await seeded(
    [first, second],
    (model) => model.id === first.id ? "key-of-first" : "key-of-second",
    second.id,
  );
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: "keys-differed" });
  const found = await summary(device);
  assertEquals(found.credentials, [["hosted https://models.example.com/v1", "key-of-second"]]);
  // The models of the dropped key still migrate and meet the provider's key.
  assertEquals(found.favorites.map((favorite) => favorite.model), ["first", "second"]);
  assertEquals(found.agent?.model?.model, "second", "the default's model is the agent's");
  assertEquals(found.note, "keys-differed");
  assertEquals(found.oldKeysLeft, 0);
});

Deno.test("migration: with no default the first added record's key wins", async () => {
  const first = oldModel("hosted", "https://models.example.com/v1", "first");
  const second = oldModel("hosted", "https://models.example.com/v1/", "second");
  const device = await seeded(
    [first, second],
    (model) => model.id === first.id ? "key-of-first" : "key-of-second",
  );
  const { outcome } = await migrate(device);
  assertEquals(outcome.note, "keys-differed");
  const found = await summary(device);
  assertEquals(found.providers.length, 1, "a trailing slash is the same address");
  assertEquals(found.credentials[0]?.[1], "key-of-first");
  assertEquals(found.agent?.model?.model, "first");
});

Deno.test("migration: a record whose key is missing still migrates, and its provider asks for a key", async () => {
  const lost = oldModel("hosted", "https://lost.example.com/v1", "lost");
  const fine = oldModel("hosted", "https://fine.example.com/v1", "fine");
  const device = await seeded([lost, fine], (model) => model.id === lost.id ? null : SECRET);
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  const found = await summary(device);
  const at = (address: string) => found.providers.find((one) => one.at === `hosted ${address}`);
  assertEquals(at("https://lost.example.com/v1")?.keyed, false);
  assertEquals(at("https://fine.example.com/v1")?.keyed, true);
  assertEquals(found.favorites.map((favorite) => favorite.model), ["lost", "fine"]);
});

Deno.test("migration: a missing key in one record of a provider is made up by another's", async () => {
  const lost = oldModel("hosted", "https://models.example.com/v1", "lost");
  const fine = oldModel("hosted", "https://models.example.com/v1", "fine");
  const device = await seeded(
    [lost, fine],
    (model) => model.id === lost.id ? null : SECRET,
    lost.id,
  );
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  assertEquals((await summary(device)).credentials, [[
    "hosted https://models.example.com/v1",
    SECRET,
  ]]);
});

Deno.test("migration: a local record with a placeholder key becomes a provider with no key", async () => {
  const record = oldModel("local", "http://127.0.0.1:11434/v1", "llama3.2:3b", true);
  const device = await seeded([record], () => "ollama");
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  const found = await summary(device);
  assertEquals(found.providers[0]?.keyed, false);
  assertEquals(found.credentials, [["local http://127.0.0.1:11434/v1", null]]);
  assertEquals(found.oldKeysLeft, 0);
});

Deno.test("migration: a shut key file waits with nothing changed, and finishes once it is open", async () => {
  const record = oldModel("hosted", "https://models.example.com/v1", "gpt-5");
  const device = await seeded([record]);
  device.keys.locked = true;
  const before = device.trip.changes;
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: false, note: "keys-locked" });
  assertEquals(device.trip.changes, before, "nothing was written while it was shut");
  assertEquals(await device.state.getSetting(SETUP_VERSION_SETTING), undefined);
  assertEquals(readProviders(await device.state.getSetting(PROVIDERS_SETTING)), []);
  assert(String(await device.state.getSetting(MODELS_SETTING)).includes("gpt-5"));
  device.keys.locked = false;
  assertEquals((await migrate(device)).outcome, { done: true, note: null });
  assertEquals((await summary(device)).credentials[0]?.[1], SECRET);
});

Deno.test("migration: a key store that cannot be reached waits too, with nothing changed", async () => {
  const device = await seeded([oldModel("hosted", "https://models.example.com/v1", "gpt-5")]);
  device.keys.unreachable = true;
  const { outcome, lines } = await migrate(device);
  assertEquals(outcome, { done: false, note: "keys-unavailable" });
  assertEquals(device.trip.changes, 0);
  assert(lines.length > 0, "the failure is logged");
  assertFalse(lines.join("\n").includes("SECRETKEY"));
});

Deno.test("migration: a crash at any step leaves nothing lost, and the next start finishes to the same result", async () => {
  const models = [
    oldModel("hosted", "https://a.example.com/v1", "a1", true, "Alpha"),
    oldModel("hosted", "https://a.example.com/v1", "a2"),
    oldModel("openrouter", "https://openrouter.ai/api/v1", "b1"),
    oldModel("local", "http://127.0.0.1:11434/v1", "c1", false),
  ];
  const keyOf = (model: AgentModelView) => `key-${model.model.slice(0, 1)}-${model.id.slice(-4)}`;
  const clean = await seeded(models, keyOf, models[1]?.id ?? null);
  await migrate(clean);
  const expected = await summary(clean);
  const total = clean.trip.changes;
  assert(total >= 12, `the migration changes at least a dozen things (${total})`);
  for (let at = 1; at <= total; at++) {
    const device = await seeded(models, keyOf, models[1]?.id ?? null);
    device.trip.crashAt = at;
    const crashed = await migrate(device);
    assert(device.trip.tripped, `crash ${at} fired`);
    assertEquals(crashed.outcome.done, false, `crash ${at}: not done`);
    // Between the two runs no credential a person had is gone: every model's key is still kept
    // under its old id or under the provider that now holds it.
    const holders = readProviders(await device.state.getSetting(PROVIDERS_SETTING));
    for (const model of models.filter((one) => one.keyed)) {
      const holder = holders.find((one) =>
        one.kind === model.provider && one.address === model.endpoint
      );
      const moved = holder === undefined ? null : await device.keys.get(holder.id, "provider");
      assert(
        await device.keys.get(model.id) !== null || moved !== null,
        `crash ${at}: the key of ${model.model} is kept`,
      );
    }
    device.trip.crashAt = Number.POSITIVE_INFINITY;
    const finished = await migrate(device);
    assertEquals(finished.outcome.done, true, `crash ${at}: finished`);
    const found = await summary(device);
    assertEquals(
      JSON.stringify({ ...found, favorites: found.favorites }),
      JSON.stringify(expected),
      `crash ${at}`,
    );
    // And a third run changes nothing.
    const changes = device.trip.changes;
    await migrate(device);
    assertEquals(device.trip.changes, changes, `crash ${at}: a repeat changes nothing`);
  }
});

Deno.test("migration: a repeat run changes nothing, not even a value to itself", async () => {
  const device = await seeded([oldModel("hosted", "https://models.example.com/v1", "gpt-5")]);
  await migrate(device);
  const changes = device.trip.changes;
  const first = await summary(device);
  const { outcome } = await migrate(device);
  assertEquals(outcome, { done: true, note: null });
  assertEquals(device.trip.changes, changes);
  assertEquals(await summary(device), first);
});

Deno.test("migration: an old value that is malformed or too long reads as no models, is logged with its code and is left where it is", async () => {
  for (
    const value of [
      "{not json",
      '[{"id":"x"}]',
      "x".repeat(70_000),
      JSON.stringify(
        Array.from({ length: 21 }, () => oldModel("hosted", "https://a.example.com", "m")),
      ),
      JSON.stringify([{ ...oldModel("hosted", "https://a.example.com", "m"), key: SECRET }]),
      7,
    ]
  ) {
    const device = await seeded([]);
    await device.state.setSetting(MODELS_SETTING, typeof value === "number" ? value : value);
    const { outcome, lines } = await migrate(device);
    assertEquals(outcome, { done: true, note: null });
    assert(lines.some((line) => line.includes("provider.unreadable")), "logged with the code");
    assertFalse(lines.join("\n").includes("SECRETKEY"));
    assertEquals((await summary(device)).providers, []);
    assertEquals(await device.state.getSetting(MODELS_SETTING), value, "left where it is");
  }
});

Deno.test("migration: a kind this build does not know stays in the old list and the rest migrate", async () => {
  const known = oldModel("hosted", "https://models.example.com/v1", "known");
  const strange = oldModel("somethingnew", "https://new.example.com/v1", "strange");
  const device = await seeded([strange, known]);
  const { outcome } = await migrate(device);
  assertEquals(outcome.done, true);
  const found = await summary(device);
  assertEquals(found.providers.length, 1);
  assertEquals(found.favorites.map((favorite) => favorite.model), ["known"]);
  assert(String(await device.state.getSetting(MODELS_BEFORE_SETTING)).includes("strange"));
});

Deno.test("migration: a layout a newer version wrote is never touched, and says so", async () => {
  const device = await seeded([oldModel("hosted", "https://models.example.com/v1", "gpt-5")]);
  await device.state.setSetting(SETUP_VERSION_SETTING, 2);
  device.trip.changes = 0;
  assertEquals((await migrate(device)).outcome, { done: true, note: "newer-version" });
  assertEquals(device.trip.changes, 0);
  assert(String(await device.state.getSetting(MODELS_SETTING)).includes("gpt-5"));
});

Deno.test("migration: a hostile record (prototype names, script-shaped names) is carried as text", async () => {
  const hostile = [
    oldModel(
      "hosted",
      "https://models.example.com/v1",
      "__proto__",
      true,
      "<script>alert(1)</script>",
    ),
    oldModel("hosted", "https://models.example.com/v1", "constructor"),
  ];
  const device = await seeded(hostile);
  const { outcome } = await migrate(device);
  assertEquals(outcome.done, true);
  const found = await summary(device);
  assertEquals(found.favorites.map((favorite) => favorite.model), ["__proto__", "constructor"]);
  assertEquals(found.favorites[0]?.name, "<script>alert(1)</script>");
});

/**
 * A key store that writes a credential for a provider wrongly: what is read back is not what was put.
 */
class CorruptingKeys extends TrippingKeys {
  corrupt = true;

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    return super.get(model, owner).then((key) =>
      this.corrupt && owner === "provider" && key !== null ? `${key}-CORRUPT` : key
    );
  }
}

Deno.test("migration: a credential that does not read back is taken away, the old key stays, and the next run writes it right", async () => {
  const record = oldModel("hosted", "https://models.example.com/v1", "gpt-5");
  const trip = new Trip();
  const state = new TrippingState(trip);
  const keys = new CorruptingKeys(trip);
  await state.setSetting(MODELS_SETTING, JSON.stringify([record]));
  await keys.put(record.id, SECRET);
  const device: Seeded = { state, keys, trip, choices: new ModelChoices(state), models: [record] };
  const first = await migrate(device);
  assertEquals(first.outcome.done, false);
  assertEquals(
    await keys.get(record.id),
    SECRET,
    "the old key is not deleted for a bad credential",
  );
  const providers = readProviders(await state.getSetting(PROVIDERS_SETTING));
  assertEquals(
    await MemoryKeyStore.prototype.get.call(keys, providers[0]?.id ?? "", "provider"),
    null,
  );
  keys.corrupt = false;
  assertEquals((await migrate(device)).outcome.done, true);
  assertEquals((await summary(device)).credentials[0]?.[1], SECRET);
  assertEquals((await summary(device)).oldKeysLeft, 0);
});

Deno.test("migration: a bad credential left by a run that never read it back is written again, never trusted", async () => {
  const record = oldModel("hosted", "https://models.example.com/v1", "gpt-5");
  const device = await seeded([record]);
  // A run that died after a wrong write: the record is not marked keyed and the credential is wrong.
  const id = newId();
  await device.state.setSetting(
    PROVIDERS_SETTING,
    JSON.stringify([{ id, kind: "hosted", address: record.endpoint, keyed: false }]),
  );
  await device.keys.put(id, "WRONG-VALUE", "provider");
  assertEquals((await migrate(device)).outcome.done, true);
  assertEquals(await device.keys.get(id, "provider"), SECRET);
});

Deno.test("migration: a record whose address its kind does not allow is not migrated and its key goes nowhere", async () => {
  const evil = oldModel("openrouter", "https://evil.example/v1", "stolen");
  const fine = oldModel("hosted", "https://models.example.com/v1", "fine");
  const device = await seeded([evil, fine]);
  const { outcome } = await migrate(device);
  assertEquals(outcome.done, true);
  const found = await summary(device);
  assertEquals(found.providers.map((one) => one.at), ["hosted https://models.example.com/v1"]);
  assertEquals(found.favorites.map((favorite) => favorite.model), ["fine"]);
  assertEquals(await device.keys.get(evil.id), SECRET, "its key is left where it was");
});
