/**
 * @module
 * `app.comment.next` and `app.comment.previous` (#1907): registered with their MCP tools, bound to
 * Alt+PageDown and Alt+PageUp on the board, and Ctrl+Alt+M adding a comment on one selected block
 * or in the view's middle. The input takes only `unread`, a boolean; hostile input is refused.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry, InputError, keyConflicts, toolName } from "@notorious/commands";
import { COMMENT_STEP_INPUT, COMMENTS_COMMANDS } from "../src/commentCommands.ts";

Deno.test("comment steps: both are commands with MCP tools and the keys the reference whiteboard uses", () => {
  const registry = createRegistry([COMMENTS_COMMANDS]);
  assertEquals(toolName("app.comment.next"), "app_comment_next");
  assertEquals(toolName("app.comment.previous"), "app_comment_previous");
  const keysOf = (name: string) =>
    (registry.get(name)?.keys ?? []).map((binding) => `${binding.keys} ${binding.when}`).sort();
  assertEquals(keysOf("app.comment.next"), ["Alt+PageDown board"]);
  assertEquals(keysOf("app.comment.previous"), ["Alt+PageUp board"]);
  assertEquals(keysOf("app.comment.add"), ["Ctrl+Alt+M canvas", "Ctrl+Alt+M selection"]);
  assertEquals(keyConflicts(registry.bindings()), []);
  assertEquals(registry.get("app.comment.add")?.keys?.[0]?.target, "block");
});

Deno.test("comment steps: unread is one optional boolean, and anything else is refused", () => {
  assertEquals(COMMENT_STEP_INPUT.read({}, "input"), {});
  assertEquals(COMMENT_STEP_INPUT.read({ unread: false }, "input"), { unread: false });
  const hostile = [
    { unread: "false" },
    { unread: 0 },
    { unread: null },
    { direction: "next" },
    null,
    [],
    "unread",
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: true })),
  ];
  for (const input of hostile) {
    assertThrows(
      () => COMMENT_STEP_INPUT.read(input, "input"),
      InputError,
      undefined,
      JSON.stringify(input),
    );
  }
  assert(registryRefuses());
});

/**
 * Whether the registry refuses a step with an input the schema does not hold.
 */
function registryRefuses(): boolean {
  const command = createRegistry([COMMENTS_COMMANDS]).get("app.comment.next");
  try {
    command?.input.read({ unread: "x" }, "input");
    return false;
  } catch (error) {
    return error instanceof InputError;
  }
}
