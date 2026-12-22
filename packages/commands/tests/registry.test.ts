import { assert, assertEquals, assertThrows } from "@std/assert";
import { HOME_COMMANDS } from "../src/homeCommands.ts";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  CLEAR_CONTENT_COMMANDS,
  CLEAR_CONTENT_VIEW_COMMANDS,
} from "../src/clearContentCommands.ts";
import { NOTE_MARKDOWN_VIEW_COMMANDS } from "../src/noteMarkdownCommands.ts";
import { NOTE_FIT_VIEW_COMMANDS } from "../src/noteFitCommands.ts";
import { BOARD_LINK_WINDOW_COMMANDS } from "../src/boardLinkWindowCommand.ts";
import { POINT_COMMANDS } from "../src/pointCommands.ts";
import { GROUP_ENTRY_VIEW_COMMANDS } from "../src/groupEntryCommands.ts";
import {
  AGENT_APP_COMMANDS,
  AGENT_KEY_COMMANDS,
  APP_COMMANDS,
  type Command,
  CommandRegistry,
  createRegistry,
  EDIT_COMMANDS,
  InputError,
  KeyBindingError,
  object,
  PLUGIN_COMMANDS,
  REQUEST_COMMANDS,
  SELECTION_COMMANDS,
  toolName,
  VAULT_COMMANDS,
  VIEW_COMMANDS,
  WINDOW_COMMANDS,
} from "../module.ts";

/**
 * A window command with no input, named `name`.
 */
const named = (name: string): Command => ({
  kind: "window",
  name,
  title: "T",
  description: "D",
  effect: "write",
  input: object({}),
});

Deno.test("registry: registers commands and finds them by name and by tool name", () => {
  const registry = new CommandRegistry().register(named("app.window.close"), named("a.b_c.d"));
  assertEquals(registry.get("a.b_c.d")?.name, "a.b_c.d");
  assertEquals(registry.fromTool("a_b_c_d")?.name, "a.b_c.d");
  assertEquals(registry.fromTool("app_window_close")?.name, "app.window.close");
  assertEquals(registry.list().map((command) => command.name), ["a.b_c.d", "app.window.close"]);
  assertEquals(registry.edit("a.b_c.d"), undefined, "a window command is not an edit");
});

Deno.test("registry: refuses a malformed or repeated name", () => {
  for (
    const name of ["board", "Board.block", "board..block", "board.", ".board", "board.block-move"]
  ) {
    assertThrows(() => new CommandRegistry().register(named(name)), KeyBindingError);
  }
  assertThrows(
    () => new CommandRegistry().register(named(`a.${"b".repeat(63)}`)),
    KeyBindingError,
  );
  assertThrows(() => new CommandRegistry().register(named("a.b"), named("a.b")), KeyBindingError);
  // A name refused leaves the registry as it was: the name can still be registered once.
  const registry = new CommandRegistry();
  assertThrows(() => registry.register(named("a.b"), named("a.b")), KeyBindingError);
  assertEquals(registry.get("a.b")?.name, "a.b");
});

Deno.test("registry: hostile: prototype words and odd values find nothing", () => {
  const registry = createRegistry();
  for (
    const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, 1, null, undefined, {}, ["board.block.move"]]
  ) {
    assertEquals(registry.get(name), undefined);
    assertEquals(registry.edit(name), undefined);
    assertEquals(registry.fromTool(name), undefined);
  }
});

