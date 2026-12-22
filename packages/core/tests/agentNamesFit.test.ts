/**
 * @module
 * An agent's name, however long its characters are, fits every schema the app reads it by
 * (#842): the request waiting for the person, and the key an earlier version kept its approval
 * under, which the migration to agents with keys reads (ADR-0361). Names are cut to MAX_NAME
 * UTF-16 units, grant keys are folded the same way on every device and cut again after folding,
 * and a grant kept under a longer key before the fix is dropped when read.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { check } from "@notorious/validation";
import { APPROVAL_REQUEST, MAX_NAME } from "@notorious/protocol";
import { writerName } from "@notorious/mcp-gateway";
import { grantKey, readGrants } from "../src/agentApprovals.ts";

const GRANT = { reach: "vault", target: null, grantedAt: "2026-10-12T00:00:00.000Z" } as const;

Deno.test("grantKey: case and spacing are folded, as before", () => {
  assertEquals(grantKey("  Research   AGENT "), "research agent");
  assertEquals(grantKey("Scout"), grantKey("scout"));
  assertEquals(grantKey(""), "");
});

Deno.test("grantKey: the fold is the same in every language setting", () => {
  // A Turkish setting folds I to a dotless ı; the key never depends on it.
  assertEquals(grantKey("SCOUT IV"), "scout iv");
  assertEquals(grantKey("I"), "I".toLowerCase());
});

Deno.test("grantKey: a name that lengthens when folded is cut back to MAX_NAME units", () => {
  // Each İ folds to i and a combining dot, two units: 80 of them would be 160.
  const key = grantKey("İ".repeat(80));
  assertEquals(key.length, MAX_NAME);
  assert(key.isWellFormed());
  // 41 letters from outside the Basic Multilingual Plane, cut as a writer name is.
  const astral = grantKey(writerName("\u{1D400}".repeat(41)));
  assert(astral.length <= MAX_NAME && astral.isWellFormed());
  // An odd cut never leaves half of a pair: a lowercase astral letter is two units too.
  const deseret = grantKey("𐐀".repeat(41));
  assertEquals(deseret, "𐐨".repeat(40));
});

Deno.test("grantKey: folding a key again changes nothing, so Revoke finds what Settings lists", () => {
  const names = [
    "Research agent",
    "İ".repeat(80),
    "\u{1D400}".repeat(41),
    `${"a".repeat(79)} b`,
    "Ѕcout",
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES.map((edge) => writerName(edge)),
  ];
  for (const name of names) {
    const key = grantKey(name);
    assertEquals(grantKey(key), key, JSON.stringify(name));
    assert(key.length <= MAX_NAME, JSON.stringify(name));
  }
});

Deno.test("grantKey: hostile: a huge name is folded quickly and kept short", () => {
  const started = performance.now();
  const key = grantKey("İ".repeat(1_000_000));
  assertFasterThan(performance.now() - started, 500, "the time limit");
  assertEquals(key.length, MAX_NAME);
});

Deno.test("readGrants: a grant kept under a key too long to show is dropped (#842)", () => {
  const grants = readGrants(JSON.stringify({
    "scout": GRANT,
    [grantKey("x".repeat(MAX_NAME))]: GRANT,
    ["i̇".repeat(80)]: GRANT,
    ["x".repeat(MAX_NAME + 1)]: GRANT,
    "\uD800half": GRANT,
  }));
  assertEquals(Object.keys(grants).sort(), ["scout", "x".repeat(MAX_NAME)]);
  assertEquals(Object.getPrototypeOf(grants), null);
});

Deno.test("readGrants: hostile: long keys named like prototype members drop without harm", async () => {
  await expectPrototypeUntouched(() => {
    const stored: Record<string, typeof GRANT> = Object.create(null);
    for (const word of PROTOTYPE_WORDS) {
      stored[word] = GRANT;
      stored[word.repeat(40)] = GRANT;
    }
    const grants = readGrants(JSON.stringify(stored));
    for (const key of Object.keys(grants)) assert(key.length <= MAX_NAME, key);
    for (const word of PROTOTYPE_WORDS) assert(Object.hasOwn(grants, word), word);
  });
});

Deno.test("names: hostile: look-alike, markup and prototype names fit the waiting request", () => {
  const names = [
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "Ѕcout",
    "<img src=x onerror=alert(1)>",
    "\u{1F468}‍\u{1F469}".repeat(30),
    "\u{1D400}".repeat(1_000),
  ];
  for (const name of names) {
    const shown = writerName(name);
    const request = { id: crypto.randomUUID(), name: shown, status: "waiting" };
    assert(check(APPROVAL_REQUEST, request).ok, JSON.stringify(name));
    assert(grantKey(shown).length <= MAX_NAME, JSON.stringify(name));
  }
});
