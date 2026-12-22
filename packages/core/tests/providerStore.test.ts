/**
 * @module
 * The providers a person sets up (ADR-0539 decisions 1 and 7, agent chat step 12a): one record for
 * each kind and address with one credential kept apart from app state, a second at the same kind
 * and address refused, a key that never leaves the store except for a call, and a removal that
 * takes the credential, the list, the favorites and the recents with it. Hostile input (look-alike
 * hosts, script-shaped and prototype names, oversized keys), a store that refuses (a full disk, a
 * shut key file) and two windows at once each end in an honest refusal, never a crash, a lost key
 * or a half record.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  ArgumentError,
  ConflictError,
  IOError,
  isNotoriousError,
  LimitExceededError,
  NotFoundError,
} from "@notorious/validation/errors";
import { MemoryAppState, newId } from "@notorious/vault";
import { KeyStoreLocked } from "../src/encryptedKeyStore.ts";
import type { KeyOwner, KeyStore } from "../src/keyStore.ts";
import { MemoryKeyStore } from "../src/keyStore.ts";
import { PROVIDERS_SETTING, ProviderStore, readProviders } from "../src/providerStore.ts";

const KEY = "sk-or-v1-SECRETKEY-0123456789abcdef4f2c";
const OPEN_ROUTER = { kind: "openrouter", address: "https://openrouter.ai/api/v1" };
const HOSTED = { kind: "hosted", address: "https://models.example.com/v1" };

/**
 * Providers over `state` and `keys`; `forgotten` collects what a removal let go of.
 */
function providers(state = new MemoryAppState(), keys: KeyStore = new MemoryKeyStore()) {
  const forgotten: string[] = [];
  const store = new ProviderStore(state, keys, () => newId(), {
    forget: (id) => {
      forgotten.push(id);
      return Promise.resolve();
    },
  });
  return { store, state, keys, forgotten };
}

/**
 * A key store that fails the requests in `failing`, and otherwise keeps keys in memory.
 */
class FlakyKeys extends MemoryKeyStore {
  readonly failing = new Set<string>();
  /**
   * The ids a credential was kept under, in order.
   */
  readonly puts: string[] = [];
  failure: unknown = new IOError({ message: "the credential store refused" });

  override put(model: string, key: string, owner?: KeyOwner): Promise<void> {
    if (this.failing.has("put")) return Promise.reject(this.failure);
    this.puts.push(model);
    return super.put(model, key, owner);
  }

  override get(model: string, owner?: KeyOwner): Promise<string | null> {
    return this.failing.has("get") ? Promise.reject(this.failure) : super.get(model, owner);
  }

  override remove(model: string, owner?: KeyOwner): Promise<void> {
    return this.failing.has("remove") ? Promise.reject(this.failure) : super.remove(model, owner);
  }
}

Deno.test("providers: setting one up keeps its key under its own id and its ends in the record", async () => {
  const { store, state, keys } = providers();
  const added = await store.add({ ...OPEN_ROUTER, key: KEY });
  assertEquals(added.kind, "openrouter");
  assertEquals(added.keyed, true);
  assertEquals([added.keyStart, added.keyEnd], ["sk-or-", "4f2c"]);
  assertEquals(await keys.get(added.id, "provider"), KEY);
  assertEquals(await keys.get(added.id), null, "never under the id of a model");
  // The key is in the store and in nothing else: not the record, not the setting.
  assertFalse(String(await state.getSetting(PROVIDERS_SETTING)).includes("SECRETKEY"));
  assertFalse(JSON.stringify(await store.list()).includes("SECRETKEY"));
  assertEquals((await store.credentials(added.id))?.key, KEY);
});

