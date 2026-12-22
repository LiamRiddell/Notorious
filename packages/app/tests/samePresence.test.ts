/**
 * @module
 * Whether two lists of other people show the same (#151): the board draws cursors again only when
 * they differ. Ordinary: a moved pointer, a new bring, a new floating emoji. Boundary: both none,
 * the same sessions in another order, NaN pointers. Hostile: prototype names as sessions.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Floating } from "@notorious/protocol";
import { sameBring, sameFloating, samePresence } from "../src/samePresence.ts";
import type { PresenceEntry } from "../src/types.ts";

/**
 * Someone on the board who last floated `floating`.
 */
function entry(session: string, floating?: Floating): PresenceEntry {
  return {
    session,
    name: session,
    kind: "person",
    cursor: { x: 10, y: 20 },
    selection: [],
    ...(floating ? { floating } : {}),
  };
}

Deno.test("sameBring compares reach and sessions in order", () => {
  const one = { everyone: false, sessions: ["s1", "s2"] };
  assertEquals(sameBring(undefined, undefined), true);
  assertEquals(sameBring(one, undefined), false);
  assertEquals(sameBring(one, { everyone: false, sessions: ["s1", "s2"] }), true);
  assertEquals(sameBring(one, { everyone: false, sessions: ["s2", "s1"] }), false);
  assertEquals(sameBring(one, { everyone: true, sessions: ["s1", "s2"] }), false);
});

Deno.test("sameFloating: both none, or the same emoji and count", () => {
  assertEquals(sameFloating(undefined, undefined), true);
  assertEquals(sameFloating({ emoji: "thumbs_up", count: 1 }, undefined), false);
  assertEquals(
    sameFloating({ emoji: "thumbs_up", count: 1 }, { emoji: "thumbs_up", count: 1 }),
    true,
  );
  assertEquals(
    sameFloating({ emoji: "thumbs_up", count: 1 }, { emoji: "thumbs_up", count: 2 }),
    false,
  );
  assertEquals(sameFloating({ emoji: "thumbs_up", count: 1 }, { emoji: "fire", count: 1 }), false);
});

Deno.test("samePresence: a new floating emoji or bring is a change, the same is not", () => {
  const base = [entry("a", { emoji: "thumbs_up", count: 1 })];
  assertEquals(samePresence(base, [entry("a", { emoji: "thumbs_up", count: 2 })]), false);
  assertEquals(samePresence(base, [entry("a", { emoji: "thumbs_up", count: 1 })]), true);
  const brought = [{ ...entry("a"), bring: { everyone: true, sessions: [] } }];
  assertEquals(samePresence([entry("a")], brought), false);
  assertEquals(
    samePresence(brought, [{ ...entry("a"), bring: { everyone: true, sessions: [] } }]),
    true,
  );
  // Order counts: the same people in another order are drawn again.
  assertEquals(samePresence([entry("a"), entry("b")], [entry("b"), entry("a")]), false);
  const lost = [{ ...entry("a"), cursor: { x: Number.NaN, y: 0 } }];
  assertEquals(samePresence(lost, [{ ...entry("a"), cursor: { x: Number.NaN, y: 0 } }]), true);
});

Deno.test("samePresence: hostile: prototype names as sessions are plain people", () => {
  const peers = PROTOTYPE_WORDS.map((word) => entry(word));
  assertEquals(samePresence(peers, PROTOTYPE_WORDS.map((word) => entry(word))), true);
  assertEquals(samePresence(peers, peers.slice(1)), false);
});
