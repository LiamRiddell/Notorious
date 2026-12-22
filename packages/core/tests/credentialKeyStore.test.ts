/**
 * The keys of the models in Windows Credential Manager (#1439), over a stand-in secret port: each
 * key under `Notorious/model/<id>` and nothing else, a hostile id or key refused before the port is
 * asked, and every failure the key store's one fixed sentence, holding no key and no name.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ArgumentError, IOError } from "@notorious/validation/errors";
import { CredentialKeyStore } from "../src/credentialKeyStore.ts";
import { KEY_STORE_FAILED } from "../src/keyStore.ts";
import { NO_SECRETS } from "../src/secretPort.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";

const ONE = "01JB8Q00000000000000000MD1";
const TWO = "01JB8Q00000000000000000MD2";
const SECRET = "sk-SECRETKEY-0123456789";

Deno.test("credential key store: keeps, replaces and removes keys, each under its model's name", async () => {
  const secrets = standInSecrets();
  const store = new CredentialKeyStore(secrets.port);
  assertEquals(store.kind, "credentialManager");
  assertEquals(await store.get(ONE), null);
  assertFalse(await store.has(ONE));
  await store.put(ONE, "key-one");
  await store.put(TWO, "key-two");
  assertEquals([...secrets.kept.keys()], [`Notorious/model/${ONE}`, `Notorious/model/${TWO}`]);
  assertEquals(await store.get(ONE), "key-one");
  assert(await store.has(TWO));
  await store.put(ONE, "key-one-b");
  assertEquals(await store.get(ONE), "key-one-b", "a second put replaces the first");
  await store.remove(ONE);
  assertEquals(await store.get(ONE), null);
  assertEquals(await store.get(TWO), "key-two", "removing one keeps the other");
  await store.remove(ONE);
});

Deno.test("credential key store: hostile: an id or a key that is not one never reaches the store", async () => {
  const secrets = standInSecrets();
  const store = new CredentialKeyStore(secrets.port);
  // Prototype words, look-alike letters, lower case, separators and one character too many.
  const ids = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    ONE.toLowerCase(),
    ONE.replace("0", "О"),
    `${ONE}/../x`,
    `../${ONE}`,
    `${ONE}0`,
  ];
  await expectPrototypeUntouched(async () => {
    for (const id of ids) {
      const failure = await assertRejects(() => store.put(id, "key"), ArgumentError);
      assertEquals(failure.message, KEY_STORE_FAILED);
      assertEquals(await store.get(id), null);
      assertFalse(await store.has(id));
      await store.remove(id);
    }
  });
  const keys = ["", "has space", "line\nbreak", "аbc", "x".repeat(513), "<script>", "\u0000"];
  for (const key of keys.filter((key) => !/^[\x21-\x7e]{1,512}$/.test(key))) {
    const failure = await assertRejects(() => store.put(ONE, key), ArgumentError);
    assertEquals(failure.message, KEY_STORE_FAILED);
  }
  assertEquals(secrets.asked, [], "nothing reached the store");
});

Deno.test("credential key store: a failure of the store is one sentence, with no key and no name", async () => {
  const store = new CredentialKeyStore(standInSecrets({ fail: true }).port);
  for (const run of [() => store.put(ONE, SECRET), () => store.get(ONE), () => store.remove(ONE)]) {
    const failure = await assertRejects(run, IOError);
    assertEquals(failure.message, KEY_STORE_FAILED);
    assertFalse(failure.message.includes(SECRET) || failure.message.includes(ONE));
  }
  // A core with no store refuses the same way.
  const none = new CredentialKeyStore(NO_SECRETS);
  const failure = await assertRejects(() => none.put(ONE, SECRET), IOError);
  assertEquals(failure.message, KEY_STORE_FAILED);
});

Deno.test("credential key store: hostile: what is kept under the name and is not a key is never handed on", async () => {
  for (const answer of ["has space", "аbc", "line\nbreak"]) {
    const store = new CredentialKeyStore(standInSecrets({ answer }).port);
    const failure = await assertRejects(() => store.get(ONE), IOError);
    assertEquals(failure.message, KEY_STORE_FAILED);
    assertFalse(failure.message.includes(answer));
  }
});