Deno.test("providers: a local server needs no key and a placeholder key is no key", async () => {
  const { store, keys } = providers();
  const ollama = await store.add({ kind: "ollama", address: "http://127.0.0.1:11434/v1" });
  assertEquals([ollama.keyed, ollama.keyStart, ollama.keyEnd], [false, undefined, undefined]);
  assertEquals((await store.credentials(ollama.id))?.key, null);
  // Ollama's own documents tell people to type "ollama" as the key: it is read as none.
  const studio = await store.add({
    kind: "lmstudio",
    address: "http://127.0.0.1:1234/v1",
    key: "lm-studio",
  });
  assertEquals(studio.keyed, false);
  assertEquals(await keys.get(studio.id, "provider"), null, "nothing was kept for it");
  // A real key on a local server is kept and sent.
  const guarded = await store.add({
    kind: "local",
    address: "http://192.168.1.20:8080/v1",
    key: KEY,
  });
  assertEquals((await store.credentials(guarded.id))?.key, KEY);
});

Deno.test("providers: a hosted kind with no key, or only a placeholder, is refused", async () => {
  const { store } = providers();
  await assertRejects(() => store.add(HOSTED), ArgumentError, "needs your key");
  await assertRejects(() => store.add({ ...HOSTED, key: "none" }), ArgumentError, "needs your key");
  assertEquals(await store.list(), []);
});

Deno.test("providers: a second at one kind and address is refused with provider.exists, whatever the spelling", async () => {
  const { store } = providers();
  await store.add({ ...HOSTED, key: "k1" });
  for (
    const address of [
      "https://models.example.com/v1",
      "https://models.example.com/v1/",
      "https://MODELS.example.com/v1",
      "https://models.example.com:443/v1",
    ]
  ) {
    const refused = await assertRejects(
      () => store.add({ ...HOSTED, address, key: "k2" }),
      ConflictError,
      "Replace key",
    );
    assertEquals(refused.code, "provider.exists", address);
  }
  assertEquals((await store.list()).length, 1);
  // The same address under another kind is another provider, and another address is too.
  await store.add({ kind: "local", address: "https://models.example.com/v1", key: "k3" });
  await store.add({ ...HOSTED, address: "https://other.example.com/v1", key: "k4" });
  assertEquals((await store.list()).length, 3);
});

Deno.test("providers: a look-alike host, a sign-in, a query and plain http beyond this network are refused, and the key is never said", async () => {
  const { store, keys } = providers();
  for (
    const address of [
      "https://openrouter.ai.evil.example/api/v1",
      "https://оpenrouter.ai/api/v1",
      "https://user:pass@openrouter.ai/api/v1",
      "https://openrouter.ai/api/v1?key=1",
      "http://openrouter.ai/api/v1",
      "https://openrouter.ai/api/v1/",
    ]
  ) {
    const refused = await assertRejects(
      () => store.add({ ...OPEN_ROUTER, address, key: KEY }),
      Error,
    );
    assertFalse(refused.message.includes("SECRETKEY"), address);
  }
  await assertRejects(() => store.add({ kind: "ollama", address: "http://models.example.com/v1" }));
  assertEquals(await store.list(), []);
  assertFalse(await keys.has(newId(), "provider"));
});

Deno.test("providers: no more than twenty", async () => {
  const { store } = providers();
  for (let index = 0; index < 20; index++) {
    await store.add({ kind: "hosted", address: `https://m${index}.example.com/v1`, key: "k" });
  }
  await assertRejects(
    () => store.add({ kind: "hosted", address: "https://m21.example.com/v1", key: "k" }),
    LimitExceededError,
  );
  assertEquals((await store.list()).length, 20);
});

Deno.test("providers: a very long or script-shaped key is refused before any store sees it", async () => {
  const keys = new FlakyKeys();
  keys.failing.add("put");
  const { store } = providers(new MemoryAppState(), keys);
  for (const key of ["x".repeat(513), "a b", "<script>x</script>\n", "café", "‮evil"]) {
    const refused = await assertRejects(() => store.add({ ...HOSTED, key }), ArgumentError);
    assertFalse(refused.message.includes(key.slice(0, 8)) && key.length > 8 && key[0] !== " ");
  }
  // The store was never asked: it would have failed with its own error, not an ArgumentError.
  assertEquals(await store.list(), []);
});

