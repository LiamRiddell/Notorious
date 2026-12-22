/**
 * @module
 * What Settings, Agents sends for each of its actions now that a model is a favorite under a provider
 * (ADR-0539, ADR-0546): Add model sets up the provider and keeps the model, one that already exists is
 * used as it is, Remove takes the provider and its key only with its last model, Test and Try ask the
 * provider and say one fixed sentence, and a model the page does not list is refused by name without
 * a command. The key goes once, in the one command that takes it, and in no sentence the page says.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import type { AgentModelView } from "@notorious/protocol";
import type { ProviderTest, ProviderView } from "@notorious/protocol/providers";
import {
  type AppCommandPort,
  type AppSnapshot,
  BridgeError,
  PageCommandError,
  useAppStore,
} from "@notorious/app/plugin";
import { modelActions, providerOfModel, providerTestText } from "../src/modelsSection.tsx";

const KEY = "sk-or-v1-SECRETKEY-0123456789";
const FIRST = "01JB8Q00000000000000000PV1";
const SECOND = "01JB8Q00000000000000000PV2";

/**
 * A provider as the snapshot lists it.
 */
function provider(id: string, kind: string, address: string): ProviderView {
  return { id, kind, address, keyed: kind !== "local", status: "unchecked" };
}

/**
 * A listed model under a provider.
 */
function model(id: string, kind: string, address: string, name: string): AgentModelView {
  return { id, provider: kind, model: name, endpoint: address, keyed: true };
}

/**
 * What the page last read from the core, with `providers` and `models`.
 */
function show(providers: readonly ProviderView[], models: readonly AgentModelView[]): void {
  const app: AppSnapshot = {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
    preferences: { launch: "last", theme: "system" },
    agentEndpoint: null,
    version: "0.35.0",
    providers: [...providers],
    models: [...models],
  };
  useAppStore.getState().setApp(app);
}

/**
 * A port that records each command, answers `tests` to the asks and refuses with `failures`.
 */
function port(tests: ProviderTest = { ok: true, status: "reachable", models: 3, cut: false }) {
  const sent: Array<{ command: string; input: Readonly<Record<string, unknown>> }> = [];
  const failures = new Map<string, unknown>();
  const commands: AppCommandPort = {
    run: (command, input) => {
      sent.push({ command, input });
      return failures.has(command) ? Promise.reject(failures.get(command)) : Promise.resolve();
    },
    ask: (command, input, answer) => {
      sent.push({ command, input });
      const read = check(answer, { test: tests });
      return read.ok ? Promise.resolve(read.value) : Promise.reject(new PageCommandError(command));
    },
  };
  return { commands, sent, failures };
}

const ROUTER = provider(FIRST, "openrouter", "https://openrouter.ai/api/v1");
const LOCAL = provider(SECOND, "ollama", "http://127.0.0.1:11434/v1");

Deno.test("add model: sets up the provider with the key once, then keeps the model as a favorite", async () => {
  show([], []);
  const { commands, sent } = port();
  // The core answers the setup with the app, which the page then reads: stand that in.
  const run = commands.run;
  commands.run = async (command, input) => {
    await run(command, input);
    if (command === "app.provider.add") show([ROUTER], []);
  };
  await modelActions(commands).addModel({
    provider: "openrouter",
    model: "some/model",
    endpoint: "https://openrouter.ai/api/v1",
    key: KEY,
  });
  assertEquals(sent.map((one) => one.command), ["app.provider.add", "app.model.favorite"]);
  assertEquals(sent[0]?.input, {
    kind: "openrouter",
    address: "https://openrouter.ai/api/v1",
    key: KEY,
  });
  assertEquals(sent[1]?.input, { provider: FIRST, model: "some/model" });
  assertFalse(JSON.stringify(sent[1]).includes("SECRETKEY"), "the key goes in one command only");
});

Deno.test("add model: a provider that is already set up is used as it is, and its key is not sent again", async () => {
  show([ROUTER], []);
  const { commands, sent } = port();
  await modelActions(commands).addModel({
    provider: "openrouter",
    model: "other/model",
    endpoint: "https://openrouter.ai/api/v1/",
    key: KEY,
  });
  assertEquals(sent.map((one) => one.command), ["app.model.favorite"]);
  // A refusal that the provider exists, from a second window that set it up first, is the same.
  show([], []);
  const racing = port();
  racing.failures.set("app.provider.add", new BridgeError("exists", "provider.exists"));
  const run = racing.commands.run;
  racing.commands.run = async (command, input) => {
    try {
      await run(command, input);
    } finally {
      if (command === "app.provider.add") show([ROUTER], []);
    }
  };
  await modelActions(racing.commands).addModel({
    provider: "openrouter",
    model: "m",
    endpoint: "https://openrouter.ai/api/v1",
    key: KEY,
  });
  assertEquals(racing.sent.map((one) => one.command), ["app.provider.add", "app.model.favorite"]);
});

Deno.test("add model: any other refusal reaches the form, and no model is kept", async () => {
  show([], []);
  const { commands, sent, failures } = port();
  failures.set("app.provider.add", new PageCommandError("refused"));
  await assertRejects(
    () =>
      modelActions(commands).addModel({
        provider: "hosted",
        model: "m",
        endpoint: "https://a.example.com/v1",
        key: KEY,
      }),
    PageCommandError,
  );
  assertEquals(sent.map((one) => one.command), ["app.provider.add"]);
});

