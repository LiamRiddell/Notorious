/**
 * The layers plugin's page parts (#140, ADR-0134, ADR-0377): each view command runs on the board
 * through a `PluginPort` as it did in the page's own table (the panel opened, closed and switched,
 * the active layer chosen, the selection moved), Move to layer waits for a selection, hostile and
 * out of shape inputs are refused by name before the port is touched, and the page parts name the
 * plugin, own every command they handle and dock the Layers panel.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import type { PluginPort } from "@notorious/app/plugin";
import { InputError } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { LAYER_HANDLERS } from "../src/layerHandlers.ts";
import { LAYER_COMMANDS, LAYERS_COMMANDS } from "../src/layerCommands.ts";
import { LAYERS_PAGE } from "../src/layersPage.ts";
import { LayersPanel } from "../src/layersPanel.tsx";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing: the layers plugin's handlers make none through it.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * A port over `selection` and `connectors` that logs what each handler asks of the board.
 */
function recordingPort(selection: readonly string[] = [], connectors: readonly string[] = []) {
  const log: string[] = [];
  let open = false;
  const port: PluginPort = pluginPortStandIn({
    copyImage: () => void log.push("copy image"),
    selection,
    connectorSelection: connectors,
    say: (message) => void log.push(`say ${message}`),
    selectionEdits: NO_SELECTION_EDITS,
    // The Layers panel's place is kept here, as the board store keeps it.
    get layersOpen() {
      return open;
    },
    setLayersOpen: (to) => {
      open = to;
      log.push(`layers ${to ? "open" : "closed"}`);
    },
    setActiveLayer: (name) => void log.push(`active layer ${name}`),
    moveToLayer: (name) => void log.push(`move to layer ${name}`),
  });
  return { port, log };
}

/**
 * Runs the handler of `name` with `input` on `port`.
 */
function run(name: string, input: unknown, port: PluginPort): void {
  present(LAYER_HANDLERS[name], name).run(input, port);
}

Deno.test("layer handlers: each view command does on the board what its title says", () => {
  const { port, log } = recordingPort(["n1"]);
  run("app.layers.toggle", {}, port);
  run("app.layers.toggle", {}, port);
  run("app.layers.toggle", { visible: false }, port);
  run("app.layers.toggle", { visible: true }, port);
  run("app.layers.set_active", { layer: "Review" }, port);
  run("app.selection.move_to_layer", { layer: "Review" }, port);
  assertEquals(log, [
    "layers open",
    "layers closed",
    "layers closed",
    "layers open",
    "active layer Review",
    "move to layer Review",
  ]);
});

Deno.test("layer handlers: Move to layer waits for a block or a line selected", () => {
  const available = (port: PluginPort) =>
    LAYER_HANDLERS["app.selection.move_to_layer"]?.available?.({ layer: "Top" }, port);
  assertEquals(available(recordingPort().port), false);
  assertEquals(available(recordingPort(["a"]).port), true);
  assertEquals(available(recordingPort([], ["c1"]).port), true);
  // The panel and the active layer are always there to reach.
  assertEquals(LAYER_HANDLERS["app.layers.toggle"]?.available, undefined);
  assertEquals(LAYER_HANDLERS["app.layers.set_active"]?.available, undefined);
});

Deno.test("hostile: names out of shape, hidden characters and prototype words", async () => {
  const { port, log } = recordingPort(["a"]);
  for (const layer of ["", "x".repeat(101), "Re‮view", 5, null, undefined]) {
    assertThrows(() => run("app.layers.set_active", { layer }, port), InputError);
    assertThrows(() => run("app.selection.move_to_layer", { layer }, port), InputError);
  }
  assertThrows(() => run("app.layers.toggle", { visible: "yes" }, port), InputError);
  assertThrows(() => run("app.layers.toggle", null, port), InputError);
  assertEquals(log, [], "nothing reached the board");
  // A prototype word is an ordinary name: the board says no layer has it.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) run("app.layers.set_active", { layer: word }, port);
  });
  assertEquals(log, PROTOTYPE_WORDS.map((word) => `active layer ${word}`));
});

Deno.test("layers page: it names the plugin, handles only its own commands and docks the panel", () => {
  assertEquals(LAYERS_PAGE.plugin, "layers");
  assertEquals(LAYERS_PAGE.commands, LAYERS_COMMANDS);
  assertEquals(LAYERS_PAGE.boardPanels, [LayersPanel]);
  for (const name of Object.keys(LAYER_HANDLERS)) {
    assertEquals(pluginOfCommand(name), "layers", name);
  }
  // Every view command has its handler, and every command is the plugin's.
  const views = LAYER_COMMANDS.filter((command) => command.kind === "view").map((one) => one.name);
  assertEquals(views.toSorted(), Object.keys(LAYER_HANDLERS).toSorted());
  for (const command of LAYER_COMMANDS) {
    assertEquals(pluginOfCommand(command.name), "layers", command.name);
  }
});
