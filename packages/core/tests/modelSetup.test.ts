/**
 * @module
 * The model setup of a device (ADR-0539, agent chat step 12a): favorites, the built-in agent's
 * model, the list the chat still reads until the model menu replaces it, and what a removed
 * provider takes with it. A provider that is gone leaves nothing to reuse, and a model is never
 * resolved to a key of a provider the person did not set it under.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { KeyStoreLocked } from "../src/encryptedKeyStore.ts";
import { type KeyOwner, MemoryKeyStore } from "../src/keyStore.ts";
import { ModelChoices, RECENTS_SETTING } from "../src/modelChoices.ts";
import { ModelSetup } from "../src/modelSetup.ts";
import { PROVIDERS_SETTING } from "../src/providerStore.ts";

const KEY = "sk-SECRETKEY-0123456789abcdef4f2c";

/**
 * A key store that can be shut, as an encrypted file is until its passphrase is given.
 */
class ShutKeys extends MemoryKeyStore {
  shut = false;

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    return this.shut ? Promise.reject(new KeyStoreLocked()) : super.get(model, owner);
  }
}

/**
 * A setup over memory, started, with what it told its owner counted.
 */
async function started(keys: MemoryKeyStore = new MemoryKeyStore(), state = new MemoryAppState()) {
  const forgotten: string[] = [];
  const told = { changed: 0, forgotten };
  const setup = new ModelSetup(state, keys, () => newId(), {
    changed: () => told.changed++,
    forgetList: (provider) => {
      told.forgotten.push(provider);
      return Promise.resolve();
    },
  });
  await setup.start();
  return { setup, state, keys, told };
}

/**
 * Sets up a hosted provider and answers its id.
 */
async function provider(setup: ModelSetup, name = "a", key = KEY): Promise<string> {
  return (await setup.providers.add({
    kind: "hosted",
    address: `https://${name}.example.com/v1`,
    key,
  })).id;
}

Deno.test("setup: starting tells the page to read again, and a command waits for the migration", async () => {
  const { told } = await started();
  assertEquals(told.changed, 1);
});

Deno.test("setup: a favorite is kept, named, changed and let go, and only under a provider that is set up", async () => {
  const { setup } = await started();
  const first = await provider(setup);
  await setup.favorite({ provider: first, model: "gpt-5" });
  await setup.favorite({ provider: first, model: "gpt-5", name: "Mine" });
  await setup.favorite({ provider: first, model: "other" });
  assertEquals((await setup.choices.favorites()).map((one) => [one.model, one.name]), [
    ["gpt-5", "Mine"],
    ["other", undefined],
  ]);
  // The name is taken away by leaving it out.
  await setup.favorite({ provider: first, model: "gpt-5" });
  assertEquals((await setup.choices.favorites())[0]?.name, undefined);
  await setup.favorite({ provider: first, model: "gpt-5", favorite: false });
  assertEquals((await setup.choices.favorites()).map((one) => one.model), ["other"]);
  await assertRejects(() => setup.favorite({ provider: newId(), model: "x" }), NotFoundError);
  for (const word of PROTOTYPE_WORDS) {
    await assertRejects(() => setup.favorite({ provider: word, model: "x" }), NotFoundError);
  }
});

Deno.test("setup: no more than fifty favorites, and a prototype name is a model name", async () => {
  const { setup } = await started();
  const first = await provider(setup);
  for (let index = 0; index < 50; index++) {
    await setup.favorite({ provider: first, model: `m${index}` });
  }
  await assertRejects(() => setup.favorite({ provider: first, model: "m51" }), LimitExceededError);
  await setup.favorite({ provider: first, model: "m0", favorite: false });
  await setup.favorite({ provider: first, model: "__proto__" });
  assertEquals((await setup.choices.favorites()).at(-1)?.model, "__proto__");
});

