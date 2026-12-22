/**
 * Tests for the work counts of the chat's expand reading (#3169, ../scripts/chatDockProbe.ts): the
 * counts the page answers are read without trusting their shape, and the page script is valid and
 * counts what it says it counts without leaving the page changed.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import { COUNTED_EXPAND_SCRIPT, EXPAND_SCRIPT, workOf } from "../scripts/chatDockProbe.ts";

Deno.test("expand work: the finite counts are kept and nothing else", () => {
  assertEquals(workOf({ layoutReads: 4, styleReads: 2, mutations: 9, frames: 3 }), {
    layoutReads: 4,
    styleReads: 2,
    mutations: 9,
    frames: 3,
  });
  assertEquals(workOf({ layoutReads: 4, styleReads: "2", mutations: Number.NaN }), {
    layoutReads: 4,
  });
});

Deno.test("expand work: an answer that is no counts is no work, never a throw", () => {
  for (const value of VALUE_EDGES) {
    if (typeof value === "object" && value !== null && !Array.isArray(value)) continue;
    assertEquals(workOf(value), null);
  }
  for (const value of NUMERIC_EDGES) {
    assertEquals(workOf({ frames: value }) === null, !Number.isFinite(value));
  }
  assertEquals(workOf({}), null);
  assertEquals(workOf({ "__proto__": { frames: 1 } }), null);
});

const WRAPPERS = [
  "getBoundingClientRect",
  "getClientRects",
  "getComputedStyle",
  "MutationObserver",
  "defineProperty",
];

Deno.test("expand script: the timed one holds none of the counting wrappers", () => {
  const make = new Function(`return ${EXPAND_SCRIPT}`);
  assertEquals(typeof make, "function");
  for (const name of WRAPPERS) assert(!EXPAND_SCRIPT.includes(name), name);
  assert(!EXPAND_SCRIPT.includes("layoutReads"));
});

Deno.test("expand script: the counted one parses, wraps the reads and puts the page back", () => {
  const make = new Function(`return ${COUNTED_EXPAND_SCRIPT}`);
  assertEquals(typeof make, "function");
  for (const name of ["layoutReads", "styleReads", "mutations", "frames"]) {
    assert(COUNTED_EXPAND_SCRIPT.includes(name), name);
  }
  assert(COUNTED_EXPAND_SCRIPT.includes("MutationObserver"));
  assert(COUNTED_EXPAND_SCRIPT.includes("getBoundingClientRect"));
  // Every wrapped property is given back before the script ends.
  assert(COUNTED_EXPAND_SCRIPT.includes("for (const restore of undo) restore();"));
});

Deno.test("expand script: the timed one is the script before the counting was added", () => {
  assert(EXPAND_SCRIPT.includes('globalThis.notoriousChatCommand("app.chat.expand", {});'));
  assert(EXPAND_SCRIPT.includes("return { first, longest: durations.length"));
});
