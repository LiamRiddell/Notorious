/**
 * @module
 * The kinds of provider and the checks on what a person gives them (#926, #1440, ADR-0207,
 * ADR-0539): the provider kinds as data, OpenRouter first with its own address and no other, the
 * checks on an address, a name and a key, the ends of a key a row shows, and a listed model that
 * has no place for a key. Hostile and look-alike
 * input is refused by name, and a refusal never repeats the key.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { isPrivateHost } from "../src/privateHost.ts";
import { check, type Schema } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  AGENT_MODEL_KEY,
  AGENT_MODEL_LABEL,
  AGENT_MODEL_NAME,
  AGENT_MODEL_VIEW,
  endpointProblem,
  keyEnds,
  MAX_MODEL_KEY,
  MAX_MODEL_LABEL,
  MODEL_PROVIDER_KINDS,
  MODEL_TEST,
  modelProviderKind,
} from "../module.ts";
import { ADD_PROVIDER, providerProblem, TRY_PROVIDER } from "../src/providers.ts";

/**
 * The value `schema` reads, or the refusal's message.
 */
function reading<Value>(schema: Schema<Value>, value: unknown): Value | { refused: string } {
  const read = check(schema, value);
  return read.ok ? read.value : { refused: `${read.problem.path} ${read.problem.message}` };
}

/**
 * Whether `schema` refuses `value`.
 */
function refuses(schema: Schema<unknown>, value: unknown): boolean {
  return !check(schema, value).ok;
}

/**
 * Vendor names the interface says only in the row of the provider they name (ADR-0539 decision 2).
 */
const VENDORS = ["openai", "anthropic", "google", "claude", "gpt", "gemini", "ollama", "mistral"];

/**
 * What each row may name: the provider it picks, or the request shape it speaks.
 */
const OWN_NAMES: Readonly<Record<string, readonly string[]>> = {
  openrouter: ["openrouter"],
  openai: ["openai"],
  anthropic: ["anthropic"],
  hosted: ["openai-compatible"],
  ollama: ["ollama"],
  lmstudio: ["lm studio", "lmstudio"],
  local: [],
};

Deno.test("provider kinds: unique ids in the order ADR-0539 gives, each with its address and key rule", () => {
  assertEquals(
    new Set(MODEL_PROVIDER_KINDS.map((kind) => kind.id)).size,
    MODEL_PROVIDER_KINDS.length,
  );
  assertEquals(
    MODEL_PROVIDER_KINDS.map((kind) => kind.id),
    ["openrouter", "openai", "anthropic", "hosted", "ollama", "lmstudio", "local"],
  );
  const byId = (id: string) => MODEL_PROVIDER_KINDS.find((kind) => kind.id === id);
  assertEquals(byId("openrouter")?.endpoint, "https://openrouter.ai/api/v1");
  assertEquals(byId("openai")?.endpoint, "https://api.openai.com/v1");
  assertEquals(byId("anthropic")?.endpoint, "https://api.anthropic.com/v1");
  assertEquals(byId("anthropic")?.discovery, "anthropic");
  for (const id of ["openrouter", "openai", "anthropic"]) {
    assert(byId(id)?.fixedEndpoint === true && byId(id)?.keyRequired === true, id);
  }
  const compatible = byId("hosted");
  assert(compatible?.fixedEndpoint === false && compatible.endpoint === "", "their address");
  assert(compatible.keyRequired, "a compatible service takes a key");
  // A local server is first class: no key, an address on this computer, plain http allowed.
  for (const id of ["ollama", "lmstudio", "local"]) {
    const row = byId(id);
    assert(row?.local === true && !row.keyRequired && !row.fixedEndpoint, id);
    assertEquals(providerProblem({ kind: id, address: row.endpoint }), null, id);
  }
  assertEquals(byId("ollama")?.endpoint, "http://127.0.0.1:11434/v1");
  assertEquals(byId("lmstudio")?.endpoint, "http://127.0.0.1:1234/v1");
  // The ids that were kept before ADR-0539 still read.
  for (const stored of ["openrouter", "hosted", "local"]) assert(byId(stored) !== undefined);
});

