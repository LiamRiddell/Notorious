/**
 * @module
 * The provider commands through the core (ADR-0539 decisions 1, 7 and 8, agent chat step 12a): the
 * snapshot lists providers with `keyed` and the ends of the key and never a key; a second provider
 * at one kind and address is refused by code; a removed provider takes its credential and what names
 * it; a device with models from before providers is carried over at the start, or waits for its
 * shut key file; and the key is in no snapshot, log line or refusal at any step.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { isNotoriousError } from "@notorious/validation/errors";
import type { AgentModelView } from "@notorious/protocol";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { refusalOf as refuse } from "../src/pageBridge.ts";
import { ENCRYPTED_KEY_FILE, EncryptedFileKeyStore } from "../src/encryptedKeyStore.ts";
import { type KeyStore, MemoryKeyStore } from "../src/keyStore.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";

const KEY = "sk-or-v1-SECRETKEY-0123456789abcdef4f2c";
const PASSPHRASE = "correct horse battery staple";
const OPEN_ROUTER = { kind: "openrouter", address: "https://openrouter.ai/api/v1" };

/**
 * A core over `state` and `keys`, closed after `run`, with every logged line collected.
 */
async function withCore(
  run: (core: AppCore, lines: string[], root: string) => Promise<void>,
  keys: KeyStore = new MemoryKeyStore(),
  state = new MemoryAppState(),
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-providers-" }));
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  const core = await AppCore.start({
    appState: state,
    person: "Sam",
    defaultLocation: root,
    keyStore: keys,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  try {
    await run(core, lines, root);
  } finally {
    await core.close();
    unroute();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Waits until the core's models are set up, which it does in the background at the start.
 */
async function settled(core: AppCore, until: (core: AppCore) => Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries++) {
    if (await until(core)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert(false, "the models were not set up in time");
}

/**
 * Whether anything in `texts` holds the secret part of the test key.
 */
function holdsKey(...texts: readonly string[]): boolean {
  return texts.some((text) => text.includes("SECRETKEY"));
}

Deno.test("providers: the snapshot lists a provider with keyed and the ends of its key, never the key", async () => {
  await withCore(async (core, lines) => {
    const added = await core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY });
    assert("providers" in added);
    const [provider] = added.providers;
    assertEquals(provider?.kind, "openrouter");
    assertEquals([provider?.keyed, provider?.keyStart, provider?.keyEnd], [true, "sk-or-", "4f2c"]);
    assertEquals(provider?.status, "unchecked");
    assertFalse(holdsKey(JSON.stringify(await core.snapshot()), ...lines));
  });
});

Deno.test("providers: a second at one kind and address is refused by code, and the refusal holds no key", async () => {
  await withCore(async (core, lines) => {
    await core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY });
    const refused = await assertRejects(() =>
      core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY })
    );
    assert(isNotoriousError(refused, "provider.exists"));
    assertFalse(holdsKey(JSON.stringify(refused), refused.message, ...lines));
    assertEquals((await core.snapshot()).providers.length, 1);
  });
});

Deno.test("providers: Replace key, rename and remove change the provider and the key store, and say no key", async () => {
  const keys = new MemoryKeyStore();
  await withCore(async (core, lines) => {
    await core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY });
    const id = (await core.snapshot()).providers[0]?.id ?? "";
    assertEquals(await keys.get(id, "provider"), KEY);
    await core.runCommand("app.provider.rename", { provider: id, label: "Work" });
    assertEquals((await core.snapshot()).providers[0]?.label, "Work");
    const replaced = "sk-or-v1-NEWSECRETKEY-0123456789abcdefWXYZ";
    const after = await core.runCommand("app.provider.key.replace", {
      provider: id,
      key: replaced,
    });
    assert("providers" in after);
    assertEquals(after.providers[0]?.keyEnd, "WXYZ");
    assertEquals(await keys.get(id, "provider"), replaced);
    await core.runCommand("app.provider.remove", { provider: id });
    assertEquals((await core.snapshot()).providers, []);
    assertEquals(await keys.get(id, "provider"), null, "the credential went with it");
    assertFalse(holdsKey(JSON.stringify(await core.snapshot()), ...lines));
  }, keys);
});

