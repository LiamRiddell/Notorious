/**
 * @module
 * The chat's shape commands (agent chat step 4, docs/features/agent-chat.md section 12): their
 * names and kinds, their inputs read against their schemas (prototype names, oversized and
 * fractional widths, look-alike ids, an input with both of two exclusive fields), their keys, and
 * their joining a registry only while the plugin is on. With the plugin off none of them is in the
 * registry, the palette or the key map.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createPluginRegistry, createRegistry, InputError } from "@notorious/commands";
import { PluginHost, pluginOfCommand } from "@notorious/plugins";
import { SIZE } from "@notorious/ui";
import {
  AI_AGENT_COMMANDS,
  CHAT_COMMAND_NAMES,
  CHAT_OPEN_INPUT,
  CHAT_RESIZE_INPUT,
  CHAT_VIEW_COMMANDS,
  RESIZE_MAX,
  RESIZE_MIN,
} from "../commands.ts";
import { AI_AGENT_MODEL } from "../model.ts";

Deno.test("the chat commands: ten shape commands, send, stop, New chat, the approval, turn and asking commands and Show, and four context commands, each the AI agent plugin's view command, in the app.chat. prefix", () => {
  // The registry lists the commands in the order the tool list shows them.
  assertEquals(CHAT_COMMAND_NAMES, [
    "app.chat.toggle",
    "app.chat.open",
    "app.chat.close",
    "app.chat.leave",
    "app.chat.expand",
    "app.chat.collapse",
    "app.chat.dock",
    "app.chat.float",
    "app.chat.full_screen",
    "app.chat.send",
    "app.chat.stop",
    "app.chat.new",
    "app.chat.approve",
    "app.chat.deny",
    "app.chat.turn.undo",
    "app.chat.turn.redo",
    "app.chat.turn.show",
    "app.chat.ask",
    "app.chat.step.show",
    "app.chat.resize",
    "app.chat.model.menu",
    "app.chat.provider.open",
    "app.chat.context.add",
    "app.chat.context.pin",
    "app.chat.context.remove",
    "app.chat.context.follow",
  ]);
  for (const command of CHAT_VIEW_COMMANDS) {
    assertEquals(command.kind, "view", command.name);
    assertEquals(pluginOfCommand(command.name), "aiAgent", command.name);
    assert(command.description.length > 40, `${command.name} says what it does`);
  }
});

Deno.test("the shape commands are in the plugin's model entry by prefix, so a new one needs no second list", () => {
  assertEquals(pluginOfCommand("app.chat.toggle"), "aiAgent");
  assert(AI_AGENT_COMMANDS.commands.some((command) => command.name === "app.chat.toggle"));
  assertEquals(AI_AGENT_MODEL.plugin, "aiAgent");
});

Deno.test("the resize range is the kit's tokens", () => {
  assertEquals(RESIZE_MIN, SIZE["comments-panel-width"]);
  assertEquals(RESIZE_MAX, SIZE["inspector-width-max"]);
});

Deno.test("Ctrl+J is app.chat.toggle's and no other command in the plugin has it", () => {
  const holders = AI_AGENT_COMMANDS.commands.filter((command) =>
    (command.keys ?? []).some((binding) => binding.keys === "Ctrl+J")
  );
  assertEquals(holders.map((command) => command.name), ["app.chat.toggle"]);
  assertEquals(holders[0]?.keys?.[0]?.when, "always");
});

Deno.test("the keys the chat owns inside itself are not in the registry, since no key scope says inside the chat", () => {
  for (const command of CHAT_VIEW_COMMANDS) {
    for (const binding of command.keys ?? []) {
      assertFalse(["Escape", "Ctrl+Shift+Enter"].includes(binding.keys), command.name);
    }
  }
});

Deno.test("the input-less commands take nothing and refuse anything", () => {
  const nothing = CHAT_VIEW_COMMANDS.filter((command) =>
    ![
      "app.chat.open",
      "app.chat.resize",
      "app.chat.step.show",
      "app.chat.approve",
      "app.chat.deny",
      "app.chat.turn.undo",
      "app.chat.turn.redo",
      "app.chat.turn.show",
      "app.chat.ask",
    ].includes(command.name) &&
    !command.name.startsWith("app.chat.context.")
  );
  for (const command of nothing) {
    assertEquals(command.input.read({}, "input"), {}, command.name);
    for (const bad of [{ extra: 1 }, [], null, "x", 3]) {
      assertThrows(() => command.input.read(bad, "input"), InputError, undefined, command.name);
    }
  }
});

Deno.test("open: a shape, a saved chat, both or neither; anything else is refused by name", () => {
  assertEquals(CHAT_OPEN_INPUT.read({}, "input"), {});
  assertEquals(CHAT_OPEN_INPUT.read({ shape: "docked" }, "input"), { shape: "docked" });
  assertEquals(CHAT_OPEN_INPUT.read({ shape: "full_screen", chat: "abc123" }, "input"), {
    shape: "full_screen",
    chat: "abc123",
  });
  const hostile: unknown[] = [
    { shape: "fullScreen" },
    { shape: "closed" },
    { shape: "" },
    { shape: 3 },
    { shape: "DOCKED" },
    { chat: "has space" },
    { chat: "x".repeat(65) },
    { chat: "аbc" },
    { chat: "" },
    { chat: 5 },
    { extra: true },
    ...PROTOTYPE_WORDS.map((word) => ({ shape: word })),
    ...PROTOTYPE_WORDS.map((word) => ({ chat: word.includes(" ") ? word : `${word}!` })),
    JSON.parse('{"__proto__":{"shape":"docked"}}'),
  ];
  for (const input of hostile) assertThrows(() => CHAT_OPEN_INPUT.read(input, "input"), InputError);
});

Deno.test("resize: a width within the column's range or reset, and nothing else", () => {
  assertEquals(CHAT_RESIZE_INPUT.read({ width: RESIZE_MIN }, "input"), { width: RESIZE_MIN });
  assertEquals(CHAT_RESIZE_INPUT.read({ width: RESIZE_MAX }, "input"), { width: RESIZE_MAX });
  assertEquals(CHAT_RESIZE_INPUT.read({ reset: true }, "input"), { reset: true });
  const hostile: unknown[] = [
    { width: RESIZE_MIN - 1 },
    { width: RESIZE_MAX + 1 },
    { width: 0 },
    { width: -400 },
    { width: 400.5 },
    { width: Number.NaN },
    { width: Infinity },
    { width: Number.MAX_SAFE_INTEGER },
    { width: "400" },
    { width: null },
    { reset: "yes" },
    { reset: 1 },
    { width: 400, extra: 1 },
    ...PROTOTYPE_WORDS.map((word) => ({ [word]: 400 })),
  ];
  for (const input of hostile) {
    assertThrows(() => CHAT_RESIZE_INPUT.read(input, "input"), InputError);
  }
});

Deno.test("with the plugin off none of the shape commands is in the registry, and with it on all are", () => {
  const off = createPluginRegistry(new PluginHost({ stored: new Map([["aiAgent", false]]) }), [
    AI_AGENT_COMMANDS,
  ]);
  for (const name of CHAT_COMMAND_NAMES) assertEquals(off.get(name), undefined, name);
  assertEquals(off.bindings().filter(({ command }) => command.startsWith("app.chat.")).length, 0);
  const on = createPluginRegistry(new PluginHost(), [AI_AGENT_COMMANDS]);
  for (const name of CHAT_COMMAND_NAMES) assert(on.get(name) !== undefined, name);
  assertEquals(
    on.bindings().filter(({ command }) => command === "app.chat.toggle").length,
    1,
    "Ctrl+J is bound while the plugin is on",
  );
});

Deno.test("turning the plugin off and on again removes and restores the commands and the key", () => {
  const host = new PluginHost();
  const registry = createPluginRegistry(host, [AI_AGENT_COMMANDS]);
  assert(registry.get("app.chat.dock") !== undefined);
  host.replaceEnvironment(new Map([["agents", true], ["aiAgent", false]]));
  assertEquals(registry.get("app.chat.dock"), undefined);
  assertEquals(registry.bindings().some(({ command }) => command === "app.chat.toggle"), false);
  host.replaceEnvironment(new Map([["agents", true], ["aiAgent", true]]));
  assert(registry.get("app.chat.dock") !== undefined);
});

Deno.test("the registry holds the shape commands without a key clash, and names them as MCP tools by their dotted name", () => {
  const registry = createRegistry([AI_AGENT_COMMANDS]);
  assertEquals(registry.get("app.chat.full_screen")?.name, "app.chat.full_screen");
  assertEquals(registry.fromTool("app_chat_full_screen")?.name, "app.chat.full_screen");
  assertEquals(registry.fromTool("app_chat_toggle")?.name, "app.chat.toggle");
});

Deno.test("view commands are never offered to an outside agent by the gateway (ADR-0051), so a shape command is not in tools/list", () => {
  // The gateway offers no command whose kind is "view" (mcp-gateway `offered`), so these are the
  // person's alone for now; the specification's "Yes" for agents needs that decision changed.
  for (const command of CHAT_VIEW_COMMANDS) assertEquals(command.kind, "view");
});
