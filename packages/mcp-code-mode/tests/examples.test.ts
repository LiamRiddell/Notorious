/**
 * The examples: each one an input its command's schema reads, written as a script line.
 */
import { assert, assertEquals } from "@std/assert";
import { createRegistry } from "@notorious/commands";
import { PROTOTYPE_WORDS } from "#test-kit";
import { agentCommands, exampleInput, exampleOf, sampleValue, scriptLiteral } from "../module.ts";

const commands = agentCommands(createRegistry().list());

Deno.test("examples: every core command's example reads through its own schema", () => {
  for (const command of commands) {
    command.input.read(exampleInput(command), "example");
  }
});

Deno.test("examples: a read logs its answer and a write awaits its result", () => {
  const read = commands.find((command) => command.name === "board.block.read");
  const move = commands.find((command) => command.name === "board.block.move");
  assert(read !== undefined && move !== undefined);
  assert(exampleOf(read).startsWith("console.log(await notorious.board(boardId).block.read("));
  assert(exampleOf(move).startsWith("await notorious.board(boardId).block.move({ id: "));
});

Deno.test("examples: a sample keeps to its limits", () => {
  assertEquals(sampleValue({ type: "number", minimum: 5, maximum: 9 }), 5);
  assertEquals(sampleValue({ type: "number", minimum: -5, maximum: -1 }), -1);
  assertEquals(sampleValue({ type: "number", minimum: 0, maximum: 1 }, 0, "w"), 1);
  assertEquals(sampleValue({ type: "string", pattern: "^\\d{1,10}@\\d{1,20}$" }), "1@1");
  assertEquals(sampleValue({ type: "string", enum: ["left", "right"] }), "left");
  assertEquals(
    sampleValue({ type: "array", items: { type: "string" }, minItems: 3, uniqueItems: true }),
    ["block1", "block2", "block3"],
  );
});

Deno.test("examples: hostile schema nodes give no value and never throw", () => {
  for (const node of [null, undefined, 1, "x", [], { type: "object", properties: 1 }]) {
    sampleValue(node);
  }
  // A pattern this engine cannot compile accepts no candidate.
  assertEquals(sampleValue({ type: "string", pattern: "(" }), "1");
  // A schema nested past its depth stops.
  const deep: Record<string, unknown> = { type: "object", required: ["a"], properties: {} };
  let node = deep;
  for (let index = 0; index < 20; index += 1) {
    const inner: Record<string, unknown> = { type: "object", required: ["a"], properties: {} };
    node["properties"] = { a: inner };
    node = inner;
  }
  assert(typeof sampleValue(deep) === "object");
});

Deno.test("examples: a literal quotes every name that is not an identifier", () => {
  for (const word of PROTOTYPE_WORDS) {
    const written = scriptLiteral(JSON.parse(`{${JSON.stringify(word)}: 1}`));
    assert(written.includes("1"), written);
  }
  // Characters outside printable ASCII are escapes, so a hidden or look-alike one shows.
  assertEquals(scriptLiteral("a​b\u{1F44D}"), '"a\\u{200b}b\\u{1f44d}"');
  assertEquals(
    scriptLiteral({ "a b": "</script>", ok: [1, true, null] }),
    '{ "a b": "</script>", ok: [1, true, null] }',
  );
});
