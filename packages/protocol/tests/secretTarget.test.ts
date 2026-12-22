/**
 * The names secrets are kept under (#1439): `Notorious/<kind>/<id>`, made only from an id of its
 * kind's shape, so a hostile id makes no name; the name and secret schemas both sides of the
 * credential store read; and where the app snapshot says the keys are kept.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { check } from "@notorious/validation";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  KEY_STORE_KINDS,
  MAX_SECRET_LENGTH,
  SECRET_KINDS,
  SECRET_TARGET,
  SECRET_TARGET_PREFIX,
  SECRET_TEXT,
  secretTarget,
} from "../module.ts";

const MODEL = "01JB8Q00000000000000000MD1";

Deno.test("secret target: a model's key is kept under Notorious, its kind and its id alone", () => {
  assertEquals(secretTarget("model", MODEL), `Notorious/model/${MODEL}`);
  assertEquals(SECRET_TARGET_PREFIX, "Notorious");
  assert(check(SECRET_TARGET, secretTarget("model", MODEL)).ok, "the name reads as one");
  // A device's own key for a vault is a kind of its own (ADR-0404 section 4, #1750), and so is a
  // provider's one credential (ADR-0539, ADR-0544).
  assertEquals(Object.keys(SECRET_KINDS), ["model", "provider", "storage", "vault", "device"]);
  assertEquals(secretTarget("provider", MODEL), `Notorious/provider/${MODEL}`);
});

Deno.test("secret target: a backend's credentials and a vault's sync key have names of their own", () => {
  // Two kinds with one id never share a name (#1424).
  assertEquals(secretTarget("storage", MODEL), `Notorious/storage/${MODEL}`);
  assertEquals(secretTarget("vault", MODEL), `Notorious/vault/${MODEL}`);
  assertEquals(secretTarget("device", MODEL), `Notorious/device/${MODEL}`);
  const names = new Set(
    ["model", "provider", "storage", "vault", "device"].map((kind) =>
      Reflect.apply(secretTarget, undefined, [kind, MODEL])
    ),
  );
  assertEquals(names.size, 5);
  for (const kind of ["provider", "storage", "vault", "device"]) {
    for (const id of [...PROTOTYPE_WORDS, "", MODEL.toLowerCase(), MODEL.replace("0", "О")]) {
      assertEquals(Reflect.apply(secretTarget, undefined, [kind, id]), null, `${kind} ${id}`);
    }
  }
});

Deno.test("secret target: hostile: an id not of the kind's shape makes no name", () => {
  const hostile = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    ...PATH_ESCAPES,
    MODEL.toLowerCase(),
    // A Cyrillic O in place of the Latin one, and the letters a ULID leaves out.
    MODEL.replace("0", "О"),
    "01JB8Q00000000000000000MDI",
    "01JB8Q00000000000000000MDU",
    `${MODEL}0`,
    MODEL.slice(1),
    `${MODEL.slice(0, 25)}/`,
    `${MODEL.slice(0, 24)}\u0000x`,
  ];
  for (const id of hostile) assertEquals(secretTarget("model", id), null, JSON.stringify(id));
  // A kind that is not one, a prototype word among them, makes no name either.
  for (const kind of [...PROTOTYPE_WORDS, "storages", "Vault", ""]) {
    assertEquals(Reflect.apply(secretTarget, undefined, [kind, MODEL]), null, kind);
  }
  assertEquals(Reflect.apply(secretTarget, undefined, ["model", 3]), null);
});

Deno.test("secret target: the name schema refuses anything that is not one of Notorious's names", () => {
  const names = [
    "",
    "Notorious",
    "Notorious/",
    "Notorious/model/",
    `notorious/model/${MODEL}`,
    `Notorious/Model/${MODEL}`,
    `Notorious/model/${MODEL}/extra`,
    `Notorious/model/../${MODEL}`,
    `Other/model/${MODEL}`,
    `Notorious/model/${MODEL} `,
    `Notorious/model/${"A".repeat(65)}`,
    `Notorious/${"a".repeat(17)}/${MODEL}`,
    `Notorious/model/а${MODEL.slice(1)}`,
    "Notorious/model/<script>",
    "Notorious/model/__proto__",
  ];
  for (const name of names) assertFalse(check(SECRET_TARGET, name).ok, JSON.stringify(name));
  for (const value of [null, 3, {}, ["Notorious/model/x"]]) {
    assertFalse(check(SECRET_TARGET, value).ok);
  }
  assert(check(SECRET_TARGET, `Notorious/model/${"A".repeat(64)}`).ok, "the longest id");
});

Deno.test("secret text: 1 to the most units Credential Manager keeps, well formed, any characters", () => {
  assertEquals(MAX_SECRET_LENGTH * 2, 2_560, "Windows' limit in bytes, as UTF-16");
  assert(check(SECRET_TEXT, "k").ok);
  assert(check(SECRET_TEXT, "x".repeat(MAX_SECRET_LENGTH)).ok);
  assert(check(SECRET_TEXT, "päss wörd \u{1F511}").ok, "a password of any characters");
  assertFalse(check(SECRET_TEXT, "").ok, "empty");
  assertFalse(check(SECRET_TEXT, "x".repeat(MAX_SECRET_LENGTH + 1)).ok, "oversized");
  assertFalse(check(SECRET_TEXT, "a\uD800b").ok, "a lone surrogate");
  const refused = check(SECRET_TEXT, `sk-SECRET${"x".repeat(MAX_SECRET_LENGTH)}`);
  assert(!refused.ok && !refused.problem.message.includes("sk-SECRET"), "never repeats it");
});

Deno.test("key store kinds: the three credential stores, the encrypted file, the interim file and memory", () => {
  assertEquals([...KEY_STORE_KINDS], [
    "credentialManager",
    "keychain",
    "secretService",
    "encryptedFile",
    "interimFile",
    "memory",
  ]);
});