Deno.test("provider kinds: a row names only its own provider or request shape, never AI", () => {
  for (const kind of MODEL_PROVIDER_KINDS) {
    let words = [kind.id, kind.label, kind.hint].join(" ").toLowerCase();
    for (const own of OWN_NAMES[kind.id] ?? []) words = words.replaceAll(own, "");
    for (const vendor of VENDORS) assertFalse(words.includes(vendor), `${kind.id}: ${vendor}`);
    assertFalse(/\bai\b/i.test(`${kind.label} ${kind.hint}`), "the interface never says AI");
  }
  // OpenRouter is named by its own row alone.
  for (const kind of MODEL_PROVIDER_KINDS.filter((row) => row.id !== "openrouter")) {
    assertFalse(JSON.stringify(kind).toLowerCase().includes("openrouter"), kind.id);
  }
});

Deno.test("modelProviderKind: finds a kind by id and nothing inherited", () => {
  assertEquals(modelProviderKind("hosted")?.id, "hosted");
  assertEquals(modelProviderKind("local")?.local, true);
  for (const word of [...PROTOTYPE_WORDS, "", "HOSTED", 1, null, undefined, {}]) {
    assertEquals(modelProviderKind(word), undefined);
  }
});

Deno.test("endpointProblem: https for everyone, plain http only for this computer", () => {
  assertEquals(endpointProblem("https://api.example.com/v1", false), null);
  assertEquals(endpointProblem("http://127.0.0.1:11434/v1", true), null);
  assertEquals(endpointProblem("http://localhost:8080", true), null);
  assertEquals(endpointProblem("http://[::1]:8080", true), null);
  assert(endpointProblem("http://127.0.0.1:11434/v1", false) !== null);
  assert(endpointProblem("http://api.example.com/v1", true) !== null, "http off this computer");
  assert(endpointProblem("http://127.0.0.1.evil.example/v1", true) !== null, "a look-alike host");
});

Deno.test("endpointProblem: refuses sign-ins, queries, other schemes and odd text", () => {
  for (
    const bad of [
      "https://user:pass@api.example.com",
      "https://api.example.com/v1?key=abc",
      "https://api.example.com/v1#frag",
      "ftp://api.example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/plain,hi",
      "not a url",
      "",
      " https://api.example.com",
      "https://api.example.com ",
      "https://api.example.com/‮fdp",
      "https://api.example.com/\nHost: evil",
      "https://api​.example.com",
    ]
  ) assert(endpointProblem(bad, true) !== null, JSON.stringify(bad));
});

Deno.test("AGENT_MODEL_KEY: printable ASCII only, so a look-alike or a line break never gets in", () => {
  assertFalse(refuses(AGENT_MODEL_KEY, "sk-abc_123.XYZ"));
  assertFalse(refuses(AGENT_MODEL_KEY, "x".repeat(MAX_MODEL_KEY)));
  for (
    const bad of [
      "",
      "has space",
      "tab\there",
      "line\nbreak",
      "carriage\rreturn",
      "\u0430bc",
      "ab\u200Bc",
      "\u202Eabc",
      "caf\u00e9",
      "x".repeat(MAX_MODEL_KEY + 1),
      "\uFF21BC",
      1,
      null,
    ]
  ) assert(refuses(AGENT_MODEL_KEY, bad), JSON.stringify(bad));
});

Deno.test("a refusal never repeats the key", () => {
  const secret = "sk-SECRET-VALUE-0123456789";
  const good = { kind: "hosted", address: "https://a.example.com", key: secret };
  for (
    const input of [
      { ...good, address: "http://insecure.example.com/SECRET" },
      { ...good, kind: "SECRET" },
      { ...good, label: " m" },
      { ...good, extra: 1 },
      { ...good, key: `${secret} ` },
      { ...good, key: `${secret}\u0430` },
    ]
  ) {
    const refusal = reading(ADD_PROVIDER, input);
    assert("refused" in refusal);
    assertFalse(refusal.refused.includes("SECRET-VALUE"), refusal.refused);
  }
});

