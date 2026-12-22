/**
 * @module
 * A connector's style as it travels (ADR-0100): the caps, line, width, color and opacity a style
 * and a patch take, in shape only; the defaults a field left out reads as; and the edits that
 * carry a style.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { check } from "@notorious/validation";
import {
  CONNECTOR_CAPS,
  CONNECTOR_STYLE,
  CONNECTOR_STYLE_DEFAULTS,
  CONNECTOR_STYLE_PATCH,
  isConnectorCap,
  LINE_AVOIDS,
  LINE_FLOWS,
  LINE_JUMPS,
  resolveConnectorStyle,
  sameConnectorStyle,
} from "../module.ts";
import { BOARD_OPERATION } from "../src/collaborationMessages.ts";

Deno.test("connector style: every reference whiteboard cap, and nothing that only looks like one", () => {
  assertEquals(CONNECTOR_CAPS.length, 16);
  for (const cap of CONNECTOR_CAPS) assert(isConnectorCap(cap), cap);
  for (const cap of ["Stealth", " none", "arrow​", "аrrow", "", 3, null, ...PROTOTYPE_WORDS]) {
    assert(!isConnectorCap(cap), String(cap));
  }
});

Deno.test("connector style: a style takes each field in range, in shape", () => {
  const good = [
    {},
    { startCap: "erd_many", endCap: "none" },
    { stroke: "dotted", width: 1 },
    { width: 24, opacity: 0 },
    { color: "light_blue" },
    { color: "#ABC" },
  ];
  for (const style of good) assert(check(CONNECTOR_STYLE, style).ok, JSON.stringify(style));
  // A hex code is read into its one form.
  const read = check(CONNECTOR_STYLE, { color: "#ABC" });
  assert(read.ok);
  assertEquals(read.value.color, "#aabbcc", "a hex code in its one form");
  // Out of range, not a number, an unknown name or field, and a value that is no style.
  const bad = [
    { width: 0 },
    { width: 24.5 },
    { width: Number.NaN },
    { width: Number.NEGATIVE_INFINITY },
    { opacity: -0.1 },
    { stroke: "double" },
    { color: "red;}" },
    { color: "#12345" },
    { color: "x".repeat(25) },
    { endCap: "__proto__" },
    { startCap: null },
    { other: 1 },
    "solid",
    null,
  ];
  for (const style of bad) assert(!check(CONNECTOR_STYLE, style).ok, JSON.stringify(style));
});

Deno.test("connector style: a patch resets a field with null", () => {
  const read = check(CONNECTOR_STYLE_PATCH, { width: null, endCap: "diamond" });
  assert(read.ok);
  assertEquals(read.value, { width: null, endCap: "diamond" });
  assert(!check(CONNECTOR_STYLE_PATCH, { width: 30 }).ok);
});

Deno.test("connector style: a field left out reads as its default", () => {
  assertEquals(resolveConnectorStyle(undefined), CONNECTOR_STYLE_DEFAULTS);
  assertEquals(resolveConnectorStyle({ width: 8 }), { ...CONNECTOR_STYLE_DEFAULTS, width: 8 });
  assertEquals(CONNECTOR_STYLE_DEFAULTS.endCap, "stealth");
  assertEquals(CONNECTOR_STYLE_DEFAULTS.startCap, "none");
  assert(sameConnectorStyle(undefined, {}));
  assert(sameConnectorStyle({ width: 2 }, { width: 2 }));
  assert(!sameConnectorStyle({ width: 2 }, {}), "a default set is not a default left out");
});

Deno.test("connector style: the edits that carry one", () => {
  for (
    const edit of [
      { action: "line", id: "c1", style: { width: 4, color: null } },
      { action: "reverse", id: "c1" },
      { action: "connect", id: "c1", from: "a", to: "b", style: { endCap: "none" } },
    ]
  ) assert(check(BOARD_OPERATION, edit).ok, JSON.stringify(edit));
  for (
    const edit of [
      { action: "line", id: "c1", style: { width: 99 } },
      { action: "line", id: "c1" },
      { action: "reverse", id: "__proto__!" },
      { action: "connect", id: "c1", from: "a", to: "b", style: { endCap: "spiral" } },
    ]
  ) assert(!check(BOARD_OPERATION, edit).ok, JSON.stringify(edit));
});

Deno.test("connector style: flow takes none, forward or backward and nothing that looks like them (#514)", () => {
  assertEquals(LINE_FLOWS, ["none", "forward", "backward"]);
  assertEquals(CONNECTOR_STYLE_DEFAULTS.flow, "none");
  assertEquals(resolveConnectorStyle({ flow: "backward" }).flow, "backward");
  assertEquals(resolveConnectorStyle({}).flow, "none");
  for (const flow of LINE_FLOWS) {
    assert(check(CONNECTOR_STYLE, { flow }).ok, flow);
    assert(check(CONNECTOR_STYLE_PATCH, { flow }).ok, flow);
  }
  // A patch resets it with null; a style does not take null.
  assert(check(CONNECTOR_STYLE_PATCH, { flow: null }).ok);
  assert(!check(CONNECTOR_STYLE, { flow: null }).ok);
  const bad = [
    "Forward",
    " forward",
    "forward​",
    "fоrward",
    "‮forward",
    "true",
    "",
    true,
    1,
    ["forward"],
    { flow: "forward" },
    ...PROTOTYPE_WORDS,
  ];
  for (const flow of bad) {
    assert(!check(CONNECTOR_STYLE, { flow }).ok, JSON.stringify(flow));
    assert(!check(CONNECTOR_STYLE_PATCH, { flow }).ok, JSON.stringify(flow));
  }
  assert(sameConnectorStyle({ flow: "forward" }, { flow: "forward" }));
  assert(!sameConnectorStyle({ flow: "forward" }, {}));
});

Deno.test("connector style: jumps take off or on and nothing that looks like them (#165)", () => {
  assertEquals(LINE_JUMPS, ["off", "on"]);
  assertEquals(CONNECTOR_STYLE_DEFAULTS.jumps, "off");
  assertEquals(resolveConnectorStyle({ jumps: "on" }).jumps, "on");
  assertEquals(resolveConnectorStyle({}).jumps, "off");
  for (const jumps of LINE_JUMPS) {
    assert(check(CONNECTOR_STYLE, { jumps }).ok, jumps);
    assert(check(CONNECTOR_STYLE_PATCH, { jumps }).ok, jumps);
  }
  assert(check(CONNECTOR_STYLE_PATCH, { jumps: null }).ok);
  assert(!check(CONNECTOR_STYLE, { jumps: null }).ok);
  for (const jumps of [...PROTOTYPE_WORDS, "On", "on ", "оn", "true", "", 1, true, {}]) {
    assert(!check(CONNECTOR_STYLE, { jumps }).ok, String(jumps));
    assert(!check(CONNECTOR_STYLE_PATCH, { jumps }).ok, String(jumps));
  }
});

Deno.test("connector style: avoid takes off or on and nothing that looks like them (#522)", () => {
  assertEquals(LINE_AVOIDS, ["off", "on"]);
  assertEquals(CONNECTOR_STYLE_DEFAULTS.avoid, "off");
  assertEquals(resolveConnectorStyle({ avoid: "on" }).avoid, "on");
  assertEquals(resolveConnectorStyle({}).avoid, "off");
  for (const avoid of LINE_AVOIDS) {
    assert(check(CONNECTOR_STYLE, { avoid }).ok, avoid);
    assert(check(CONNECTOR_STYLE_PATCH, { avoid }).ok, avoid);
  }
  assert(check(CONNECTOR_STYLE_PATCH, { avoid: null }).ok);
  assert(!check(CONNECTOR_STYLE, { avoid: null }).ok);
  for (const avoid of [...PROTOTYPE_WORDS, "On", "on ", "\u043en", "true", "", 1, true, {}]) {
    assert(!check(CONNECTOR_STYLE, { avoid }).ok, String(avoid));
    assert(!check(CONNECTOR_STYLE_PATCH, { avoid }).ok, String(avoid));
  }
  assert(!sameConnectorStyle({ avoid: "on" }, {}));
});