Deno.test("providers: hostile input is refused by name and changes nothing", async () => {
  // Hostile inputs of each shape: look-alike hosts, bad keys, extra fields, prototype names, huge bodies.
  await withCore(async (core, lines) => {
    // Each input is refused whole, and nothing of it is kept, shown or logged.
    const hostile: ReadonlyArray<Record<string, unknown>> = [
      { kind: "__proto__", address: "https://a.example.com", key: KEY },
      { ...OPEN_ROUTER, address: "https://openrouter.ai.evil.example/api/v1", key: KEY },
      { ...OPEN_ROUTER, address: "https://оpenrouter.ai/api/v1", key: KEY },
      { ...OPEN_ROUTER, key: `${KEY} x` },
      { ...OPEN_ROUTER, key: "k".repeat(100_000) },
      { ...OPEN_ROUTER, key: KEY, label: "x".repeat(1_000) },
      { ...OPEN_ROUTER, key: KEY, extra: true },
      { kind: "ollama", address: "http://models.example.com/v1" },
    ];
    for (const input of hostile) {
      await assertRejects(() => core.runCommand("app.provider.add", input));
    }
    for (const word of PROTOTYPE_WORDS) {
      await assertRejects(() => core.runCommand("app.provider.remove", { provider: word }));
      await assertRejects(() =>
        core.runCommand("app.provider.key.replace", { provider: word, key: KEY })
      );
      await assertRejects(() =>
        core.runCommand("app.model.favorite", { provider: word, model: "m" })
      );
      await assertRejects(() =>
        core.runCommand("app.agent.model.set", { provider: word, model: "m" })
      );
    }
    await assertRejects(() => core.runCommand("app.provider.add", "x".repeat(100_000)));
    assertEquals((await core.snapshot()).providers, []);
    assertFalse(holdsKey(...lines));
  });
});

Deno.test("providers: a local server is set up with no key at all", async () => {
  await withCore(async (core) => {
    for (
      const input of [
        { kind: "ollama", address: "http://127.0.0.1:11434/v1" },
        { kind: "lmstudio", address: "http://127.0.0.1:1234/v1" },
        { kind: "local", address: "http://192.168.1.20:8080/v1" },
      ]
    ) await core.runCommand("app.provider.add", input);
    const providers = (await core.snapshot()).providers;
    assertEquals(providers.map((one) => one.keyed), [false, false, false]);
    assertEquals(providers.map((one) => one.kind), ["ollama", "lmstudio", "local"]);
  });
});

Deno.test("providers: a favorite and the agent's model reach the chat's list and its default", async () => {
  await withCore(async (core) => {
    await core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY });
    const provider = (await core.snapshot()).providers[0]?.id ?? "";
    await core.runCommand("app.model.favorite", { provider, model: "some/model", name: "Mine" });
    await core.runCommand("app.model.favorite", { provider, model: "other/model" });
    const before = await core.snapshot();
    assertEquals(before.models.map((model) => model.name ?? model.model), ["Mine", "other/model"]);
    assertEquals(before.defaultModel, null);
    await core.runCommand("app.agent.model.set", { provider, model: "other/model" });
    const after = await core.snapshot();
    assertEquals(after.defaultModel, after.models[0]?.id, "the agent's model is listed first");
    await core.runCommand("app.model.favorite", {
      provider,
      model: "other/model",
      favorite: false,
    });
    assertEquals((await core.snapshot()).models.map((model) => model.model), ["some/model"]);
  });
});

/**
 * A device that kept `models` the way it did before providers, each with `keys[id]` as its key.
 */
async function oldDevice(models: readonly AgentModelView[], keys: KeyStore, state: MemoryAppState) {
  await state.setSetting("agentModels", JSON.stringify(models));
  await state.setSetting("agentDefaultModel", models[1]?.id ?? null);
  for (const model of models) await keys.put(model.id, KEY);
}

/**
 * Two old models of one provider and one of another.
 */
function oldModels(): AgentModelView[] {
  // Two models of one provider and one of another, the second of the first provider the default.
  return [
    {
      id: newId(),
      provider: "hosted",
      model: "m1",
      endpoint: "https://a.example.com/v1",
      keyed: true,
    },
    {
      id: newId(),
      provider: "hosted",
      model: "m2",
      endpoint: "https://a.example.com/v1",
      keyed: true,
      name: "Second",
    },
    {
      id: newId(),
      provider: "openrouter",
      model: "m3",
      endpoint: "https://openrouter.ai/api/v1",
      keyed: true,
    },
  ];
}

