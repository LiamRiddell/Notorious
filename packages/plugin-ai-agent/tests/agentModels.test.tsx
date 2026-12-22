/**
 * @module
 * Models in Settings, Agents (#926, #1440, ADR-0207): the Add model form's input and checks (the
 * provider list starting with OpenRouter, a look-alike OpenRouter host, credentials in an
 * address, an oversized key), how a row reads (the name the person gave it, the provider, the
 * ends of a key or the address, never the key), the default model, rename, the More menu, the
 * list and the dialog in both themes, and the board store's agents flag, which follows the first
 * model added and the last one removed. The page never holds a key beyond the form, and what the
 * list draws has no place for one. The words say "agent" and "model"; the provider list alone
 * names a provider, and nothing says "AI".
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  type AgentModelView,
  MAX_MODEL_KEY,
  MAX_MODEL_LABEL,
  MODEL_PROVIDER_KINDS,
  type ModelProviderKind,
  modelProviderKind,
} from "@notorious/protocol";
import {
  AddModelDialog,
  AgentModels,
  keyStoreLine,
  renameInput,
  rowMenuEntries,
} from "../src/agentModels.tsx";
import { fillAddress, firstKind, formInput, formProblem, kitField } from "../src/addModelForm.tsx";
import {
  addRefusal,
  type AppCommandPort,
  type AppSnapshot,
  modelRowText,
  providerLabel,
  refusalLine,
  useAppStore,
  useBoardStore,
} from "@notorious/app/plugin";
import { ModelsSection } from "../src/modelsSection.tsx";

const SECRET = "sk-or-v1-SECRETKEY-0123456789";
const MODEL: AgentModelView = {
  id: "01JB8Q00000000000000000MD1",
  provider: "hosted",
  model: "model-1",
  endpoint: "https://models.example.com/v1",
  keyed: true,
};
const ROUTED: AgentModelView = {
  id: "01JB8Q00000000000000000MD2",
  provider: "openrouter",
  model: "some/model",
  endpoint: "https://openrouter.ai/api/v1",
  keyed: true,
  keyStart: "sk-or-",
  keyEnd: "6789",
};
const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system" },
  agentEndpoint: null,
  version: "0.3.0",
};
/**
 * Settings' commands where nothing answers: each waits, and nothing is guessed in its place.
 */
const IDLE: AppCommandPort = {
  run: () => new Promise<never>(() => {}),
  ask: () => new Promise<never>(() => {}),
};

/**
 * The list's two required actions, which a drawing never calls.
 */
const ACTIONS = {
  addModel: () => Promise.resolve(),
  removeModel: () => Promise.resolve(),
};

/**
 * The provider kind with `id`, which the list holds.
 */
function kind(id: string): ModelProviderKind {
  const found = modelProviderKind(id);
  assert(found !== undefined, id);
  return found;
}

Deno.test("provider list: OpenRouter first, the services with an address of their own, then the others and the local servers", () => {
  assertEquals(firstKind().id, "openrouter");
  assertEquals(
    MODEL_PROVIDER_KINDS.map((row) => providerLabel(row.id)),
    [
      "OpenRouter",
      "OpenAI",
      "Anthropic",
      "Any OpenAI-compatible service",
      "Ollama",
      "LM Studio",
      "A model on this computer",
    ],
  );
  for (const id of ["openrouter", "openai", "anthropic"]) {
    assertEquals(kitField(kind(id)), "key", `${id}: its address is filled in`);
  }
  for (const id of ["hosted", "ollama", "lmstudio", "local"]) {
    assertEquals(kitField(kind(id)), "address", id);
  }
});

Deno.test("formInput: OpenRouter's own address and the typed key, each trimmed", () => {
  assertEquals(formInput(kind("openrouter"), ` ${SECRET}\n`, " some/model ", "ignored"), {
    provider: "openrouter",
    model: "some/model",
    endpoint: "https://openrouter.ai/api/v1",
    key: SECRET,
  });
  assertEquals(formInput(kind("hosted"), " https://a.example.com/v1 ", "m", " k1\n"), {
    provider: "hosted",
    model: "m",
    endpoint: "https://a.example.com/v1",
    key: "k1",
  });
  const local = formInput(kind("local"), "http://127.0.0.1:11434/v1", "m", "  \n");
  assertEquals("key" in local, false, "an empty key is no key");
});

