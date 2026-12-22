/**
 * @module
 * Who the board draws a cursor for (#154, ADR-0147): every cursor while cursors are shown; while
 * they are hidden a person's goes and an agent's stays, dimmed, as the agent safety rule asks.
 * Boundary: nobody, someone without a cursor. Hostile: prototype words as sessions and names.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { shownPeers } from "../src/shownPeers.ts";
import type { PresenceEntry } from "../src/types.ts";

const AYO: PresenceEntry = {
  kind: "person",
  name: "Ayo",
  session: "ayo",
  cursor: { x: 1, y: 2 },
  selection: ["a"],
};
const AGENT: PresenceEntry = {
  kind: "agent",
  name: "Research agent",
  session: "agent",
  cursor: { x: 3, y: 4 },
  selection: [],
};

Deno.test("shown peers: every cursor while cursors are shown, the same list", () => {
  const others = [AYO, AGENT];
  assertStrictEquals(shownPeers(others, true), others);
});

Deno.test("shown peers: hidden, a person's cursor goes and an agent's stays dimmed", () => {
  assertEquals(shownPeers([AYO, AGENT], false), [
    { ...AYO, cursor: null },
    { ...AGENT, dimmed: true },
  ]);
  // The person's selection is kept, for the outlines drawn in their color.
  assertEquals(shownPeers([AYO], false)[0]?.selection, ["a"]);
});

Deno.test("shown peers: boundary: nobody, and an agent without a cursor", () => {
  assertEquals(shownPeers([], false), []);
  assertEquals(shownPeers([{ ...AGENT, cursor: null }], false), [
    { ...AGENT, cursor: null, dimmed: true },
  ]);
});

Deno.test("shown peers: hostile: prototype words are ordinary sessions and names", async () => {
  await expectPrototypeUntouched(() => {
    const others = PROTOTYPE_WORDS.map((word, index): PresenceEntry => ({
      kind: index % 2 === 0 ? "agent" : "person",
      name: word,
      session: word,
      cursor: { x: index, y: index },
      selection: [word],
    }));
    const shown = shownPeers(others, false);
    assertEquals(shown.length, PROTOTYPE_WORDS.length);
    shown.forEach((peer, index) => {
      assertEquals(peer.cursor === null, index % 2 === 1);
      assertEquals(peer.dimmed === true, index % 2 === 0);
    });
  });
});