Deno.test("AGENT_MODEL_NAME: visible characters, no space at either end", () => {
  assertFalse(refuses(AGENT_MODEL_NAME, "model-1:latest"));
  assertFalse(refuses(AGENT_MODEL_NAME, "a b"));
  for (const bad of ["", " a", "a ", "a\u200Bb", "a\u202Eb", "a\nb", "x".repeat(101), 4]) {
    assert(refuses(AGENT_MODEL_NAME, bad), JSON.stringify(bad));
  }
});

Deno.test("ADD_PROVIDER: reads the fields and refuses any other", async () => {
  const good = { kind: "hosted", address: "https://a.example.com/v1", key: "k1" };
  assertEquals(reading(ADD_PROVIDER, good), good);
  const named = { ...good, label: "Work" };
  assertEquals(reading(ADD_PROVIDER, named), named);
  const local = { kind: "ollama", address: "http://127.0.0.1:1/v1" };
  assertEquals(reading(ADD_PROVIDER, local), local);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assert(refuses(ADD_PROVIDER, { ...good, [word]: 1 }), word);
      assert(refuses(ADD_PROVIDER, { ...good, kind: word }), word);
      assertFalse(refuses(ADD_PROVIDER, { ...good, label: word }), "a name may be a word");
    }
    assert(refuses(ADD_PROVIDER, JSON.parse('{"__proto__": {"polluted": true}}')));
  });
  for (const edge of TEXT_EDGES) {
    for (const field of ["kind", "label", "address", "key"]) {
      const refusal = reading(ADD_PROVIDER, { ...good, [field]: edge });
      if ("refused" in refusal) assertFalse(/TypeError|RangeError|\[object/.test(refusal.refused));
    }
  }
  for (const value of VALUE_EDGES) assert(refuses(ADD_PROVIDER, value) || value === undefined);
});

Deno.test("TRY_PROVIDER: the same as setup, with no name to keep", () => {
  const good = { kind: "hosted", address: "https://a.example.com/v1", key: "k1" };
  assertEquals(reading(TRY_PROVIDER, good), good);
  assert(refuses(TRY_PROVIDER, { ...good, label: "Work" }));
  assert(refuses(TRY_PROVIDER, { ...good, key: "has space" }));
});

Deno.test("providerProblem: a provider with an address of its own takes that address and no other", () => {
  // For each fixed-address kind: its own address passes, then look-alikes of it are refused.
  for (const kind of ["openrouter", "openai", "anthropic"]) {
    const own = modelProviderKind(kind)?.endpoint ?? "";
    const given = { kind, key: "sk-or-v1-0123456789abcdef" };
    assertEquals(providerProblem({ ...given, address: own }), null, kind);
    for (
      const lookAlike of [
        own.replace(".ai", ".ai.evil.example").replace(".com", ".com.evil.example"),
        `https://evil.example/${own.slice(8)}`,
        own.replace("//", "//\u043E"),
        `${own}/`,
        own.toUpperCase(),
        own.replace("https", "http"),
        own.replace("//", "//user:pass@"),
        `${own}?key=sk-or-v1`,
        own.replace("/v1", ":444/v1").replace("/api/v1", ":444/api/v1"),
        own.replace("//", "//\u200B"),
        "",
      ]
    ) {
      const problem = providerProblem({ ...given, address: lookAlike });
      assert(problem !== null, `${kind} ${JSON.stringify(lookAlike)}`);
      assertFalse(problem.includes("0123456789abcdef"), "the refusal never says the key");
    }
    assert(providerProblem({ kind, address: own }) !== null, `${kind} needs its key`);
  }
});

Deno.test("providerProblem: credentials in an address are refused for every kind", () => {
  for (const kind of ["hosted", "local", "ollama", "lmstudio"]) {
    for (
      const address of [
        "https://user:secret@models.example.com/v1",
        "http://user:secret@127.0.0.1:11434/v1",
        "https://models.example.com/v1?api_key=secret",
        "https://models.example.com/v1#secret",
      ]
    ) assert(providerProblem({ kind, address, key: "k1" }) !== null, `${kind} ${address}`);
  }
});