Deno.test("setup: choosing the built-in agent's model keeps its reference and its recent, and is no favorite", async () => {
  const { setup } = await started();
  const first = await provider(setup);
  assertEquals(await setup.defaultModel(), null);
  await setup.setAgentModel({ provider: first, model: "gpt-5" });
  const agent = (await setup.choices.agents())[0];
  assertEquals(agent?.id, "board");
  assertEquals(agent?.model, { provider: first, model: "gpt-5" });
  assertEquals((await setup.choices.favorites()).length, 0, "choosing is not starring");
  assertEquals(await setup.defaultModel(), null, "so Settings lists no model for it");
  assertEquals(await setup.choices.recents(), [{ provider: first, model: "gpt-5" }]);
  await setup.favorite({ provider: first, model: "gpt-5" });
  const listed = await setup.modelViews();
  assertEquals(await setup.defaultModel(), listed[0]?.id);
  await setup.setAgentModel({ provider: first, model: "gpt-5" });
  assertEquals((await setup.choices.favorites()).length, 1, "choosing twice adds nothing");
  assertEquals((await setup.choices.recents()).length, 1, "and one recent");
  await assertRejects(() => setup.setAgentModel({ provider: newId(), model: "x" }), NotFoundError);
  await assertRejects(
    () => setup.setAgentModel({ agent: "missing", provider: first, model: "x" }),
    NotFoundError,
  );
});

Deno.test("setup: the list the chat reads shows favorites of providers set up, no key, at most twenty", async () => {
  const { setup, state } = await started();
  const first = await provider(setup);
  for (let index = 0; index < 30; index++) {
    await setup.favorite({ provider: first, model: `m${index}` });
  }
  const views = await setup.modelViews();
  assertEquals(views.length, 20);
  assertEquals(views[0]?.endpoint, "https://a.example.com/v1");
  assertEquals([views[0]?.keyed, views[0]?.keyStart, views[0]?.keyEnd], [true, "sk-", "4f2c"]);
  assertFalse(JSON.stringify(views).includes("SECRETKEY"));
  assertFalse(JSON.stringify(await setup.providerViews()).includes("SECRETKEY"));
  assertFalse(String(await state.getSetting("modelFavorites")).includes("SECRETKEY"));
});

Deno.test("setup: a model's id resolves to its provider's address and one key, and nothing else resolves", async () => {
  const { setup } = await started();
  const first = await provider(setup, "a", "key-of-a");
  const second = await provider(setup, "b", "key-of-b");
  await setup.favorite({ provider: first, model: "m1" });
  await setup.favorite({ provider: second, model: "m1" });
  const [one, other] = await setup.modelViews();
  assertEquals(await setup.credentials(one?.id ?? ""), {
    endpoint: "https://a.example.com/v1",
    model: "m1",
    key: "key-of-a",
  });
  assertEquals((await setup.credentials(other?.id ?? ""))?.key, "key-of-b");
  assertEquals(await setup.credentials(newId()), null);
  for (const word of [...PROTOTYPE_WORDS, "", "x".repeat(10_000)]) {
    assertEquals(await setup.credentials(word), null);
  }
});

Deno.test("setup: a shut key file is told as shut when a model's key is wanted", async () => {
  const keys = new ShutKeys();
  const { setup } = await started(keys);
  const first = await provider(setup);
  await setup.favorite({ provider: first, model: "m1" });
  const id = (await setup.modelViews())[0]?.id ?? "";
  keys.shut = true;
  await assertRejects(() => setup.credentials(id), KeyStoreLocked);
});

Deno.test("setup: removing a provider takes its favorites, recents and list and leaves the agent's reference, which turns it off", async () => {
  const { setup, state, keys, told } = await started();
  const first = await provider(setup, "a", "key-of-a");
  const second = await provider(setup, "b", "key-of-b");
  await setup.favorite({ provider: first, model: "m1" });
  await setup.favorite({ provider: second, model: "m2" });
  await setup.setAgentModel({ provider: first, model: "m1" });
  await state.setSetting(
    RECENTS_SETTING,
    JSON.stringify([{ provider: first, model: "m1" }, { provider: second, model: "m2" }]),
  );
  await setup.providers.remove(first);
  assertEquals((await setup.choices.favorites()).map((one) => one.model), ["m2"]);
  assertEquals((await setup.choices.recents()).map((one) => one.model), ["m2"]);
  assertEquals(
    (await setup.choices.agents())[0]?.model,
    { provider: first, model: "m1" },
    "the agent keeps its reference and is turned off, never switched",
  );
  assertEquals(await setup.defaultModel(), null);
  assertEquals(await keys.get(first, "provider"), null);
  assertEquals(told.forgotten, [first]);
  assertEquals((await setup.modelViews()).map((view) => view.model), ["m2"]);
});

