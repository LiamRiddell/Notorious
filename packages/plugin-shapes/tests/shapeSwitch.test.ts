/**
 * @module
 * Tests of `board.shape.switch`'s plan (#114): every outline to every other is one `style` edit
 * setting `shape` alone; a shape already of the outline is left out; an outline from a newer build
 * switches to a rectangle; a block that is not there or not a shape refuses the whole switch; and
 * hostile inputs (prototype ids, look-alike outline names, too many ids) are refused by schema.
 * The switch is the shapes plugin's command, handed to every registry the app composes; its plan
 * against a real board is in `apps/desktop/tests/shapeSwitchCommand.test.ts`.
 */
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CommandError, createRegistry, InputError } from "@notorious/commands";
import { SHAPE_TYPES } from "@notorious/protocol";
import { planShapeSwitch, SHAPES_COMMANDS, type SwitchSource } from "../commands.ts";

const registry = createRegistry([SHAPES_COMMANDS]);

/**
 * A source holding the blocks given, by id: each a kind and the outline it stores.
 */
function source(blocks: Readonly<Record<string, [string, unknown]>>): SwitchSource {
  const held = new Map(Object.entries(blocks));
  return {
    blockOf: (id) => {
      const block = held.get(id);
      return block === undefined ? undefined : { kind: block[0], storedShape: block[1] };
    },
  };
}

Deno.test("shape switch: every outline to every other is one style edit setting shape alone", () => {
  for (const from of SHAPE_TYPES) {
    for (const to of SHAPE_TYPES) {
      const plan = planShapeSwitch(source({ s: ["shape", from] }), ["s"], to);
      assertEquals(
        plan,
        from === to ? [] : [{ action: "style", id: "s", style: { shape: to } }],
        `${from} to ${to}`,
      );
    }
  }
});

Deno.test("shape switch: a mixed selection switches the ones not already that outline", () => {
  const blocks = source({
    oval: ["shape", "circle"],
    plain: ["shape", undefined],
    star: ["shape", "star"],
    future: ["shape", "blob_of_the_future"],
  });
  const plan = planShapeSwitch(blocks, ["oval", "plain", "star", "future"], "rectangle");
  assertEquals(plan.map((edit) => "id" in edit ? edit.id : ""), ["oval", "star", "future"]);
  // One frozen patch shared by every edit.
  const [first, second] = plan;
  if (first?.action !== "style" || second?.action !== "style") throw new Error("not styles");
  assertEquals(first.style === second.style, true);
  assertEquals(Object.isFrozen(first.style), true);
  // A shape storing no outline is already a rectangle.
  assertEquals(planShapeSwitch(blocks, ["plain"], "rectangle"), []);
});

Deno.test("shape switch: a block not there, or not a shape, refuses the whole switch", () => {
  const blocks = source({ s: ["shape", undefined], n: ["note", undefined] });
  const missing = assertThrows(
    () => planShapeSwitch(blocks, ["s", "gone"], "circle"),
    CommandError,
    "no block gone",
  );
  assertEquals(missing.reason, "missing");
  const note = assertThrows(
    () => planShapeSwitch(blocks, ["s", "n"], "circle"),
    CommandError,
    "is a note, not a shape",
  );
  assertEquals(note.reason, "bad_block");
  const odd = assertThrows(
    () => planShapeSwitch(source({ x: ["wormhole", 1] }), ["x"], "star"),
    CommandError,
    "not a shape",
  );
  assertEquals(odd.reason, "bad_block");
});

Deno.test("shape switch: a registry made without the plugin has no switch", () => {
  assertEquals(createRegistry().edit("board.shape.switch"), undefined);
  assertEquals(registry.edit("board.shape.switch")?.name, "board.shape.switch");
});

Deno.test("hostile: look-alike outlines, prototype words and too many ids are refused by schema", async () => {
  const command = registry.edit("board.shape.switch");
  if (command === undefined) throw new Error("no board.shape.switch");
  await expectPrototypeUntouched(() => {
    for (const shape of [...PROTOTYPE_WORDS, "Circle", "circle ", "circ​le", "сircle", ""]) {
      assertThrows(() => command.input.read({ ids: ["s"], shape }, "input"), InputError, undefined);
    }
  });
  const many = Array.from({ length: 10_001 }, (_, index) => `s${index}`);
  assertThrows(() => command.input.read({ ids: many, shape: "star" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: [], shape: "star" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: ["s", "s"], shape: "star" }, "input"), InputError);
  assertThrows(() => command.input.read({ ids: ["s"] }, "input"), InputError);
});
