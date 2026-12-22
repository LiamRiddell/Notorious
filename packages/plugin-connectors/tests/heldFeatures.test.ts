/**
 * @module
 * The connectors' held values (ADR-0421, fiveStars 30): while held, `board.connector.style` that
 * writes a flow and `board.block.remove` with `reconnect` are refused by name, every other style
 * and removal goes through, and with the developer switch both go through. Hostile: a getter, a
 * prototype name and values that are not objects read as nothing.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { PluginHost } from "@notorious/plugins";
import { CONNECTORS_REFUSAL } from "../src/heldFeatures.ts";

/**
 * A shipped app's host with the connectors on, and a development run's.
 */
const SHIPPED = new PluginHost({ everyPluginOn: true });
const OPEN = new PluginHost({ everyPluginOn: true, openUnreleased: true });

Deno.test("held, a flow written through board.connector.style is refused by name", () => {
  for (const flow of ["forward", "backward", "none"]) {
    const refused = CONNECTORS_REFUSAL(SHIPPED, "board.connector.style", {
      ids: ["c1"],
      patch: { flow },
    });
    assertStringIncludes(refused ?? "", "flow animation is held back until a later release");
  }
  const color = { ids: ["c1"], patch: { color: "red", width: 2 } };
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.connector.style", color), null);
});

Deno.test("held, a removal that reconnects is refused, and a plain removal goes through", () => {
  const reconnect = { id: "b1", reconnect: true };
  assertStringIncludes(
    CONNECTORS_REFUSAL(SHIPPED, "board.block.remove", reconnect) ?? "",
    "Delete and reconnect is held back",
  );
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.remove", { id: "b1" }), null);
  assertEquals(
    CONNECTORS_REFUSAL(SHIPPED, "board.block.remove", { id: "b1", reconnect: false }),
    null,
  );
});

Deno.test("the developer switch lets both through", () => {
  assertEquals(
    CONNECTORS_REFUSAL(OPEN, "board.connector.style", { patch: { flow: "forward" } }),
    null,
  );
  assertEquals(CONNECTORS_REFUSAL(OPEN, "board.block.remove", { id: "b1", reconnect: true }), null);
});

Deno.test("hostile: a getter, a prototype name and odd values read as nothing", () => {
  let ran = false;
  const getter = {
    get patch() {
      ran = true;
      return { flow: "forward" };
    },
  };
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.connector.style", getter), null);
  assert(!ran, "no getter runs");
  const inherited = Object.create({ flow: "forward" });
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.connector.style", { patch: inherited }), null);
  for (const value of [...VALUE_EDGES, ...PROTOTYPE_WORDS]) {
    assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.connector.style", value), null);
    assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.remove", value), null);
  }
  // Another command that writes a field named flow is not this check's.
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.style", { patch: { flow: "x" } }), null);
});

Deno.test("held, a block put into the middle of a line is refused, and one put at its end goes through (ADR-0459)", () => {
  const into = (input: unknown) =>
    CONNECTORS_REFUSAL(SHIPPED, "board.connector.insert_block", input);
  for (const place of [undefined, "along"]) {
    assertStringIncludes(
      into({ id: "c1", kind: "sticky", ...(place === undefined ? {} : { place }) }) ?? "",
      "Putting a block into the middle of a line is held back until a later release",
    );
  }
  assertEquals(into({ id: "c1", kind: "sticky", place: "end" }), null);
  // A place no build names is the schema's to refuse by name, not the hold's.
  for (const place of ["middle", "End", "", 5, null, {}, [], "__proto__", "\u0435nd"]) {
    assertEquals(into({ id: "c1", kind: "sticky", place }), null, String(place));
  }
  // With the developer switch, both places go through.
  const open = (place: string) =>
    CONNECTORS_REFUSAL(OPEN, "board.connector.insert_block", { id: "c1", kind: "sticky", place });
  assertEquals([open("along"), open("end")], [null, null]);
});

Deno.test("hostile: a place read through a getter or a prototype is no place, so the hold stands", () => {
  let ran = false;
  const getter = {
    get place() {
      ran = true;
      return "end";
    },
  };
  assertStringIncludes(
    CONNECTORS_REFUSAL(SHIPPED, "board.connector.insert_block", getter) ?? "",
    "held back",
  );
  assert(!ran, "no getter runs");
  const inherited = Object.create({ place: "end" });
  assertStringIncludes(
    CONNECTORS_REFUSAL(SHIPPED, "board.connector.insert_block", inherited) ?? "",
    "held back",
  );
});

Deno.test("held, a block added or styled as a mind map's root is refused by name", () => {
  const root = { id: "r", kind: "shape", style: { mapRoot: true } };
  const inputs: [string, unknown][] = [
    ["board.block.add", { block: root }],
    ["board.block.add_many", { blocks: [{ id: "a" }, root] }],
    ["board.block.style", { ids: ["r"], patch: { mapRoot: true } }],
  ];
  for (const [name, input] of inputs) {
    assertStringIncludes(CONNECTORS_REFUSAL(SHIPPED, name, input) ?? "", "feature.unreleased");
    assertEquals(CONNECTORS_REFUSAL(OPEN, name, input), null, name);
  }
});

Deno.test("held, a root hidden past the first thousand blocks of a list is still refused", () => {
  const long = { blocks: [...Array(5000).fill({ id: "x" }), { style: { mapRoot: true } }] };
  assertStringIncludes(
    CONNECTORS_REFUSAL(SHIPPED, "board.block.add_many", long) ?? "",
    "feature.unreleased",
  );
});

Deno.test("held, a paste of a stored map and its other edits are never refused", () => {
  const root = { id: "r", kind: "shape", style: { mapRoot: true, mapLayout: "right_tree" } };
  const fragment = { format: "notorious.fragment", blocks: [root, { id: "a" }], connectors: [] };
  const edits: [string, unknown][] = [
    ["board.blocks.paste", { fragment }],
    ["board.block.duplicate", { ids: ["r"] }],
    ["board.block.move", { ids: ["r"], dx: 10, dy: 0 }],
    ["board.block.remove", { id: "r" }],
    ["board.block.resize", { id: "r", w: 300, h: 120 }],
    ["board.block.rename", { id: "r", title: "Topic" }],
    ["board.block.style", { ids: ["r"], patch: { fill: "yellow" } }],
    ["board.block.style", { ids: ["r"], patch: { mapRoot: false } }],
  ];
  for (const [name, input] of edits) {
    assertEquals(CONNECTORS_REFUSAL(SHIPPED, name, input), null, name);
  }
});

Deno.test("held, a block that is no map root goes through, and hostile input reads as nothing", () => {
  const plain = { block: { id: "s", kind: "shape", style: { mapRoot: false } } };
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.add", plain), null);
  for (const word of PROTOTYPE_WORDS) {
    const hostile = { [word]: { mapRoot: true } };
    assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.add", hostile), null);
  }
  for (const value of VALUE_EDGES) {
    assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.add", value), null);
  }
  // A getter that would answer true is never run.
  const sly = { block: { style: Object.defineProperty({}, "mapRoot", { get: () => true }) } };
  assertEquals(CONNECTORS_REFUSAL(SHIPPED, "board.block.add", sly), null);
});
