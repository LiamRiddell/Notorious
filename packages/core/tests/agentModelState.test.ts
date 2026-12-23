/**
 * @module
 * The agent's model reference and the disabled state (ADR-0539 decisions 4 to 6, ADR-0547, agent chat
 * step 12c): choosing a model sets the agent's reference and the models used last, never a favorite;
 * an agent whose provider is gone, whose credential is gone or refused, or whose model the provider
 * no longer lists is turned off, derived on every read; the core refuses a send to it by code and
 * never picks another model, however obvious, so the reference is the same after every cause; a
 * model that vanished between the menu opening and the pick is refused and nothing changes; and the
 * lists the menu reads are names only and survive an unreachable provider.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { isNotoriousError } from "@notorious/validation/errors";
import type { Discovery } from "@notorious/ai-providers/discovery";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { disabledReason, UNREACHABLE_FOR_GOOD_MILLISECONDS } from "../src/agentStanding.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import type { ModelSource } from "../src/modelSourcePort.ts";
import type { ProviderView } from "@notorious/protocol/providers";
import { AI_AGENT_STAND_INS } from "./aiAgentStandIns.ts";
import { withTurns } from "./turnsFromComplete.ts";

const KEY = "sk-SECRETKEY-0123456789abcdef4f2c";
const ADDRESS = "https://a.example.com/v1";

/**
 * A model source whose discovery answers what a test sets, that records every ask the model gets.
 */
function rig() {
  const state: { discovery: Discovery; asked: number } = {
    discovery: { offered: true, models: ["m1", "m2"], truncated: false },
    asked: 0,
  };
  const source: ModelSource = withTurns({
    available: true,
    complete: () => {
      state.asked += 1;
      return Promise.resolve({ ok: true, text: "answered" });
    },
    discover: () => Promise.resolve(state.discovery),
  });
  return { state, source };
}

/**
 * A core with one provider set up and asked for its models, and the agent set to `m1`.
 */
async function withAgent(
  run: (
    core: AppCore,
    rigged: ReturnType<typeof rig>,
    provider: string,
    keys: MemoryKeyStore,
  ) => Promise<void>,
): Promise<void> {
  const rigged = rig();
  const keys = new MemoryKeyStore();
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-agent-model-" }));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: root,
    keyStore: keys,
    models: rigged.source,
    modelListFolder: `${root}/lists`,
    pluginCommands: [AI_AGENT_STAND_INS],
  }, () => newId());
  try {
    await core.runCommand("app.provider.add", { kind: "hosted", address: ADDRESS, key: KEY });
    const provider = (await core.snapshot()).providers[0]?.id ?? "";
    await core.runCommand("app.provider.refresh", { provider });
    await core.runCommand("app.agent.model.set", { provider, model: "m1" });
    await run(core, rigged, provider, keys);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

/**
 * The built-in agent as the snapshot lists it.
 */
async function board(core: AppCore) {
  const agent = (await core.snapshot()).agents.find((one) => one.id === "board");
  assert(agent !== undefined, "the built-in agent is listed");
  return agent;
}

const ASK = { question: "Hello?", board: null, ids: [] };

Deno.test("agent model: choosing sets the reference and the recents and makes no favorite", async () => {
  await withAgent(async (core, _rig, provider) => {
    const agent = await board(core);
    assertEquals(agent.model, { provider, model: "m1" });
    assertEquals(agent.disabled, undefined);
    const snapshot = await core.snapshot();
    assertEquals(snapshot.modelRecents, [{ provider, model: "m1" }]);
    assertEquals(snapshot.modelFavorites, [], "choosing is not starring");
    await core.runCommand("app.agent.model.set", { provider, model: "m2" });
    assertEquals(
      (await core.snapshot()).modelRecents.map((one) => one.model),
      ["m2", "m1"],
      "newest first, each once",
    );
    await core.runCommand("app.agent.model.set", { provider, model: "m1" });
    assertEquals((await core.snapshot()).modelRecents.map((one) => one.model), ["m1", "m2"]);
  });
});

Deno.test("agent model: no more than eight recents, and favorites are not limited by what is chosen", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = {
      offered: true,
      models: Array.from({ length: 60 }, (_, index) => `m${index}`),
      truncated: false,
    };
    await core.runCommand("app.provider.refresh", { provider });
    for (let index = 0; index < 60; index++) {
      await core.runCommand("app.agent.model.set", { provider, model: `m${index}` });
    }
    const snapshot = await core.snapshot();
    assertEquals(snapshot.modelRecents.length, 8);
    assertEquals(snapshot.modelRecents[0]?.model, "m59");
    assertEquals(snapshot.modelFavorites.length, 0);
  });
});