Deno.test("formProblem: a model first, then the address, the key, and what the core refuses", () => {
  const openRouter = kind("openrouter");
  assertEquals(formProblem(openRouter, formInput(openRouter, SECRET, "", ""))?.field, "model");
  assertEquals(formProblem(openRouter, formInput(openRouter, "", "m", ""))?.field, "kit");
  assertEquals(formProblem(openRouter, formInput(openRouter, SECRET, "m", "")), null);
  const hosted = kind("hosted");
  assertEquals(formProblem(hosted, formInput(hosted, "", "m", "k"))?.field, "kit");
  assertEquals(
    formProblem(hosted, formInput(hosted, "https://a.example.com", "m", ""))?.field,
    "key",
  );
  const plain = formProblem(hosted, formInput(hosted, "http://a.example.com", "m", SECRET));
  assert(plain !== null && plain.field === "kit" && plain.text.includes("https"));
  assertFalse(plain.text.includes("SECRETKEY"));
  const local = kind("local");
  assertEquals(formProblem(local, formInput(local, "http://127.0.0.1:11434/v1", "m", "")), null);
});

Deno.test("formProblem: hostile keys and addresses are refused on their field, never repeated", () => {
  const hosted = kind("hosted");
  const cases: [string, string, string][] = [
    ["https://user:pass@models.example.com/v1", SECRET, "kit"],
    ["https://models.example.com/v1?key=abc", SECRET, "kit"],
    ["https://models.example.com/v1", "x".repeat(MAX_MODEL_KEY + 1), "key"],
    ["https://models.example.com/v1", "has space", "key"],
    ["https://models.example.com/v1", "ab\u200Bc", "key"],
    ["https://models.example.com/v1", "\u0430bc", "key"],
    ["javascript:alert(1)", SECRET, "kit"],
  ];
  for (const [address, key, field] of cases) {
    const problem = formProblem(hosted, formInput(hosted, address, "m", key));
    assert(problem !== null, address);
    assertEquals(problem.field, field, `${address} ${key.slice(0, 10)}`);
    assertFalse(problem.text.includes("SECRETKEY"));
  }
});

Deno.test("formProblem: OpenRouter's address cannot be swapped for a look-alike", () => {
  const openRouter = kind("openrouter");
  for (
    const address of [
      "https://openrouter.ai.evil.example/api/v1",
      "https://\u043Epenrouter.ai/api/v1",
      "https://openrouter.ai/api/v1/",
    ]
  ) {
    // The form never takes an address for it, so a look-alike can only come from elsewhere.
    const input = { ...formInput(openRouter, SECRET, "m", ""), endpoint: address };
    const problem = formProblem(openRouter, input);
    assert(problem !== null && problem.field === "kit", address);
    assertFalse(problem.text.includes("SECRETKEY"));
  }
});

Deno.test("fillAddress: a model on this computer starts on its usual address, others on none", () => {
  const field = { value: "" };
  fillAddress(field, kind("local"));
  assertEquals(field.value, "http://127.0.0.1:11434/v1");
  fillAddress(field, kind("hosted"));
  assertEquals(field.value, "", "another provider's usual address is emptied");
  field.value = "https://models.example.com/v1";
  fillAddress(field, kind("local"));
  assertEquals(field.value, "https://models.example.com/v1", "what the person typed stays");
});

Deno.test("modelRowText: the key's ends for OpenRouter, the address for the others, never a key", () => {
  assertEquals(modelRowText(ROUTED), {
    title: "some/model",
    provider: "OpenRouter",
    keyStart: "sk-or-",
    keyEnd: "6789",
  });
  assertEquals(modelRowText(MODEL), {
    title: "model-1",
    provider: "Any OpenAI-compatible service",
    address: "https://models.example.com/v1",
  });
  const renamed = modelRowText({ ...ROUTED, name: "Research" });
  assertEquals(renamed.title, "Research");
  assertEquals(renamed.provider, "OpenRouter · some/model", "the provider's name stays in view");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(modelRowText({ ...MODEL, provider: word }).provider, "Model", word);
  }
});

Deno.test("renameInput: a name of the person's own, the provider's name, or an honest refusal", () => {
  assertEquals(renameInput(MODEL, " Research "), { ok: true, name: "Research" });
  assertEquals(renameInput(MODEL, "model-1"), { ok: true, name: undefined });
  assertEquals(renameInput(MODEL, ""), { ok: true, name: undefined });
  assertEquals(renameInput(MODEL, "<script>alert(1)</script>").ok, true, "text, drawn as text");
  assertEquals(renameInput(MODEL, "x".repeat(MAX_MODEL_LABEL + 1)).ok, false);
  assertEquals(renameInput(MODEL, "a\u202Eb").ok, false);
  assertEquals(renameInput(MODEL, "a\u200Bb").ok, false);
  for (const edge of TEXT_EDGES) {
    const read = renameInput(MODEL, edge);
    if (!read.ok) assert(read.reason.length > 0 && read.reason.length <= 200);
  }
});

