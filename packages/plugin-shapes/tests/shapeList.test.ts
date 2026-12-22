/**
 * @module
 * Tests for `board.shape.list` and its MCP tool `board_shape_list` (#1895, ../src/shapeList.ts):
 * it lists exactly the outlines offered, the nine while the shape library is held and every
 * outline once it is open, each with its English name, its category and its keywords; it narrows
 * by category and by ids; and it refuses prototype names, oversized input and script-shaped text
 * by the field that holds them, reading nothing of the board.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  createPluginRegistry,
  InputError,
  NO_VAULT_BOARDS,
  type RequestCommand,
  toolName,
} from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { SHAPE_TYPES } from "@notorious/protocol";
import { englishShapeName, SHAPES_COMMANDS } from "../commands.ts";
import { BASIC_SHAPE_TYPES } from "../src/basicShapes.ts";
import { shapeName } from "../src/shapeToolChoices.ts";
import { type ListedOutline, listedOutlines } from "../src/shapeList.ts";

/**
 * A board's answer to a read of no block, which the list never reads.
 */
const REPLY = { type: "blocks", id: 1, board: "b", seq: 0, blocks: [], connectors: [] } as const;

/**
 * The list command of a registry that follows a host with the library held, or open.
 */
function listOf(open: boolean) {
  const host = new PluginHost({ everyPluginOn: true, openUnreleased: open });
  const registry = createPluginRegistry(host, [SHAPES_COMMANDS]);
  const command = registry.get("board.shape.list");
  assert(command?.kind === "request", "the list is a read of the board");
  return { registry, command };
}

/**
 * What the list answers for `input`, as the gateway asks it with the registry's features.
 */
function answer(open: boolean, input: unknown): readonly ListedOutline[] {
  const { registry, command } = listOf(open);
  const read = command.input.read(input, "arguments");
  const answered = runAnswer(command, read, REPLY, (id) => registry.featureIsOn(id));
  assert(answered.ok, "the list answers");
  const outlines = answered.value["outlines"];
  assert(Array.isArray(outlines), "a list of outlines");
  assertEquals(answered.value["total"], outlines.length);
  return outlines;
}

/**
 * Runs a request command's answer, which every read with one has.
 */
function runAnswer(
  command: RequestCommand,
  input: unknown,
  reply: Parameters<NonNullable<RequestCommand["answer"]>>[1],
  features: (id: string) => boolean,
) {
  const run = command.answer;
  assert(run !== undefined, "the list answers from the catalog");
  return run(input, reply, NO_VAULT_BOARDS, undefined, features);
}

Deno.test("board.shape.list: the nine while the library is held, every outline once it is open", () => {
  const held = answer(false, {});
  assertEquals(held.map((outline) => outline.id), [...BASIC_SHAPE_TYPES]);
  const open = answer(true, {});
  assertEquals(new Set(open.map((outline) => outline.id)), new Set(SHAPE_TYPES));
  assertEquals(open.length, SHAPE_TYPES.length);
  // The nine come first, then the rest.
  assertEquals(open.slice(0, 9).map((outline) => outline.id), [...BASIC_SHAPE_TYPES]);
  assertEquals(toolName("board.shape.list"), "board_shape_list");
  assertEquals(listOf(false).command.effect, "read");
  assertEquals(listOf(false).command.request({}), { type: "read", blocks: [] });
});

Deno.test("board.shape.list: each outline has its English name, category and keywords", () => {
  const open = answer(true, {});
  const circle = open.find((outline) => outline.id === "circle");
  assertEquals(circle, {
    id: "circle",
    name: "Oval",
    category: "Basic",
    keywords: ["circle", "ellipse", "round"],
  });
  assertEquals(open.find((outline) => outline.id === "flow_chart_magnetic_disk")?.name, "Database");
  assertEquals(open.find((outline) => outline.id === "bpmn_task_user")?.name, "User task");
  // The core's English is the person's English, for every outline.
  for (const outline of open) assertEquals(outline.name, shapeName(outline.id), outline.id);
  for (const shape of SHAPE_TYPES) assert(!/[_{}]/.test(englishShapeName(shape)), shape);
  // A summary an agent reads, one line an outline.
  const { registry, command } = listOf(false);
  const answered = runAnswer(command, {}, REPLY, (id) => registry.featureIsOn(id));
  assert(answered.ok && answered.summary?.startsWith("9 outlines:\nrectangle: Rectangle (Basic)"));
});

Deno.test("board.shape.list: narrowed by category and by ids; a held outline stays out when named", () => {
  assertEquals(answer(true, { category: "UML" }).length, 9);
  assertEquals(answer(false, { category: "Flowchart" }), []);
  const named = answer(false, { outlines: ["star", "bpmn_lane", "rhombus"] });
  assertEquals(named.map((outline) => outline.id), ["rhombus", "star"]);
  assertEquals(
    answer(true, { outlines: ["bpmn_lane"], category: "BPMN" }).map((outline) => outline.id),
    ["bpmn_lane"],
  );
  assertEquals(answer(true, { outlines: ["bpmn_lane"], category: "Basic" }), []);
  // The pure list, called with the library's state alone, agrees.
  assertEquals(listedOutlines({}, false, String).length, 9);
});

Deno.test("board.shape.list: a registry with no feature check lists the nine, never more", () => {
  const command = SHAPES_COMMANDS.commands.find((each) => each.name === "board.shape.list");
  assert(command?.kind === "request");
  const answered = command.answer?.({}, REPLY, NO_VAULT_BOARDS);
  assert(answered?.ok === true);
  assertEquals(Reflect.get(answered.value, "total"), 9);
});

Deno.test("board.shape.list: hostile: prototype names, oversized input and script refused by name", async () => {
  const { command } = listOf(true);
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const category = assertThrows(
        () => command.input.read({ category: word }, "arguments"),
        InputError,
      );
      assert(category.message.includes("category"), category.message);
      const outline = assertThrows(
        () => command.input.read({ outlines: [word] }, "arguments"),
        InputError,
      );
      assert(outline.message.includes("outlines"), outline.message);
    }
    // A field the list does not take, a prototype key among them, is refused by its name.
    const extra = JSON.parse('{"__proto__": {"polluted": true}, "query": "x"}');
    assertThrows(() => command.input.read(extra, "arguments"), InputError);
  });
  // More ids than there are outlines, or one twice, is refused; so is an empty list.
  const many = [...SHAPE_TYPES, "rectangle"];
  assertThrows(() => command.input.read({ outlines: many }, "arguments"), InputError, "outlines");
  assertThrows(() => command.input.read({ outlines: ["star", "star"] }, "arguments"), InputError);
  assertThrows(() => command.input.read({ outlines: [] }, "arguments"), InputError);
  assertThrows(() => command.input.read("x".repeat(100_000), "arguments"), InputError);
  // A look-alike of a real id is not that id.
  assertThrows(() => command.input.read({ outlines: ["stаr"] }, "arguments"), InputError);
});