Deno.test("providerProblem: the address and the key must fit the kind", () => {
  const hosted = { kind: "hosted", address: "https://a.example.com" };
  assertEquals(providerProblem({ ...hosted, key: "k" }), null);
  assert(providerProblem(hosted) !== null, "a hosted provider needs a key");
  assertEquals(providerProblem({ kind: "local", address: "http://127.0.0.1:11434/v1" }), null);
  assert(providerProblem({ ...hosted, address: "http://127.0.0.1:11434/v1", key: "k" }) !== null);
  // A local server on the private network is fine over plain http; a public name is not.
  assertEquals(providerProblem({ kind: "ollama", address: "http://192.168.1.20:11434/v1" }), null);
  assert(providerProblem({ kind: "ollama", address: "http://models.example.com/v1" }) !== null);
  // A key that is not printable ASCII, or is too long, is refused and the refusal never says it.
  for (const key of ["has space", "caf\u00e9", "<script> alert(1)", "x".repeat(600)]) {
    const problem = providerProblem({ ...hosted, key });
    assert(problem !== null, key.slice(0, 20));
    assertFalse(problem.includes(key.slice(0, 20)), "the refusal never says the key");
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(providerProblem({ kind: word, address: "https://a.example.com" }) !== null, word);
  }
});

Deno.test("AGENT_MODEL_VIEW: a listed model has no key field, and a key sent in one is refused", () => {
  const view = {
    id: "01JB8Q00000000000000000MDM",
    provider: "hosted",
    model: "m1",
    endpoint: "https://a.example.com/v1",
    keyed: true,
  };
  assertEquals(reading(AGENT_MODEL_VIEW, view), view);
  assert(refuses(AGENT_MODEL_VIEW, { ...view, key: "sk-1" }));
  assert(refuses(AGENT_MODEL_VIEW, { ...view, id: "short" }));
  // A name of the person's own and the ends of a key read back; anything longer is refused.
  const shown = { ...view, name: "Research", keyStart: "sk-or-", keyEnd: "4f2c" };
  assertEquals(reading(AGENT_MODEL_VIEW, shown), shown);
  for (
    const bad of [
      { keyStart: "sk-or-v1-" },
      { keyEnd: "abcde" },
      { keyEnd: "ab" },
      { keyEnd: "a c" },
      { keyStart: "" },
      { name: " Research" },
      { name: "a\u202Eb" },
      { name: "x".repeat(MAX_MODEL_LABEL + 1) },
    ]
  ) assert(refuses(AGENT_MODEL_VIEW, { ...view, ...bad }), JSON.stringify(bad));
});

Deno.test("keyEnds: the kind prefix and the last four, never more of a key", () => {
  assertEquals(keyEnds("sk-or-v1-0123456789abcdef4f2c"), { keyStart: "sk-or-", keyEnd: "4f2c" });
  assertEquals(keyEnds("sk-proj-0123456789abcdefWXYZ"), { keyStart: "sk-", keyEnd: "WXYZ" });
  assertEquals(keyEnds("sk_live_0123456789abcdefghij"), { keyStart: "sk_", keyEnd: "ghij" });
  assertEquals(keyEnds("0123456789abcdefghij"), { keyEnd: "ghij" }, "no prefix, no start");
  assertEquals(keyEnds("sk-short"), { keyStart: "sk-" }, "too short to show its end");
  assertEquals(keyEnds("-0123456789abcdefghijk"), { keyEnd: "hijk" }, "a mark first is none");
  for (
    const bad of ["", "has space 0123456789abc", "\u0430".repeat(30), "x".repeat(MAX_MODEL_KEY + 1)]
  ) assertEquals(keyEnds(bad), {}, JSON.stringify(bad.slice(0, 20)));
  // Whatever the key, what is shown is half of it at most, and a fifth of a long one.
  for (const length of [20, 21, 40, 100, MAX_MODEL_KEY]) {
    const key = `sk-or-${"a".repeat(length - 6)}`;
    const ends = keyEnds(key);
    const shown = (ends.keyStart?.length ?? 0) + (ends.keyEnd?.length ?? 0);
    assert(shown <= key.length / 2 && (length < 50 || shown <= key.length / 5), String(length));
  }
});