Deno.test("setup: what names a provider that is gone is swept at the next start, and the agent is never switched", async () => {
  const { setup, state, keys } = await started();
  const first = await provider(setup, "a");
  const second = await provider(setup, "b");
  await setup.favorite({ provider: first, model: "m1" });
  await setup.favorite({ provider: second, model: "m2" });
  await setup.setAgentModel({ provider: first, model: "m1" });
  // A crash between removing the record and letting the rest go leaves the rest behind.
  const left = JSON.parse(String(await state.getSetting(PROVIDERS_SETTING))).filter(
    (one: { id: string }) => one.id !== first,
  );
  await state.setSetting(PROVIDERS_SETTING, JSON.stringify(left));
  assertEquals((await setup.modelViews()).map((view) => view.model), ["m2"], "never listed");
  const next = new ModelSetup(state, keys, () => newId(), {
    changed: () => {},
    forgetList: () => Promise.resolve(),
  });
  await next.start();
  assertEquals((await next.choices.favorites()).map((one) => one.model), ["m2"]);
  const agent = (await next.choices.agents())[0];
  // The core never picks another model for an agent, however obvious the successor: the reference
  // stays, and the agent is turned off by what is derived from it.
  assertEquals(agent?.model, { provider: first, model: "m1" });
  assert(await next.defaultModel() === null);
});

Deno.test("setup: a migration that waited is run again by start once the file is open", async () => {
  const keys = new ShutKeys();
  const state = new MemoryAppState();
  const model = {
    id: newId(),
    provider: "hosted",
    model: "gpt-5",
    endpoint: "https://a.example.com/v1",
    keyed: true,
  };
  await state.setSetting("agentModels", JSON.stringify([model]));
  await MemoryKeyStore.prototype.put.call(keys, model.id, KEY);
  keys.shut = true;
  const first = await started(keys, state);
  assertEquals(first.setup.note, "keys-locked");
  assertEquals(await first.setup.modelViews(), [], "no half list while it waits");
  keys.shut = false;
  const outcome = await first.setup.start();
  assertEquals(outcome.done, true);
  assertEquals((await first.setup.modelViews()).map((view) => view.model), ["gpt-5"]);
  assertEquals((await first.setup.credentials(model.id))?.key, KEY);
});

Deno.test("setup: the agent's model leads the chat's list even when it is the fortieth favorite", async () => {
  const { setup } = await started();
  const first = await provider(setup);
  for (let index = 0; index < 40; index++) {
    await setup.favorite({ provider: first, model: `m${index}` });
  }
  await setup.setAgentModel({ provider: first, model: "m39" });
  const views = await setup.modelViews();
  assertEquals(views.length, 20);
  assertEquals(views[0]?.model, "m39", "the chat shows the model the agent asks");
  assertEquals(await setup.defaultModel(), views[0]?.id);
});

Deno.test("setup: favorites that cannot be read are never written over, and neither is a read that fails", async () => {
  const state = new MemoryAppState();
  const { setup } = await started(new MemoryKeyStore(), state);
  const first = await provider(setup);
  await setup.favorite({ provider: first, model: "keep-me" });
  const good = await state.getSetting("modelFavorites");
  await state.setSetting("modelFavorites", "{damaged");
  await assertRejects(() => setup.favorite({ provider: first, model: "new" }), Error);
  await assertRejects(() => setup.choices.forgetProvider(first), Error);
  assertEquals(await state.getSetting("modelFavorites"), "{damaged", "left where it is");
  await state.setSetting("modelFavorites", typeof good === "string" ? good : null);
  assertEquals((await setup.choices.favorites(true)).map((one) => one.model), ["keep-me"]);
});

Deno.test("setup: a read of the choices that fails reads as none for a list and is refused for a write", async () => {
  const failing = new (class extends MemoryAppState {
    override getSetting(): Promise<unknown> {
      return Promise.reject(new Error("the state could not be read"));
    }
  })();
  const choices = new ModelChoices(failing);
  assertEquals(await choices.favorites(), []);
  await assertRejects(() => choices.favorites(true), Error);
});
