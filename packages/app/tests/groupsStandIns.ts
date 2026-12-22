/**
 * @module
 * Stand-ins for the groups plugin's keyed commands (ADR-0392) in the page's keyboard and menu
 * tests: the page's dispatcher, key map and menus are the core's, and Group and Ungroup are the
 * groups plugin's, which no package here may import. Each stand-in has the plugin command's name,
 * keys and availability, and its handler writes one call named `group` or `ungroup` through the
 * port's `selectionEdits`, which the recording port logs as that word. The plugin's own commands and
 * handlers are tested in `packages/plugin-groups`, and composed in
 * `apps/desktop/plugins/tests/composition.test.ts`. Importing this module composes the page.
 */
import { declareCommands } from "./declaredCommands.ts";
import { type KeyBinding, object, type ViewCommand } from "@notorious/commands";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PluginHandler, PluginPort } from "../src/plugins/pagePlugin.ts";

const NOTHING = object({});

/**
 * A stand-in view command with the plugin command's name and keys.
 */
function standIn(name: string, keys: readonly KeyBinding[]): ViewCommand<object> {
  const description = `Stands in for ${name}.`;
  return { kind: "view", name, title: name, description, effect: "write", input: NOTHING, keys };
}

/**
 * Whether blocks or lines are selected, as the plugin's Ungroup asks.
 */
const someSelected = (_: unknown, port: PluginPort) =>
  port.selection.length > 0 || port.connectorSelection.length > 0;

/**
 * A handler that writes one call named `verb`, unless an edit is open.
 */
function writes(verb: string, available?: PluginHandler["available"]): PluginHandler {
  const run: PluginHandler["run"] = (_, port) => {
    if (!port.editing) void port.selectionEdits.write([{ command: verb, input: {} }]);
  };
  return available === undefined ? { run } : { run, available };
}

declareCommands(
  "groups",
  ["board.block.group", "board.block.ungroup", "app.selection.group", "app.selection.ungroup"],
  [],
  ["group"],
);

composePage([{
  plugin: "groups",
  commands: {
    plugin: "groups",
    commands: [
      standIn("app.selection.group", [{ keys: "Ctrl+G", when: "always" }]),
      standIn("app.selection.ungroup", [{ keys: "Ctrl+Shift+G", when: "selection" }]),
    ],
  },
  handlers: {
    "app.selection.group": writes("group"),
    "app.selection.ungroup": writes("ungroup", someSelected),
  },
}]);
