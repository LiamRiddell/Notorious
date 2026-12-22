/**
 * @module
 * With the AI agent plugin off (ADR-0382), no model is ever called, no provider is asked for its
 * models and no key is read: asking the built-in agent, setting up, testing, trying, refreshing,
 * renaming or removing a provider, replacing its key, keeping a favorite model, setting an agent's
 * model and unlocking the keys' file are each refused by name before the core reaches the key store or the model source,
 * and nothing it answers, logs or snapshots holds a key. Outside agents over MCP (the `agents`
 * plugin, core) still work: a person adds one and it is listed. Turning the plugin on again
 * reaches the model with its kept key, so the refusal was the switch's.
 */
// Every plugin owns its commands and kinds in its own model entry, joined as the app joins them.
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { AGENT_KEY_MADE } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { NotFoundError } from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import type { ModelCall } from "../src/modelProvider.ts";
import type { DiscoverCall } from "../src/modelDiscover.ts";
import { type KeyOwner, MemoryKeyStore } from "../src/keyStore.ts";
import { setUpModel } from "./providerSetup.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import { withTurns } from "./turnsFromComplete.ts";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";

const SECRET = "sk-or-v1-SECRETKEY-0123456789";
const OPEN_ROUTER = {
  provider: "openrouter",
  model: "some/model",
  endpoint: "https://openrouter.ai/api/v1",
  key: SECRET,
};

/**
 * A key store in memory that counts every read of a key.
 */
class CountingKeyStore extends MemoryKeyStore {
  reads = 0;

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    this.reads++;
    return super.get(model, owner);
  }

  override has(model: string, owner?: KeyOwner): Promise<boolean> {
    this.reads++;
    return super.has(model, owner);
  }
}

/**
 * A core with the plugin on, a model added with its key, then the plugin turned off; the key
 * store's reads and the model source's calls counted from then on.
 */
async function withPluginOff(
  run: (
    core: AppCore,
    keys: CountingKeyStore,
    calls: ModelCall[],
    model: string,
    provider: string,
    discoveries: DiscoverCall[],
  ) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-ai-off-" }));
  const keys = new CountingKeyStore();
  // A model source that records every call and answers a reply; no real model is reached.
  const calls: ModelCall[] = [];
  const discoveries: DiscoverCall[] = [];
  const models: ModelSource = withTurns({
    available: true,
    complete: (call) => {
      calls.push(call);
      return Promise.resolve({ ok: true, text: "ready" });
    },
    discover: (call) => {
      discoveries.push(call);
      return Promise.resolve({ offered: true, models: ["some/model"], truncated: false });
    },
  });
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: root,
    keyStore: keys,
    models,
    pluginDefaults: "public",
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  try {
    // The person turns the plugin on, adds a model with its key, then turns the plugin off.
    await core.createVault("My vault", root);
    await core.runCommand("app.plugin.set", { name: "aiAgent", value: "on" });
    const model = await setUpModel(core, OPEN_ROUTER);
    await core.runCommand("app.plugin.set", { name: "aiAgent", value: "off" });
    const provider = (await core.snapshot()).providers[0]?.id ?? "";
    keys.reads = 0;
    discoveries.length = 0;
    await run(core, keys, calls, model, provider, discoveries);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("ai agent off: every model and agent command is refused by name, reading no key", async () => {
  await withPluginOff(async (core, keys, calls, model, provider, discoveries) => {
    const asked: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ["app.agent.run", { model, question: "Plan the week" }],
      ["app.agent.run.stop", {}],
      ["app.provider.test", { provider }],
      ["app.provider.refresh", { provider }],
      ["app.provider.try", { kind: "openrouter", address: OPEN_ROUTER.endpoint, key: SECRET }],
      ["app.provider.add", { kind: "openrouter", address: OPEN_ROUTER.endpoint, key: SECRET }],
      ["app.provider.rename", { provider, label: "Mine" }],
      ["app.provider.key.replace", { provider, key: SECRET }],
      ["app.model.favorite", { provider, model: "other/model" }],
      ["app.agent.model.set", { provider, model: "some/model" }],
      ["app.provider.remove", { provider }],
      ["app.keys.unlock", { passphrase: "a long passphrase" }],
    ];
    for (const [name, input] of asked) {
      const refused = await assertRejects(() => core.runCommand(name, input), NotFoundError);
      assertFalse(JSON.stringify(refused).includes("SECRETKEY"), `${name}: no key in the refusal`);
      assertFalse(refused.message.includes("SECRETKEY"), name);
    }
    assertEquals(calls, [], "no model was called");
    assertEquals(discoveries, [], "no provider was asked for its models");
    assertEquals(keys.reads, 0, "no key was read");
    // The key the person kept stays kept; nothing was removed while the plugin was off.
    assert(await keys.has(provider, "provider"), "the key is still kept");
    assertFalse(JSON.stringify(await core.snapshot()).includes("SECRETKEY"), "no key on the page");
  });
});

Deno.test("ai agent off: hostile names and inputs reach no model and no key either", async () => {
  await withPluginOff(async (core, keys, calls) => {
    for (const word of PROTOTYPE_WORDS) {
      await assertRejects(() => core.runCommand(word, { model: word }), NotFoundError);
      await assertRejects(
        () => core.runCommand("app.agent.run", { model: word, question: word }),
        NotFoundError,
      );
    }
    await assertRejects(() => core.runCommand("app.agent.run", "x".repeat(100_000)), NotFoundError);
    assertEquals(calls, []);
    assertEquals(keys.reads, 0);
  });
});

Deno.test("ai agent off: outside agents still work, and turning it on reaches the model again", async () => {
  await withPluginOff(async (core, keys, calls, _model, provider, discoveries) => {
    const made = await core.runCommand("vault.agent.create", {
      name: "Scout",
      permissions: { reach: "vault", write: false },
    });
    const read = check(AGENT_KEY_MADE, made);
    assert(read.ok, "an outside agent was added with its key");
    assertEquals(keys.reads, 0, "an agent's key is not a model key");
    assertEquals(calls, []);
    await core.runCommand("app.plugin.set", { name: "aiAgent", value: "on" });
    await core.runCommand("app.provider.test", { provider });
    assertEquals(discoveries.length, 1, "on again, the provider is reached");
    assertEquals(discoveries[0]?.key, SECRET);
  });
});
