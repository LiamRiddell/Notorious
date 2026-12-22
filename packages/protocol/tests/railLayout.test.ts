/**
 * @module
 * Reading the rail layout a vault stores (ADR-0465): a layout, none, a later version, and every
 * hostile shape reading as damaged without a crash.
 */
import { assert, assertEquals } from "@std/assert";
import {
  MAX_PINNED_TOOLS,
  RAIL_LAYOUT_ANSWER,
  railLayoutOfAnswer,
  readRailLayout,
} from "../module.ts";
import { check } from "@notorious/validation";

Deno.test("readRailLayout: nothing stored is none", () => {
  assertEquals(readRailLayout(undefined), { state: "none" });
  assertEquals(readRailLayout(null), { state: "none" });
});

Deno.test("readRailLayout: version 1 with ids is a layout, in order", () => {
  assertEquals(readRailLayout({ version: 1, pinned: ["select", "text"] }), {
    state: "layout",
    pinned: ["select", "text"],
  });
});

Deno.test("readRailLayout: a later version is newer, whatever else it holds", () => {
  assertEquals(readRailLayout({ version: 2, pinned: [1, 2, 3] }), { state: "newer" });
  assertEquals(readRailLayout({ version: 99, other: true }), { state: "newer" });
});

Deno.test("readRailLayout: hostile values are damaged and never throw", () => {
  const huge = Array.from({ length: MAX_PINNED_TOOLS + 1 }, (_, at) => `tool${at}`);
  const withProto = JSON.parse('{"version":1,"pinned":[],"__proto__":{"polluted":true}}');
  for (
    const bad of [
      "text",
      7,
      [],
      {},
      { version: -1, pinned: [] },
      { version: 1, pinned: huge },
      { version: 1, pinned: ["1select"] },
      { version: 1, pinned: [{ id: "select" }] },
      { version: Number.NaN, pinned: [] },
    ]
  ) {
    assertEquals(readRailLayout(bad).state, "damaged", JSON.stringify(bad));
  }
  // A stored key named like a prototype is never merged into anything: layout or damaged, no crash.
  assert(["layout", "damaged"].includes(readRailLayout(withProto).state));
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("railLayoutOfAnswer: a layout answer without a list is damaged", () => {
  assertEquals(railLayoutOfAnswer({ state: "layout" }), { state: "damaged" });
  assertEquals(railLayoutOfAnswer({ state: "layout", pinned: ["select"] }), {
    state: "layout",
    pinned: ["select"],
  });
  assertEquals(railLayoutOfAnswer({ state: "newer" }), { state: "newer" });
  assertEquals(check(RAIL_LAYOUT_ANSWER, { state: "bogus" }).ok, false);
});
