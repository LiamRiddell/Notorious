/**
 * @module
 * Making and checking agent keys (#1558, ADR-0361): a key has one shape and anything else is
 * malformed, a secret is checked against its salted hash, and a key whose agent is unknown costs
 * the same hash and comparison as one whose agent is known.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { AGENT_KEY_LENGTH, AGENT_KEY_PATTERN } from "@notorious/protocol";
import { hashSecret, mintKey, newAgentId, readKey, secretMatches } from "../src/agentKeyHash.ts";

const AGENT = "0123456789abcdef";

Deno.test("mintKey: a key has the prefix, the agent's id and a 64-digit secret", async () => {
  const { key, kept } = await mintKey(AGENT);
  assert(AGENT_KEY_PATTERN.test(key), key.slice(0, 27));
  assertEquals(key.length, AGENT_KEY_LENGTH);
  assertEquals(readKey(key)?.agent, AGENT);
  assertEquals(kept.salt.length, 32);
  assertEquals(kept.hash.length, 64);
  // What is kept holds nothing of the secret.
  const secret = readKey(key)?.secret ?? "";
  assert(!kept.hash.includes(secret) && !kept.salt.includes(secret));
});

Deno.test("mintKey: two keys for one agent differ, and so do their salts", async () => {
  const first = await mintKey(AGENT);
  const second = await mintKey(AGENT);
  assertNotEquals(first.key, second.key);
  assertNotEquals(first.kept.salt, second.kept.salt);
  assertNotEquals(newAgentId(), newAgentId());
});

Deno.test("secretMatches: the secret matches its hash, and nothing else does", async () => {
  const { key, kept } = await mintKey(AGENT);
  const secret = readKey(key)?.secret ?? "";
  assert(await secretMatches(secret, kept));
  // One digit off, or the same secret under another salt, does not match.
  const flipped = (secret[0] === "a" ? "b" : "a") + secret.slice(1);
  assert(!(await secretMatches(flipped, kept)));
  assert(!(await secretMatches(secret, { ...kept, salt: "1".repeat(32) })));
  assert(!(await secretMatches(secret, null)));
});

Deno.test("hashSecret: the same salt and secret always hash alike", async () => {
  assertEquals(await hashSecret("aa", "bb"), await hashSecret("aa", "bb"));
  assertNotEquals(await hashSecret("aa", "bb"), await hashSecret("aab", "b"));
});

Deno.test("readKey: anything not shaped as a key is malformed", async () => {
  const { key } = await mintKey(AGENT);
  const forged = [
    "",
    key.slice(0, -1),
    `${key}0`,
    key.toUpperCase(),
    key.replace("notorious_", "Notorious_"),
    key.replace("notorious_", "notorious-"),
    // A Cyrillic о and a fullwidth digit, look-alikes of the real characters.
    key.replace("notorious_", "nоtorious_"),
    key.slice(0, -1) + "１",
    key.slice(0, -1) + " ",
    `Bearer ${key}`,
    "notorious_" + "g".repeat(16) + "_" + "0".repeat(64),
    "x".repeat(1_000_000),
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const value of forged) {
    assertEquals(readKey(value), null, JSON.stringify(value.slice(0, 40)));
  }
  for (const value of VALUE_EDGES) assertEquals(readKey(value), null);
  assertEquals(readKey(key)?.secret.length, 64);
});

Deno.test("secretMatches: a key whose agent is unknown is hashed and compared all the same", async () => {
  const subtle = crypto.subtle;
  const digest = subtle.digest.bind(subtle);
  let digests = 0;
  Object.defineProperty(subtle, "digest", {
    configurable: true,
    value: (...args: Parameters<SubtleCrypto["digest"]>) => {
      digests++;
      return digest(...args);
    },
  });
  try {
    const { key, kept } = await mintKey(AGENT);
    digests = 0;
    await secretMatches(readKey(key)?.secret ?? "", kept);
    const known = digests;
    digests = 0;
    await secretMatches(readKey(key)?.secret ?? "", null);
    // The refusal for an unknown agent takes the same one digest as a check.
    assertEquals(digests, known);
    assertEquals(known, 1);
  } finally {
    Reflect.deleteProperty(subtle, "digest");
  }
});
