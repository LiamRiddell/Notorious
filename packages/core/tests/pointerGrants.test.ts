/**
 * @module
 * The core strips `grants` from everything an agent sends (ADR-0404 §2, #1663), so an agent can
 * never vouch for an asset; every other message goes on as it was sent.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { withoutGrants } from "../src/pointerGrants.ts";

const GRANTS = [{ asset: "01JB8Q6Z3V4K5M6N7P8Q9R0S1A", type: "dataset" }];

Deno.test("pointer grants: an agent's run loses its grants and keeps everything else", () => {
  const run = { type: "run", id: 4, board: "b", commands: [], note: null, grants: GRANTS };
  assertEquals(withoutGrants(run), { type: "run", id: 4, board: "b", commands: [], note: null });
  // A message with no grants is the same object, and a non-object goes on as it is.
  const plain = { type: "run", id: 5 };
  assertStrictEquals(withoutGrants(plain), plain);
  for (const value of [null, 7, "grants", [GRANTS], undefined]) {
    assertStrictEquals(withoutGrants(value), value);
  }
});

Deno.test("pointer grants: a grant hidden under any key spelling or a prototype name is still dropped or never read", () => {
  // An empty or falsy grants field is dropped all the same.
  for (const grants of [[], null, 0, "", false]) {
    assertEquals(withoutGrants({ type: "run", grants }), { type: "run" });
  }
  for (const word of PROTOTYPE_WORDS) {
    const hostile = JSON.parse(`{"type":"run","${word}":{"grants":[]},"grants":[1]}`);
    const sent = Object(withoutGrants(hostile));
    assertEquals(Object.hasOwn(sent, "grants"), false, word);
  }
});

Deno.test("pointer grants: an agent's run loses a group link too, so it never ties itself to another document", () => {
  const link = { group: "0123456789abcdef0123456789abcdef", deps: [] };
  const run = { type: "run", id: 6, board: "b", commands: [], note: null, link, grants: GRANTS };
  assertEquals(withoutGrants(run), { type: "run", id: 6, board: "b", commands: [], note: null });
  assertEquals(withoutGrants({ type: "run", link: null }), { type: "run" });
});

Deno.test("pointer grants: an agent's hello loses `grouped`, so it never has the board take a link from it (ADR-0505)", () => {
  const hello = { type: "hello", id: 1, protocol: 66, writer: { kind: "agent", name: "Sam" } };
  assertEquals(withoutGrants({ ...hello, grouped: true }), hello);
  // Whatever it is set to, and whatever else is hidden beside it, it is dropped.
  for (const grouped of [true, false, "true", 1, null, {}, ["x"]]) {
    assertEquals(withoutGrants({ ...hello, grouped }), hello);
  }
  for (const word of PROTOTYPE_WORDS) {
    const hostile = JSON.parse(`{"type":"hello","${word}":{"grouped":true},"grouped":true}`);
    assertEquals(Object.hasOwn(Object(withoutGrants(hostile)), "grouped"), false, word);
  }
});

Deno.test("pointer grants: an agent's hello loses `holder` too, so it never acts under another session's locks (ADR-0505)", () => {
  const hello = { type: "hello", id: 1, protocol: 67, writer: { kind: "agent", name: "Sam" } };
  assertEquals(withoutGrants({ ...hello, grouped: true, holder: "s12" }), hello);
  for (const holder of ["s12", "", null, {}, ["s1"], 7]) {
    assertEquals(withoutGrants({ ...hello, holder }), hello);
  }
});
