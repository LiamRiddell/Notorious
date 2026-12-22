/**
 * @module
 * What the connectors plugin hands the page (#1544, ADR-0393): its commands, every one a command
 * its manifest owns, each once, and the handlers of its three view commands, which run through
 * the board's port (`PluginPort`) as the page ran them: Set as default and Add text to a line only
 * while one line and no block is selected, the preview style read through its schema. It hands no
 * block kind and no model part: a stored line is the core's. Hostile: input that is not the
 * command's is refused by name with nothing run, and prototype words own nothing.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { kindsOf, pluginOf, pluginOfCommand } from "@notorious/plugins";
import type { PluginPort } from "@notorious/app/plugin";
import {
  CONNECTOR_HANDLERS,
  CONNECTORS_COMMANDS,
  CONNECTORS_PAGE,
  PACKAGE_NAME,
} from "../module.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * What a handler did through the port.
 */
type Done = unknown[];

/**
 * A port with `blocks` and `lines` selected that writes down what is asked of the three members
 * the plugin's handlers reach; every other member does nothing.
 */
function portOf(blocks: readonly string[], lines: readonly string[], done: Done): PluginPort {
  return pluginPortStandIn({
    selection: blocks,
    connectorSelection: lines,
    selectionEdits: {
      unlocked: () => ({ free: [], locked: 0 }),
      changeable: () => [],
      write: () => Promise.resolve(null),
      lockedHint: () => "",
    },
    // The connectors plugin's own members.
    setDefaultLine: () => done.push("default") > 0,
    editLineLabel: (add) => done.push(add ? "label: add" : "label: first") > 0,
    setConnectorPreviewStyle: (style) => void done.push(style ?? "no style"),
  });
}

/**
 * The handler of `name`.
 */
function handler(name: string) {
  const found = CONNECTOR_HANDLERS[name];
  assert(found !== undefined, name);
  return found;
}

Deno.test("the connectors plugin hands the page its commands and handlers, and no kind", () => {
  assertEquals(CONNECTORS_PAGE.plugin, "connectors");
  assert(CONNECTORS_PAGE.commands === CONNECTORS_COMMANDS);
  assert(CONNECTORS_PAGE.handlers === CONNECTOR_HANDLERS);
  for (const part of ["blockKinds", "model", "boardPart", "boardViews", "viewMenu"] as const) {
    assertEquals(CONNECTORS_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(CONNECTORS_PAGE) && Object.isFrozen(CONNECTOR_HANDLERS));
  assertEquals(pluginOf("connectors")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("connectors"), [], "the connector is no block kind");
});

Deno.test("the connectors plugin's commands are its own, each once, and every view has a handler", () => {
  const names = CONNECTORS_COMMANDS.commands.map((command) => command.name);
  assertEquals(new Set(names).size, names.length);
  for (const name of names) assertEquals(pluginOfCommand(name), "connectors", name);
  const views = CONNECTORS_COMMANDS.commands.filter((command) => command.kind === "view");
  assertEquals(Object.keys(CONNECTOR_HANDLERS), views.map((command) => command.name));
  // The edits the core's own features make with stored lines stay the core's (ADR-0393).
  for (const kept of ["board.connector.add", "board.connector.remove", "board.connectors.remove"]) {
    assert(!names.includes(kept), kept);
  }
  for (const word of PROTOTYPE_WORDS) assert(!Object.hasOwn(CONNECTOR_HANDLERS, word), word);
});

Deno.test("Set as default and Add text to a line run only on one line with no block selected", () => {
  const done: Done = [];
  const one = portOf([], ["c1"], done);
  for (const name of ["app.connector.set_default", "app.line.label"]) {
    assertEquals(handler(name).available?.({}, one), true, name);
    assertEquals(handler(name).available?.({}, portOf([], [], done)), false, `${name}: none`);
    assertEquals(handler(name).available?.({}, portOf([], ["c1", "c2"], done)), false, name);
    assertEquals(handler(name).available?.({}, portOf(["b"], ["c1"], done)), false, name);
  }
  handler("app.connector.set_default").run({}, one);
  handler("app.line.label").run({ add: true }, one);
  handler("app.line.label").run({}, one);
  assertEquals(done, ["default", "label: add", "label: first"]);
});

Deno.test("the line being drawn takes the style given, read through its schema", () => {
  const done: Done = [];
  const port = portOf([], [], done);
  const preview = handler("app.view.connector_preview_style");
  assertEquals(preview.available, undefined, "always available");
  preview.run({ style: { width: 6, stroke: "dashed" } }, port);
  preview.run({}, port);
  assertEquals(done, [{ width: 6, stroke: "dashed" }, "no style"]);
});

Deno.test("hostile: input that is not the command's is refused by name, with nothing run", () => {
  const done: Done = [];
  const port = portOf([], ["c1"], done);
  const hostile: [string, unknown][] = [
    ["app.line.label", { add: "yes" }],
    ["app.line.label", null],
    ["app.view.connector_preview_style", { style: { width: 1e9 } }],
    ["app.view.connector_preview_style", { style: { stroke: "<script>alert(1)</script>" } }],
    ["app.view.connector_preview_style", { style: { constructor: "x" } }],
  ];
  for (const [name, input] of hostile) {
    assertThrows(() => handler(name).run(input, port), InputError, undefined, name);
  }
  assertEquals(done, []);
});