Deno.test("agent model: a model the provider stopped listing is refused at the pick, and nothing changes", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = { offered: true, models: ["m2"], truncated: false };
    await core.runCommand("app.provider.refresh", { provider });
    const before = await core.snapshot();
    const refused = await assertRejects(() =>
      core.runCommand("app.agent.model.set", { provider, model: "m3" })
    );
    assert(isNotoriousError(refused, "model.not-listed"));
    const after = await core.snapshot();
    assertEquals(after.modelRecents, before.modelRecents);
    assertEquals(after.agents, before.agents);
  });
});

Deno.test("agent model: a list cut at the most kept takes a model it does not name", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = { offered: true, models: ["m1"], truncated: true };
    await core.runCommand("app.provider.refresh", { provider });
    await core.runCommand("app.agent.model.set", { provider, model: "past-the-cut" });
    const agent = await board(core);
    assertEquals(agent.model?.model, "past-the-cut");
    assertEquals(agent.disabled, undefined, "a cut list proves nothing, so it never disables");
  });
});

Deno.test("agent disabled: a model the provider no longer lists turns the agent off and the reference stays", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = { offered: true, models: ["m2", "m3"], truncated: false };
    await core.runCommand("app.provider.refresh", { provider });
    const agent = await board(core);
    assertEquals(agent.disabled, { code: "model.not-listed" });
    assertEquals(agent.model, { provider, model: "m1" }, "never switched, however obvious");
    // The refusal is by code in the core, whatever route asked, and the model is never called.
    const refused = await assertRejects(() => core.askAgent(ASK));
    assert(isNotoriousError(refused, "agent.disabled"));
    const viaCommand = await assertRejects(() =>
      core.runCommand("app.agent.run", { question: "Hello?" })
    );
    assert(isNotoriousError(viaCommand, "agent.disabled"));
    assertEquals(rigged.state.asked, 0);
    assertEquals((await board(core)).model, { provider, model: "m1" });
  });
});

Deno.test("agent disabled: a refused key turns it off, and a key replaced and a list read turn it on at once", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = { offered: false, reason: "key-refused" };
    await core.runCommand("app.provider.refresh", { provider });
    assertEquals((await board(core)).disabled, { code: "provider.credential-refused" });
    assert(isNotoriousError(await assertRejects(() => core.askAgent(ASK)), "agent.disabled"));
    rigged.state.discovery = { offered: true, models: ["m1"], truncated: false };
    await core.runCommand("app.provider.refresh", { provider });
    assertEquals((await board(core)).disabled, undefined);
    assertEquals((await core.askAgent(ASK)).ok, true);
    assertEquals(rigged.state.asked, 1);
  });
});

Deno.test("agent disabled: a credential removed from the store turns it off, with no word of the key", async () => {
  await withAgent(async (core, rigged, provider, keys) => {
    await keys.remove(provider, "provider");
    await core.runCommand("app.provider.refresh", { provider }).catch((error) => {
      assert(isNotoriousError(error, "provider.credential-missing"));
    });
    const agent = await board(core);
    assertEquals(agent.disabled, { code: "provider.credential-missing" });
    const refused = await assertRejects(() => core.askAgent(ASK), Error);
    assertFalse(
      JSON.stringify(refused).includes("SECRETKEY") || refused.message.includes("SECRETKEY"),
    );
    assertEquals(rigged.state.asked, 0);
  });
});