Deno.test("providers: a label is only text, and a prototype name is a name", async () => {
  const { store } = providers();
  const added = await store.add({ ...HOSTED, key: "k", label: "<script>alert(1)</script>" });
  assertEquals((await store.list())[0]?.label, "<script>alert(1)</script>");
  for (const word of PROTOTYPE_WORDS) {
    const renamed = await store.rename(added.id, word);
    assertEquals(renamed.label, word);
  }
  const plain = await store.rename(added.id, undefined);
  assertEquals(plain.label, undefined);
  for (const edge of TEXT_EDGES) {
    // Whatever a rename is given, the record is a record or the call is refused by name.
    await store.rename(added.id, edge).catch((failure) => assert(isNotoriousError(failure)));
  }
  await assertRejects(() => store.rename(newId(), "x"), NotFoundError);
});

Deno.test("providers: an id that is not a provider is refused by name, never matched by a prototype name", async () => {
  const { store } = providers();
  await store.add({ ...HOSTED, key: "k" });
  for (const word of PROTOTYPE_WORDS) {
    await assertRejects(() => store.rename(word, "x"), NotFoundError);
    await assertRejects(() => store.remove(word), NotFoundError);
    await assertRejects(() => store.replaceKey(word, "k"), NotFoundError);
    assertEquals(await store.credentials(word), null);
  }
});

Deno.test("providers: Replace key keeps the new key and its ends, and a refusal leaves the old one", async () => {
  const keys = new FlakyKeys();
  const { store } = providers(new MemoryAppState(), keys);
  const added = await store.add({ ...HOSTED, key: KEY });
  const replaced = await store.replaceKey(added.id, "sk-NEW-0123456789abcdefghijWXYZ");
  assertEquals([replaced.keyStart, replaced.keyEnd], ["sk-", "WXYZ"]);
  assertEquals((await store.credentials(added.id))?.key, "sk-NEW-0123456789abcdefghijWXYZ");
  keys.failing.add("put");
  await assertRejects(() => store.replaceKey(added.id, "sk-OTHER-0123456789abcdefghij"), IOError);
  keys.failing.clear();
  assertEquals((await store.credentials(added.id))?.key, "sk-NEW-0123456789abcdefghijWXYZ");
  // A placeholder or a bad key is not a key.
  await assertRejects(() => store.replaceKey(added.id, "none"), ArgumentError);
  await assertRejects(() => store.replaceKey(added.id, "has space"), ArgumentError);
});

Deno.test("providers: a store that refuses on setup leaves no record, and a record that cannot be kept leaves no key", async () => {
  const keys = new FlakyKeys();
  keys.failing.add("put");
  const { store, state } = providers(new MemoryAppState(), keys);
  const refused = await assertRejects(() => store.add({ ...HOSTED, key: KEY }), IOError);
  assertEquals(refused.code, "key.store-failed");
  assertFalse(JSON.stringify(refused).includes("SECRETKEY"));
  assertEquals(await store.list(), []);
  keys.failing.clear();
  // A full disk under app state: the credential made for it is taken back.
  const full = new (class extends MemoryAppState {
    override setSetting(): Promise<void> {
      return Promise.reject(new IOError({ message: "the disk is full" }));
    }
  })();
  const second = providers(full, keys);
  await assertRejects(() => second.store.add({ ...HOSTED, key: KEY }), IOError);
  assertEquals(keys.puts.length, 1, "a credential was made for it");
  for (const id of keys.puts) assertFalse(await keys.has(id, "provider"), "and taken back");
  assertEquals(await state.getSetting(PROVIDERS_SETTING), undefined);
});

Deno.test("providers: removing one takes its credential, and everything else that names it is let go", async () => {
  const { store, keys, forgotten } = providers();
  const one = await store.add({ ...HOSTED, key: "k1" });
  const two = await store.add({ ...OPEN_ROUTER, key: KEY });
  const left = await store.remove(one.id);
  assertEquals(left.map((provider) => provider.id), [two.id]);
  assertEquals(await keys.get(one.id, "provider"), null);
  assertEquals(await keys.get(two.id, "provider"), KEY, "another provider's key is untouched");
  assertEquals(forgotten, [one.id]);
  await assertRejects(() => store.remove(one.id), NotFoundError);
});