Deno.test("AGENT_MODEL_LABEL: visible characters only, script-shaped text is only text", () => {
  assertFalse(refuses(AGENT_MODEL_LABEL, "<script>alert(1)</script>"), "drawn as text");
  for (const bad of ["", " a", "a\u200Bb", "a\nb", "x".repeat(MAX_MODEL_LABEL + 1), 1, null]) {
    assert(refuses(AGENT_MODEL_LABEL, bad), JSON.stringify(bad));
  }
});

Deno.test("MODEL_TEST: an outcome and one line, nothing else", () => {
  const good = { test: { ok: false, text: "The provider refused the key." } };
  assertEquals(reading(MODEL_TEST, good), good);
  assert(refuses(MODEL_TEST, { test: { ok: true, text: "x".repeat(201) } }));
  assert(refuses(MODEL_TEST, { test: { ok: true, text: "", key: "sk-1" } }));
});

Deno.test("TRY_PROVIDER: reads a provider as app.provider.add does, and refuses what it refuses", async () => {
  const good = {
    kind: "openrouter",
    address: "https://openrouter.ai/api/v1",
    key: "sk-or-v1-0123456789abcdef",
  };
  assertEquals(reading(TRY_PROVIDER, good), good);
  for (
    const bad of [
      { ...good, key: "has space" },
      { ...good, key: "x".repeat(MAX_MODEL_KEY + 1) },
      { ...good, address: "ftp://openrouter.ai/api/v1" },
      { ...good, extra: true },
      { ...good, kind: "OpenRouter" },
    ]
  ) {
    assert(refuses(TRY_PROVIDER, bad), JSON.stringify(bad).slice(0, 60));
    const refusal = reading(TRY_PROVIDER, bad);
    assert("refused" in refusal && !refusal.refused.includes("0123456789abcdef"));
  }
  await expectPrototypeUntouched(() => {
    assert(refuses(TRY_PROVIDER, JSON.parse('{"__proto__": {"polluted": true}}')));
  });
});

Deno.test("endpointProblem: a model on the home or office network is added as the model worker will call it (ADR-0536)", () => {
  // The same rule as the model worker's address check: loopback and private address literals take
  // plain http for a local kind, and nothing else does.
  for (
    const near of [
      "http://127.0.0.1:11434/v1",
      "http://localhost:1234/v1",
      "http://[::1]:8080/v1",
      "http://192.168.1.20:1234/v1",
      "http://10.0.0.7:8000/v1",
      "http://172.16.4.2:8000/v1",
      "http://169.254.10.1/v1",
      "http://[fd12:3456::1]:8080/v1",
    ]
  ) assertEquals(endpointProblem(near, true), null, near);
  for (
    const far of [
      "http://172.32.0.1/v1",
      "http://192.169.1.1/v1",
      "http://8.8.8.8/v1",
      "http://models.example.com/v1",
      "http://printer.local/v1",
      "http://192.168.1.20.evil.example/v1",
    ]
  ) assert(endpointProblem(far, true) !== null, far);
  // A hosted kind never takes plain http, whatever the address.
  assert(endpointProblem("http://192.168.1.20:1234/v1", false) !== null);
  assertEquals(endpointProblem("https://192.168.1.20:1234/v1", false), null);
});

Deno.test("isPrivateHost: the one rule the form and the worker share, with odd shapes refused", () => {
  for (
    const host of ["localhost", "127.0.0.1", "127.255.255.254", "[::1]", "[fc00::1]", "[fe80::1]"]
  ) {
    assert(isPrivateHost(host), host);
  }
  for (
    const host of [
      "",
      "LOCALHOST.",
      "localhost.evil.example",
      "127.0.0.1.evil.example",
      "0x7f.0.0.1",
      "2130706433",
      "[::ffff:127.0.0.1]",
      "[::]",
      "1.2.3",
      "256.1.1.1",
      ...PROTOTYPE_WORDS,
    ]
  ) assert(!isPrivateHost(host), host);
});
