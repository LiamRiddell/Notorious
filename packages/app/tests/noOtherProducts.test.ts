/**
 * @module
 * No message in the English catalog names another product (ADR-0656): the core messages and every
 * lazy slice are what a person reads, so each describes what Notorious does in its own words. The
 * names are listed once, in `tools/otherProducts.ts`.
 */
import { assert, assertEquals } from "@std/assert";
import { mentionsIn } from "#other-products";
import { CORE_MESSAGES } from "../src/messages/core.ts";
import { ENGLISH } from "../src/messages/english.ts";
import { LAZY_MESSAGES } from "../src/messages/lazy.ts";

Deno.test("no other product: no English message, core or lazy, names one", () => {
  const entries = Object.entries(ENGLISH);
  assert(entries.length > 1_000, "the whole of English is read");
  assertEquals(mentionsIn(entries), []);
});

Deno.test("no other product: each core and lazy slice is read on its own too", () => {
  const slices: [string, Readonly<Record<string, string>>][] = [
    ["core", CORE_MESSAGES],
    ...Object.entries(LAZY_MESSAGES),
  ];
  for (const [name, messages] of slices) {
    assertEquals(mentionsIn(Object.entries(messages)), [], name);
  }
});
