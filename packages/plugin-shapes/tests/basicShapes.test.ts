/**
 * @module
 * The outlines the public alpha offers (fiveStars 30, ADR-0421): exactly the reference whiteboard's
 * nine basic shapes, every other outline's rail choice and Switch type choice marked with the held
 * feature, and the registry's check refusing a switch, a restyle or a pasted style into a held
 * outline while the feature is held, and nothing else. Hostile: prototype names, getters,
 * look-alike outlines and a connector's route, which is named `shape` too. Adapted from the alpha
 * list lane's tests.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { SHAPE_TYPES } from "@notorious/model/blocks";
import {
  BASIC_SHAPE_TYPES,
  isBasicShape,
  LIBRARY_OUTLINES,
  LIBRARY_OUTLINES_REFUSAL,
  outlinesNamed,
  SHAPES_COMMANDS,
} from "../commands.ts";
import { SHAPE_CHOICES } from "../src/shapeToolChoices.ts";
import { SHAPE_TYPE_CHOICES } from "../src/shapeToolbar.ts";

Deno.test("the alpha's outlines are the reference whiteboard's nine basic shapes", () => {
  assertEquals([...BASIC_SHAPE_TYPES].sort(), [
    "circle",
    "parallelogram",
    "rectangle",
    "rhombus",
    "right_arrow",
    "round_rectangle",
    "star",
    "triangle",
    "wedge_round_rectangle_callout",
  ]);
  for (const shape of SHAPE_TYPES) {
    if (/^(bpmn|uml|network|wireframe|flow_chart)_/.test(shape)) {
      assert(!isBasicShape(shape), shape);
    }
  }
});

Deno.test("every rail and Switch type choice past the nine names the held feature", () => {
  assertEquals(SHAPE_CHOICES.length, SHAPE_TYPES.length);
  for (const choice of [...SHAPE_CHOICES, ...SHAPE_TYPE_CHOICES]) {
    assertEquals(choice.feature, isBasicShape(choice.id) ? undefined : LIBRARY_OUTLINES, choice.id);
  }
  const flyout = SHAPE_CHOICES.filter((choice) => choice.flyout !== false).map((one) => one.id);
  assert(flyout.length > 0 && flyout.every(isBasicShape), "the flyout's shapes are basic");
});

Deno.test("hostile: only an outline's own name is basic", () => {
  const lookAlike = `rect${String.fromCodePoint(0x430)}ngle`;
  for (const odd of [...PROTOTYPE_WORDS, ...VALUE_EDGES, lookAlike, "Rectangle", "rectangle "]) {
    assert(!isBasicShape(odd), typeof odd === "string" ? odd : typeof odd);
  }
});

Deno.test("the edits that choose an outline name it, and no other edit does", () => {
  assertEquals(outlinesNamed("board.shape.switch", { ids: ["a"], shape: "bpmn_task" }), [
    "bpmn_task",
  ]);
  assertEquals(outlinesNamed("board.block.style", { ids: ["a"], patch: { shape: "can" } }), [
    "can",
  ]);
  assertEquals(outlinesNamed("board.style.paste", { ids: ["a"], style: { shape: "cloud" } }), [
    "cloud",
  ]);
  // A connector's route is its style's `shape` and never an outline; a block made whole is let in.
  assertEquals(outlinesNamed("board.connector.add", { style: { shape: "elbowed" } }), []);
  const block = { id: "b", kind: "shape", x: 0, y: 0, w: 1, h: 1, style: { shape: "bpmn_task" } };
  assertEquals(outlinesNamed("board.block.add", { block }), []);
  assertEquals(outlinesNamed("board.block.style", { ids: ["a"], patch: { fill: "red" } }), []);
});

Deno.test("hostile: a getter, a prototype name or a value where the outline should be names nothing", () => {
  const getter = {
    get shape(): string {
      throw new TypeError("a getter");
    },
  };
  assertEquals(outlinesNamed("board.shape.switch", getter), []);
  for (const odd of [...VALUE_EDGES, ...PROTOTYPE_WORDS.map((word) => ({ [word]: "bpmn_task" }))]) {
    assertEquals(outlinesNamed("board.shape.switch", odd), []);
    assertEquals(outlinesNamed("board.block.style", { patch: odd }), []);
  }
  for (const name of PROTOTYPE_WORDS) assertEquals(outlinesNamed(name, { shape: "x" }), []);
});

Deno.test("the registry refuses a held outline by name while held, and not once it is open", () => {
  const held = createPluginRegistry(new PluginHost({ everyPluginOn: true }), [SHAPES_COMMANDS]);
  const into = (shape: string) => ({ ids: ["a"], shape });
  const refused = held.refusal("board.shape.switch", into("flow_chart_process"));
  assert(
    refused?.includes('"flow_chart_process" is held back until a later release'),
    refused ?? "",
  );
  assert(held.refusal("board.block.style", { ids: ["a"], patch: { shape: "can" } }) !== null);
  assert(held.refusal("board.style.paste", { ids: ["a"], style: { shape: "uml_actor" } }) !== null);
  for (const shape of BASIC_SHAPE_TYPES) {
    assertEquals(held.refusal("board.shape.switch", into(shape)), null, shape);
  }
  const block = { id: "b", kind: "shape", x: 0, y: 0, w: 1, h: 1, style: { shape: "bpmn_task" } };
  assertEquals(held.refusal("board.block.add", { block }), null, "an import's shape is kept");
  const open = createPluginRegistry(
    new PluginHost({ everyPluginOn: true, openUnreleased: true }),
    [SHAPES_COMMANDS],
  );
  assertEquals(open.refusal("board.shape.switch", into("bpmn_task")), null);
});

Deno.test("the refusal answers for the host it is handed, and refuses nothing for a non-edit", () => {
  const host = new PluginHost({ everyPluginOn: true });
  assert(LIBRARY_OUTLINES_REFUSAL(host, "board.shape.switch", { shape: "bpmn_lane" }) !== null);
  assertEquals(LIBRARY_OUTLINES_REFUSAL(host, "app.tool.set", { shape: "bpmn_lane" }), null);
  const open = new PluginHost({ everyPluginOn: true, openUnreleased: true });
  assertEquals(LIBRARY_OUTLINES_REFUSAL(open, "board.shape.switch", { shape: "bpmn_lane" }), null);
});

Deno.test("a vault holding every outline opens unchanged while the library is held (#2736)", () => {
  const held = createPluginRegistry(new PluginHost({ everyPluginOn: true }), [SHAPES_COMMANDS]);
  assertEquals(SHAPE_TYPES.length, 124, "the library has 124 outlines");
  for (const shape of SHAPE_TYPES) {
    const block = { id: "b", kind: "shape", x: 0, y: 0, w: 1, h: 1, style: { shape } };
    assertEquals(held.refusal("board.block.add", { block }), null, `${shape} is kept as stored`);
  }
  const offered = SHAPE_TYPES.filter((shape) => isBasicShape(shape));
  assertEquals(offered.length, 9, "only the nine are offered");
});