Deno.test("agent disabled: a removed provider leaves the reference, turns the agent off and takes its favorites and recents", async () => {
  await withAgent(async (core, _rig, provider) => {
    await core.runCommand("app.model.favorite", { provider, model: "m1" });
    await core.runCommand("app.provider.remove", { provider });
    const snapshot = await core.snapshot();
    const agent = snapshot.agents.find((one) => one.id === "board");
    assertEquals(agent?.model, { provider, model: "m1" });
    assertEquals(agent?.disabled, { code: "provider.not-found" });
    assertEquals(snapshot.modelFavorites, []);
    assertEquals(snapshot.modelRecents, []);
    assert(isNotoriousError(await assertRejects(() => core.askAgent(ASK)), "agent.disabled"));
  });
});

Deno.test("agent disabled: an agent set again to a model that is there is on at once and nothing else changes", async () => {
  await withAgent(async (core, rigged, provider) => {
    await core.runCommand("app.model.favorite", { provider, model: "m2", name: "Mine" });
    rigged.state.discovery = { offered: true, models: ["m2"], truncated: false };
    await core.runCommand("app.provider.refresh", { provider });
    assert((await board(core)).disabled !== undefined);
    await core.runCommand("app.agent.model.set", { provider, model: "m2" });
    assertEquals((await board(core)).disabled, undefined);
    assertEquals((await core.snapshot()).modelFavorites, [{ provider, model: "m2", name: "Mine" }]);
  });
});

Deno.test("agent disabled: a caller that names a model that is not the agent's is refused, never run on another", async () => {
  await withAgent(async (core, rigged, provider) => {
    await core.runCommand("app.model.favorite", { provider, model: "m2" });
    const other = (await core.snapshot()).models.find((one) => one.model === "m2")?.id ?? "";
    const refused = await assertRejects(() => core.askAgent({ ...ASK, model: other }), Error);
    assertEquals(refused.message, "That model is not added.");
    assertEquals(rigged.state.asked, 0);
    assertEquals((await board(core)).model?.model, "m1");
  });
});

Deno.test("agent model: a send names no model and runs on the agent's", async () => {
  await withAgent(async (core, rigged) => {
    const answer = await core.askAgent(ASK);
    assertEquals(answer.ok, true);
    assertEquals(rigged.state.asked, 1);
    // An agent that is not there is refused by name.
    await assertRejects(() => core.askAgent({ ...ASK, agent: "nobody" }));
  });
});

Deno.test("provider models: the lists are names only, and an unreachable provider keeps its last good list", async () => {
  await withAgent(async (core, rigged, provider) => {
    const answer = await core.runCommand("app.provider.models", {});
    assert("lists" in answer);
    assertEquals(answer.lists.map((list) => [list.provider, list.models, list.cut]), [[
      provider,
      ["m1", "m2"],
      false,
    ]]);
    assertFalse(JSON.stringify(answer).includes("SECRETKEY"));
    assertFalse(JSON.stringify(answer).includes("example.com"));
    rigged.state.discovery = { offered: false, reason: "unreachable" };
    await core.runCommand("app.provider.refresh", { provider });
    const kept = await core.runCommand("app.provider.models", { provider });
    assert("lists" in kept);
    assertEquals(kept.lists[0]?.models, ["m1", "m2"]);
    const status = (await core.snapshot()).providers[0]?.status;
    assertEquals(status, "unreachable");
    assertEquals((await board(core)).disabled, undefined, "a short outage never disables");
  });
});

Deno.test("provider models: five hundred models from one provider come back whole and cut lists say so", async () => {
  await withAgent(async (core, rigged, provider) => {
    rigged.state.discovery = {
      offered: true,
      models: Array.from({ length: 500 }, (_, index) => `model-${index}`),
      truncated: true,
    };
    await core.runCommand("app.provider.refresh", { provider });
    const answer = await core.runCommand("app.provider.models", { provider });
    assert("lists" in answer);
    assertEquals(answer.lists[0]?.models.length, 500);
    assertEquals(answer.lists[0]?.cut, true);
  });
});