Deno.test("rowMenuEntries: Make default, Rename, then Remove set apart", () => {
  const ran: string[] = [];
  const entries = rowMenuEntries(false, {
    makeDefault: () => ran.push("default"),
    rename: () => ran.push("rename"),
    remove: () => ran.push("remove"),
  });
  assertEquals(entries.map((entry) => entry.label), ["Make default", "Rename", "", "Remove"]);
  assertEquals(entries.at(-1)?.danger, true);
  for (const entry of entries) entry.run?.();
  assertEquals(ran, ["default", "rename", "remove"]);
  const onDefault = rowMenuEntries(true, { makeDefault: () => {}, remove: () => {} });
  assertEquals(onDefault[0]?.disabled, true, "the default is already the default");
  assertEquals(rowMenuEntries(false, { remove: () => {} }).map((entry) => entry.label), [
    "Remove",
  ]);
});

Deno.test("refusals: the core's reason cut to a line, or a plain sentence", () => {
  assertEquals(
    addRefusal(new Error("That model is already added.")),
    "That model is already added.",
  );
  assertEquals(addRefusal("odd"), "Notorious could not add the model.");
  assertEquals(addRefusal(new Error("  ")), "Notorious could not add the model.");
  assertEquals(addRefusal(new Error("x".repeat(500))).length, 200);
  for (const edge of TEXT_EDGES) assert(refusalLine(new Error(edge), "x").length <= 200);
});

Deno.test("models: the rows and the dialog render in both themes, naming only the provider", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <AgentModels
          models={[ROUTED, MODEL]}
          defaultModel={MODEL.id}
          addModel={ACTIONS.addModel}
          removeModel={ACTIONS.removeModel}
        />
        <AddModelDialog onClose={() => {}} onAdd={() => Promise.resolve()} />
      </div>,
    );
    for (const text of ["some/model", "model-1", "OpenRouter", "Add model", "Default"]) {
      assertStringIncludes(html, text);
    }
    assertStringIncludes(html, "models.example.com", "the compatible service's address");
    assertStringIncludes(html, "6789", "the key's last four");
    assertStringIncludes(html, 'type="password"', "the key field never shows the key");
    const words = html.replace(/<[^>]*>/g, " ");
    assertFalse(/\bAI\b/.test(words), "the interface never says AI");
    for (const vendor of ["Anthropic", "Google", "Claude", "Ollama", "Mistral"]) {
      assertFalse(words.includes(vendor), vendor);
    }
    // OpenAI is said only as the request shape a compatible service speaks.
    assertFalse(words.replaceAll("OpenAI-compatible", "").includes("OpenAI"));
    assertFalse(html.includes("SECRETKEY"));
  }
});

