/**
 * @module
 * The sub boards plugin's command (ADR-0364, ADR-0395): New sub board, owned by the plugin's
 * manifest, reading the core's link place input, and found by its tool name in a registry composed
 * with the plugin and in none without it, while Link a board, a core link command, stays in both.
 * Hostile: a place that is not a finite point, a prototype word and a field not described are
 * refused, and the prototype is left untouched.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, LINK_PLACE_INPUT } from "@notorious/commands";
import { pluginOf, pluginOfCommand } from "@notorious/plugins";
import { NEW_SUB_BOARD_VIEW, SUB_BOARDS_COMMANDS } from "../commands.ts";

Deno.test("the plugin's command is its manifest's, and only a composed registry finds it", () => {
  assertEquals(SUB_BOARDS_COMMANDS.plugin, "subBoards");
  assertEquals(SUB_BOARDS_COMMANDS.commands.map((command) => command.name), [
    "app.board.new_sub_board",
  ]);
  assertEquals(pluginOfCommand("app.board.new_sub_board"), "subBoards");
  assertEquals(pluginOf("subBoards")?.codePackage, "@notorious/plugin-sub-boards");
  assertEquals(pluginOf("subBoards")?.dependsOn, ["links"]);
  const composed = createRegistry([SUB_BOARDS_COMMANDS]);
  const shared = createRegistry();
  assertEquals(composed.fromTool("app_board_new_sub_board")?.name, "app.board.new_sub_board");
  assertEquals(shared.fromTool("app_board_new_sub_board"), undefined, "not the shared packages'");
  // Links stay the core's: Link a board is in the shared registry, with no owner.
  for (const registry of [composed, shared]) {
    assertEquals(registry.get("app.board.link_board")?.kind, "view");
  }
  assertEquals(pluginOfCommand("app.board.link_board"), undefined);
});

Deno.test("New sub board is a view command that writes, reading where the card goes", () => {
  assertEquals(NEW_SUB_BOARD_VIEW.kind, "view");
  assertEquals(NEW_SUB_BOARD_VIEW.effect, "write");
  assertEquals(NEW_SUB_BOARD_VIEW.title, "New sub board");
  assert(NEW_SUB_BOARD_VIEW.input === LINK_PLACE_INPUT, "the core's link place input");
  assertEquals(NEW_SUB_BOARD_VIEW.keys, undefined, "no key of its own");
  assert(Object.isFrozen(NEW_SUB_BOARD_VIEW) && Object.isFrozen(SUB_BOARDS_COMMANDS.commands));
  assertEquals(NEW_SUB_BOARD_VIEW.input.read({}, "input"), {});
  assertEquals(NEW_SUB_BOARD_VIEW.input.read({ at: { x: -5, y: 6.5 } }, "input"), {
    at: { x: -5, y: 6.5 },
  });
});

Deno.test("hostile: a place that is no finite point, a prototype word or a stray field is refused", async () => {
  const read = (input: unknown) => NEW_SUB_BOARD_VIEW.input.read(input, "input");
  for (
    const bad of [
      null,
      "at",
      { at: { x: Number.NaN, y: 0 } },
      { at: { x: 0, y: Number.POSITIVE_INFINITY } },
      { at: { x: "1", y: 2 } },
      { at: [1, 2] },
      { at: { x: 1, y: 2 }, extra: true },
    ]
  ) {
    assertThrows(() => read(bad), Error, undefined, JSON.stringify(bad));
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => read(JSON.parse(`{"${word}": {"x": 1}}`)), Error, undefined, word);
    }
  });
});