Deno.test("provider models: hostile input is refused by name and an unknown provider is not found", async () => {
  await withAgent(async (core) => {
    for (const word of PROTOTYPE_WORDS) {
      await assertRejects(() => core.runCommand("app.provider.models", { provider: word }));
    }
    await assertRejects(() => core.runCommand("app.provider.models", { refresh: "yes" }));
    await assertRejects(() => core.runCommand("app.provider.models", { extra: true }));
    const missing = await assertRejects(() =>
      core.runCommand("app.provider.models", { provider: "01JABCDEFGHJKMNPQRSTVWXYZ0" })
    );
    assert(isNotoriousError(missing, "provider.not-found"));
  });
});

Deno.test("agent model: setting an agent that is not there, or a prototype name, is refused and changes nothing", async () => {
  await withAgent(async (core, _rig, provider) => {
    const before = await core.snapshot();
    await assertRejects(() =>
      core.runCommand("app.agent.model.set", { agent: "nobody", provider, model: "m1" })
    );
    for (const word of PROTOTYPE_WORDS) {
      await assertRejects(() => core.runCommand("app.agent.model.set", { provider, model: word }));
      await assertRejects(() =>
        core.runCommand("app.agent.model.set", { provider: word, model: "m1" })
      );
    }
    assertEquals((await core.snapshot()).agents, before.agents);
  });
});

/**
 * A provider as the snapshot lists it, for the pure rule.
 */
function view(patch: Partial<ProviderView> = {}): ProviderView {
  return {
    id: "01JABCDEFGHJKMNPQRSTVWXYZ0",
    kind: "hosted",
    address: ADDRESS,
    keyed: true,
    status: "reachable",
    ...patch,
  };
}

const MODEL = { provider: "01JABCDEFGHJKMNPQRSTVWXYZ0", model: "m1" };
const NOW = 1_800_000_000_000;

Deno.test("standing: a provider unreachable for over three days with a list kept turns the agent off, with the days", () => {
  const list = (age: number) =>
    new Map([[MODEL.provider, { read: NOW - age, cut: false, models: ["m1"] }]]);
  const day = 24 * 60 * 60 * 1000;
  const off = disabledReason(MODEL, [view({ status: "unreachable" })], list(4 * day + 5), NOW);
  assertEquals(off, { code: "provider.unreachable-for-good", days: 4 });
  const edge = UNREACHABLE_FOR_GOOD_MILLISECONDS;
  assertEquals(disabledReason(MODEL, [view({ status: "unreachable" })], list(edge), NOW), null);
  assertEquals(
    disabledReason(MODEL, [view({ status: "unreachable" })], list(edge + 1), NOW)?.code,
    "provider.unreachable-for-good",
  );
  // A provider that answers, however old the list, and one never asked are on.
  assertEquals(disabledReason(MODEL, [view()], list(30 * day), NOW), null);
  assertEquals(disabledReason(MODEL, [view({ status: "unreachable" })], new Map(), NOW), null);
});

Deno.test("standing: a key the provider refused is its own reason, never reported as gone", () => {
  const refused = disabledReason(
    MODEL,
    [view({ status: "key-refused", keyed: true })],
    new Map(),
    NOW,
  );
  assertEquals(refused, { code: "provider.credential-refused" });
  // Refused and not kept at all: the missing key is the plainer truth only when nothing refused it.
  assertEquals(
    disabledReason(MODEL, [view({ keyed: false })], new Map(), NOW)?.code,
    "provider.credential-missing",
  );
});

Deno.test("standing: no model is not a fault, a key that is needed and missing is, and a keyless provider is on without one", () => {
  const none = new Map();
  assertEquals(disabledReason(null, [view()], none, NOW), null);
  assertEquals(
    disabledReason(MODEL, [view({ keyed: false })], none, NOW)?.code,
    "provider.credential-missing",
  );
  const local = view({ kind: "ollama", keyed: false, address: "http://127.0.0.1:11434/v1" });
  assertEquals(disabledReason(MODEL, [local], none, NOW), null);
  assertEquals(disabledReason(MODEL, [], none, NOW)?.code, "provider.not-found");
  // A look-alike provider id is another provider.
  assertEquals(
    disabledReason({ ...MODEL, provider: "01JABCDEFGHJKMNPQRSTVWXYZ1" }, [view()], none, NOW)?.code,
    "provider.not-found",
  );
});