Deno.test("models: the default carries the badge, an older core's first model is the default", () => {
  const badged = (html: string) => html.split('data-default="true"').length - 1;
  const chosen = renderToStaticMarkup(
    <AgentModels
      models={[ROUTED, MODEL]}
      defaultModel={MODEL.id}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertEquals(badged(chosen), 1);
  assert(chosen.indexOf("data-default") > chosen.indexOf("some/model"), "on the second row");
  const older = renderToStaticMarkup(
    <AgentModels
      models={[ROUTED, MODEL]}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertEquals(badged(older), 1);
  assert(older.indexOf("data-default") < older.indexOf("model-1"), "on the first row");
});

Deno.test("models: a core that says no model is chosen yet badges no row, so Default is never claimed for a model the agent does not use", () => {
  const html = renderToStaticMarkup(
    <AgentModels
      models={[ROUTED, MODEL]}
      defaultModel={null}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertEquals(html.split('data-default="true"').length - 1, 0);
  assertFalse(html.includes(">Default<"));
});

Deno.test("models: the list has an empty line, and Add model stops at the most", () => {
  const empty = renderToStaticMarkup(
    <AgentModels models={[]} addModel={ACTIONS.addModel} removeModel={ACTIONS.removeModel} />,
  );
  assertStringIncludes(empty, "No model yet");
  const many = Array.from({ length: 20 }, (_, index): AgentModelView => ({
    ...MODEL,
    id: `01JB8Q0000000000000000MD${String(index).padStart(2, "0")}`,
    model: `m${index}`,
  }));
  const full = renderToStaticMarkup(
    <AgentModels models={many} addModel={ACTIONS.addModel} removeModel={ACTIONS.removeModel} />,
  );
  assertStringIncludes(full, "disabled");
});

Deno.test("models: a model whose name is markup is drawn as text", () => {
  const html = renderToStaticMarkup(
    <AgentModels
      models={[{ ...MODEL, model: "<script>alert(1)</script>", name: "<img src=x onerror=1>" }]}
      addModel={ACTIONS.addModel}
      removeModel={ACTIONS.removeModel}
    />,
  );
  assertFalse(html.includes("<script>alert"));
  assertFalse(html.includes("<img src=x"));
});

Deno.test("settings: the models section shows the models and Add model, with no key in the page", () => {
  const html = renderToStaticMarkup(
    <ModelsSection
      app={{ ...APP, models: [ROUTED, MODEL], defaultModel: ROUTED.id }}
      commands={IDLE}
    />,
  );
  assertStringIncludes(html, "model-1");
  assertStringIncludes(html, "Add model");
  assertStringIncludes(html, "Default");
  assertFalse(html.includes("SECRETKEY"));
});

Deno.test("store: the first model readies the agents and the last removed closes them", async () => {
  await expectPrototypeUntouched(() => {
    const { setApp } = useAppStore.getState();
    const board = useBoardStore.getState();
    board.setAgentsReady(false);
    setApp(null);
    setApp({ ...APP, models: [] });
    assertEquals(useBoardStore.getState().agentsReady, false, "no model, no agent");
    setApp({ ...APP, models: [MODEL] });
    assertEquals(useBoardStore.getState().agentsReady, true, "the first model");
    setApp({ ...APP, models: [MODEL, { ...MODEL, id: "01JB8Q00000000000000000MD2" }] });
    assertEquals(useBoardStore.getState().agentsReady, true, "a second model changes nothing");
    setApp({ ...APP, models: [] });
    assertEquals(useBoardStore.getState().agentsReady, false, "the last model removed");
    // An older core sends no list: nothing changes for it.
    setApp({ ...APP });
    assertEquals(useBoardStore.getState().agentsReady, false);
    setApp(null);
  });
});

Deno.test("store: another way of readying the agents is not undone by a snapshot with no models", () => {
  const { setApp } = useAppStore.getState();
  setApp(null);
  useBoardStore.getState().setAgentsReady(true);
  setApp({ ...APP, models: [] });
  assertEquals(useBoardStore.getState().agentsReady, true);
  useBoardStore.getState().setAgentsReady(false);
  setApp(null);
});

Deno.test("keyStoreLine: each store says where the keys are kept, and only the interim file says interim (#1462)", () => {
  assertEquals(keyStoreLine("credentialManager"), "Keys are kept in Windows Credential Manager.");
  assertEquals(keyStoreLine("keychain"), "Keys are kept in the macOS Keychain.");
  assertEquals(keyStoreLine("secretService"), "Keys are kept in this computer's keyring.");
  const encrypted = keyStoreLine("encryptedFile") ?? "";
  assertStringIncludes(encrypted, "No keyring is running on this computer");
  assertStringIncludes(encrypted, "encrypted file");
  assertStringIncludes(encrypted, "Unlock it with your passphrase");
  assertStringIncludes(keyStoreLine("interimFile") ?? "", "not encrypted");
  assertEquals(keyStoreLine("memory"), null);
  assertEquals(keyStoreLine(undefined), null);
  for (const kind of ["credentialManager", "keychain", "secretService", "encryptedFile"] as const) {
    assertFalse((keyStoreLine(kind) ?? "").includes("Interim"), kind);
  }
});

Deno.test("a model's name from a provider, script-shaped or a prototype word, is drawn as text", () => {
  for (
    const name of ["<script>alert(1)</script>", "<img src=x onerror=alert(1)>", ...PROTOTYPE_WORDS]
  ) {
    const html = renderToStaticMarkup(
      <ModelsSection app={{ ...APP, models: [{ ...MODEL, model: name }] }} commands={IDLE} />,
    );
    assertFalse(html.includes("<script>alert"), name);
    assertFalse(html.includes("<img src=x"), name);
  }
});