Deno.test("remove model: the provider and its key go with its last model, and stay while another is listed", async () => {
  const one = model("01JB8Q00000000000000000MD1", "openrouter", ROUTER.address, "a");
  const two = model("01JB8Q00000000000000000MD2", "openrouter", ROUTER.address, "b");
  show([ROUTER], [one, two]);
  const first = port();
  await modelActions(first.commands).removeModel(one.id);
  assertEquals(first.sent, [{
    command: "app.model.favorite",
    input: { provider: FIRST, model: "a", favorite: false },
  }]);
  show([ROUTER], [one]);
  const last = port();
  await modelActions(last.commands).removeModel(one.id);
  assertEquals(last.sent.map((sent) => sent.command), [
    "app.model.favorite",
    "app.provider.remove",
  ]);
  assertEquals(last.sent[1]?.input, { provider: FIRST });
});

Deno.test("a model the page does not list, or one of a provider it does not know, is refused by name and runs nothing", async () => {
  show([ROUTER], [model("01JB8Q00000000000000000MD1", "openrouter", ROUTER.address, "a")]);
  const { commands, sent } = port();
  const actions = modelActions(commands);
  const unknown = ["01JB8Q00000000000000000MD9", ...PROTOTYPE_WORDS];
  for (const id of unknown) {
    await assertRejects(() => actions.removeModel(id), PageCommandError);
    await assertRejects(
      () => actions.testModel?.(id) ?? Promise.reject(new PageCommandError("x")),
      PageCommandError,
    );
    await assertRejects(
      () => actions.setDefaultModel?.(id) ?? Promise.reject(new PageCommandError("x")),
      PageCommandError,
    );
    await assertRejects(
      () => actions.renameModel?.(id, "x") ?? Promise.reject(new PageCommandError("x")),
      PageCommandError,
    );
  }
  // A model whose provider the page does not list (another window removed it).
  show([], [model("01JB8Q00000000000000000MD1", "openrouter", ROUTER.address, "a")]);
  await assertRejects(() => actions.removeModel("01JB8Q00000000000000000MD1"), PageCommandError);
  assertEquals(sent, []);
});

Deno.test("make default and rename: the agent's model and the favorite's name, by provider and model", async () => {
  const listed = model("01JB8Q00000000000000000MD1", "ollama", LOCAL.address, "llama3.2:3b");
  show([LOCAL], [listed]);
  const { commands, sent } = port();
  const actions = modelActions(commands);
  await actions.setDefaultModel?.(listed.id);
  await actions.renameModel?.(listed.id, "Fast");
  await actions.renameModel?.(listed.id, undefined);
  assertEquals(sent, [
    { command: "app.agent.model.set", input: { provider: SECOND, model: "llama3.2:3b" } },
    {
      command: "app.model.favorite",
      input: { provider: SECOND, model: "llama3.2:3b", name: "Fast" },
    },
    { command: "app.model.favorite", input: { provider: SECOND, model: "llama3.2:3b" } },
  ]);
});

Deno.test("test and try: ask the provider, and say one fixed sentence with a count and no word a server sent", async () => {
  const listed = model("01JB8Q00000000000000000MD1", "ollama", LOCAL.address, "llama3.2:3b");
  show([LOCAL], [listed]);
  const { commands, sent } = port();
  const actions = modelActions(commands);
  const tested = await actions.testModel?.(listed.id);
  assertEquals(tested?.ok, true);
  assert(tested?.text.includes("3 models"), tested?.text);
  assertEquals(sent[0], { command: "app.provider.test", input: { provider: SECOND } });
  const tried = await actions.tryModel?.({
    provider: "openrouter",
    model: "m",
    endpoint: "https://openrouter.ai/api/v1",
    key: KEY,
  });
  assertEquals(tried?.ok, true);
  assertEquals(sent[1], {
    command: "app.provider.try",
    input: { kind: "openrouter", address: "https://openrouter.ai/api/v1", key: KEY },
  });
  assertFalse(JSON.stringify(tried).includes("SECRETKEY"));
});

Deno.test("provider test text: each status reads as its own calm sentence", () => {
  const reachable = providerTestText({ ok: true, status: "reachable", models: 1, cut: false });
  assertEquals(reachable.ok, true);
  assert(reachable.text.includes("1 model"));
  const said = new Set<string>();
  for (
    const status of [
      "unreachable",
      "key-refused",
      "not-offered",
      "not-protocol",
      "unchecked",
    ] as const
  ) {
    const text = providerTestText({ ok: false, status, models: 0, cut: false });
    assertEquals(text.ok, false);
    assert(text.text.length > 10 && text.text.length < 100, text.text);
    said.add(text.text);
  }
  assertEquals(said.size, 5, "no two reasons read the same");
});

Deno.test("provider of a model: the one of its kind at its address, however the address is spelled", () => {
  const listed = model(
    "01JB8Q00000000000000000MD1",
    "openrouter",
    "https://openrouter.ai/api/v1/",
    "a",
  );
  assertEquals(providerOfModel(listed, [ROUTER, LOCAL])?.id, FIRST);
  assertEquals(providerOfModel({ ...listed, provider: "hosted" }, [ROUTER, LOCAL]), undefined);
  assertEquals(providerOfModel(listed, []), undefined);
});