Deno.test("providers: a credential that cannot be deleted keeps the record, so removing can be tried again", async () => {
  const keys = new FlakyKeys();
  const { store, forgotten } = providers(new MemoryAppState(), keys);
  const added = await store.add({ ...HOSTED, key: "k1" });
  keys.failing.add("remove");
  await assertRejects(() => store.remove(added.id), IOError);
  assertEquals((await store.list()).length, 1);
  assertEquals(forgotten, []);
  keys.failing.clear();
  await store.remove(added.id);
  assertEquals(await store.list(), []);
});

Deno.test("providers: a store that lost the key is told by code, and a shut key file is told as shut", async () => {
  const keys = new FlakyKeys();
  const { store } = providers(new MemoryAppState(), keys);
  const added = await store.add({ ...HOSTED, key: "k1" });
  // The key vanishes from the store: the provider is not called without it.
  await keys.remove(added.id, "provider");
  const lost = await assertRejects(() => store.credentials(added.id), NotFoundError);
  assertEquals(lost.code, "provider.credential-missing");
  // A file that is shut is not a key that was lost.
  await keys.put(added.id, "k1", "provider");
  keys.failing.add("get");
  keys.failure = new KeyStoreLocked();
  await assertRejects(() => store.credentials(added.id), KeyStoreLocked);
  keys.failure = new IOError({ message: "the credential store refused" });
  await assertRejects(() => store.credentials(added.id), NotFoundError);
});

Deno.test("providers: two windows setting up the same provider at once keep one", async () => {
  const { store } = providers();
  const results = await Promise.allSettled([
    store.add({ ...HOSTED, key: "k1" }),
    store.add({ ...HOSTED, key: "k2" }),
    store.add({ ...HOSTED, key: "k3" }),
  ]);
  assertEquals(results.filter((result) => result.status === "fulfilled").length, 1);
  for (const result of results) {
    if (result.status === "rejected") assert(result.reason instanceof ConflictError);
  }
  assertEquals((await store.list()).length, 1);
});

Deno.test("providers: a value that is not the list reads as none", () => {
  for (
    const value of [
      null,
      undefined,
      "{",
      "[1]",
      '[{"id":"x"}]',
      "x".repeat(70_000),
      42,
      '[{"id":"01JB8Q00000000000000000MD1","kind":"hosted","address":"https://a.example.com","keyed":true,"key":"sk-1"}]',
    ]
  ) assertEquals(readProviders(value), []);
});

Deno.test("providers: a stored address its kind does not allow is never sent a key, and the key is not even read", async () => {
  const keys = new FlakyKeys();
  const { store, state } = providers(new MemoryAppState(), keys);
  const id = newId();
  await keys.put(id, KEY, "provider");
  for (
    const address of [
      "https://evil.example/v1",
      "http://openrouter.ai/api/v1",
      "https://openrouter.ai.evil.example/api/v1",
    ]
  ) {
    await state.setSetting(
      PROVIDERS_SETTING,
      JSON.stringify([{ id, kind: "openrouter", address, keyed: true }]),
    );
    keys.failing.add("get");
    // If the key were read the store would fail with its own error, not this refusal.
    await assertRejects(() => store.credentials(id), ArgumentError);
    keys.failing.clear();
  }
});

Deno.test("providers: a key that was replaced and whose record then could not be kept is put back as it was", async () => {
  const state = new (class extends MemoryAppState {
    failing = false;
    override setSetting(key: string, value: string | number | boolean | null): Promise<void> {
      return this.failing
        ? Promise.reject(new IOError({ message: "the disk is full" }))
        : super.setSetting(key, value);
    }
  })();
  const { store, keys } = providers(state);
  const added = await store.add({ ...HOSTED, key: KEY });
  state.failing = true;
  await assertRejects(() => store.replaceKey(added.id, "sk-NEW-0123456789abcdefghijWXYZ"), IOError);
  assertEquals(await keys.get(added.id, "provider"), KEY);
  assertEquals((await store.list())[0]?.keyEnd, "4f2c");
});