Deno.test("registry: every command in Notorious is registered once, with a tool each", () => {
  const registry = createRegistry();
  const all = [
    ...EDIT_COMMANDS,
    ...REQUEST_COMMANDS,
    ...VAULT_COMMANDS,
    ...AGENT_KEY_COMMANDS,
    ...AGENT_APP_COMMANDS,
    ...APP_COMMANDS,
    ...HOME_COMMANDS,
    ...PLUGIN_COMMANDS,
    ...WINDOW_COMMANDS,
    ...VIEW_COMMANDS,
    ...SELECTION_COMMANDS,
    ...CLEAR_CONTENT_COMMANDS,
    ...CLEAR_CONTENT_VIEW_COMMANDS,
    ...NOTE_MARKDOWN_VIEW_COMMANDS,
    ...NOTE_FIT_VIEW_COMMANDS,
    ...BOARD_LINK_WINDOW_COMMANDS,
    ...POINT_COMMANDS,
    ...GROUP_ENTRY_VIEW_COMMANDS,
  ];
  assertEquals(registry.list().length, all.length);
  // Every tool has a plain name, a title, a description and a closed schema.
  const tools = registry.tools();
  assertEquals(new Set(tools.map((tool) => tool.name)).size, all.length, "tool names are unique");
  for (const tool of tools) {
    assert(/^[a-z_]+$/.test(tool.name), tool.name);
    assert(tool.title.length > 0 && tool.description.length > 0, tool.name);
    assertEquals(tool.inputSchema["type"], "object", tool.name);
    assertEquals(tool.inputSchema["additionalProperties"], false, tool.name);
    const command = registry.fromTool(tool.name);
    assertEquals(tool.annotations.readOnlyHint, command?.effect === "read");
  }
  assertEquals(toolName("board.block.move"), "board_block_move");
  assertEquals(
    registry.tools((command) => command.kind === "window").length,
    WINDOW_COMMANDS.length,
  );
});

Deno.test("registry: hostile: every command's input refuses an extra field and a smuggled __proto__", async () => {
  await expectPrototypeUntouched(() => {
    const commands = [
      ...EDIT_COMMANDS,
      ...REQUEST_COMMANDS,
      ...WINDOW_COMMANDS,
      ...APP_COMMANDS,
      ...PLUGIN_COMMANDS,
      ...AGENT_KEY_COMMANDS,
      ...SELECTION_COMMANDS,
    ];
    for (const command of commands) {
      const input = command.input;
      assertThrows(() => input.read({ unexpected: 1 }, "input"), InputError, "input", command.name);
      const smuggled = JSON.parse('{"__proto__":{"isAdmin":true}}');
      assertThrows(() => input.read(smuggled, "input"), InputError, "input", command.name);
      for (const word of PROTOTYPE_WORDS) {
        assertThrows(() => input.read({ [word]: 1 }, "input"), InputError, "input", command.name);
      }
      // What is not an object at all is refused too, never thrown as a TypeError.
      for (const value of [null, 7, "input", [], undefined]) {
        assertThrows(() => input.read(value, "input"), InputError, "input", command.name);
      }
    }
  });
});

Deno.test("registry: the discard description names both the one change and the two a tagged block takes (#863)", () => {
  const discard = createRegistry().get("vault.thread.discard");
  assert(discard !== undefined);
  assert(discard.description.includes("one change per board"));
  assert(discard.description.includes("or two when it puts tags back on a block it brought back"));
});

Deno.test("registry: discarding a thread takes a thread id, and nothing that only looks like one", () => {
  const discard = createRegistry().get("vault.thread.discard");
  assert(discard !== undefined);
  assertEquals(discard.kind, "vault");
  assertEquals(discard.input.read({ thread: "t-planner" }, "input"), { thread: "t-planner" });
  assertEquals(discard.input.read({ thread: "x".repeat(64) }, "input"), {
    thread: "x".repeat(64),
  });
  // Past the limit, empty, a path, markup, a space, a zero-width space or a look-alike letter
  // (Cyrillic а) is refused by name, never taken as a thread.
  const refused = ["x".repeat(65), "", "../t1", "<script>", "t 1", "t​1", "tа1", 7, null];
  for (const thread of refused) {
    assertThrows(
      () => discard.input.read({ thread }, "input"),
      InputError,
      "thread",
      String(thread),
    );
  }
  assertThrows(() => discard.input.read({}, "input"), InputError, "thread");
});