Deno.test("providers: a device with models from before providers is carried over at the start, keys and names kept", async () => {
  // The core starts over a device kept the old way; the migration runs in the background.
  const keys = new MemoryKeyStore();
  const state = new MemoryAppState();
  const models = oldModels();
  await oldDevice(models, keys, state);
  await withCore(
    async (core, lines) => {
      await settled(core, async (one) => (await one.snapshot()).providers.length === 2);
      const snapshot = await core.snapshot();
      // The old default leads, as the agent's model, and the rest keep their order.
      assertEquals(
        snapshot.models.map((model) => model.id),
        [models[1], models[0], models[2]].map((model) => model?.id),
      );
      assertEquals(snapshot.models[0]?.name, "Second");
      assertEquals(snapshot.defaultModel, models[1]?.id, "the old default is the agent's model");
      assertEquals(snapshot.modelSetup, null);
      for (const model of models) {
        assertEquals(
          await keys.get(model.id),
          null,
          "old entries are gone",
        );
      }
      assertFalse(holdsKey(JSON.stringify(snapshot), ...lines));
    },
    keys,
    state,
  );
});

Deno.test("providers: a shut key file holds the migration, shows no half list and finishes on unlock", async () => {
  // The key file is made and filled, shut again as a restart would, then the core starts over it.
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-providers-shut-" }));
  try {
    const file = join(root, ENCRYPTED_KEY_FILE);
    const first = new EncryptedFileKeyStore(file, 1_000);
    await first.unlock(PASSPHRASE);
    const state = new MemoryAppState();
    const models = oldModels();
    await oldDevice(models, first, state);
    const shut = new EncryptedFileKeyStore(file, 1_000);
    await withCore(
      async (core, lines) => {
        await settled(core, async (one) => (await one.snapshot()).modelSetup === "keys-locked");
        const waiting = await core.snapshot();
        assertEquals(waiting.models, [], "never a half list");
        assertEquals(waiting.providers, []);
        assertEquals(waiting.keysLocked, true);
        await core.runCommand("app.keys.unlock", { passphrase: PASSPHRASE });
        const done = await core.snapshot();
        assertEquals(done.modelSetup, null);
        assertEquals(done.providers.length, 2);
        assertEquals(done.models.length, 3);
        assertFalse(holdsKey(JSON.stringify(done), ...lines));
      },
      shut,
      state,
    );
    assertFalse((await Deno.readTextFile(file)).includes("SECRETKEY"), "sealed at rest");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("providers: two keys for one provider are kept as the default's, and Settings says so", async () => {
  const keys = new MemoryKeyStore();
  const state = new MemoryAppState();
  const models = oldModels().slice(0, 2);
  await state.setSetting("agentModels", JSON.stringify(models));
  await state.setSetting("agentDefaultModel", models[1]?.id ?? null);
  await keys.put(models[0]?.id ?? "", "key-of-the-first");
  await keys.put(models[1]?.id ?? "", "key-of-the-default");
  await withCore(
    async (core) => {
      await settled(core, async (one) => (await one.snapshot()).providers.length === 1);
      assertEquals((await core.snapshot()).modelSetup, "keys-differed");
      const id = (await core.snapshot()).providers[0]?.id ?? "";
      assertEquals(await keys.get(id, "provider"), "key-of-the-default");
    },
    keys,
    state,
  );
});

Deno.test("providers: the page is told by the refusal's problem that a provider already exists, and nothing else of the key", async () => {
  await withCore(async (core) => {
    await core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY });
    const refused = await assertRejects(() =>
      core.runCommand("app.provider.add", { ...OPEN_ROUTER, key: KEY })
    );
    const reply = refuse(7, refused);
    assert(!reply.ok);
    assertEquals(reply.error.problem, "provider.exists");
    assertFalse(holdsKey(JSON.stringify(reply)));
    // Any other refusal says no problem, so the page says generic words.
    const other = refuse(
      8,
      await assertRejects(() => core.runCommand("app.provider.remove", { provider: "x" })),
    );
    assert(!other.ok);
    assertEquals(other.error.problem, null);
  });
});
