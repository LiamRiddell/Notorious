/**
 * @module
 * A plugin package's command keys (ADR-0364): a key its command declares is bound once the page is
 * composed with it, as a shared command's is, and the key runs the plugin's handler on the board's
 * port, here a stand-in of the export extras plugin's Copy as image (`app.selection.copy_image`,
 * Ctrl+Shift+C), whose painting stays the page's (`PluginPort.copyImage`). Hostile: an input the
 * command does not take runs nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { object, oneOf, optional, type ViewCommand } from "@notorious/commands";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PagePlugin } from "../src/plugins/pagePlugin.ts";
import { recordingPort } from "./recordingPort.ts";

const THEME_INPUT = object({ theme: optional(oneOf(["light", "dark", "current"] as const)) });

/**
 * A stand-in of the export extras plugin's Copy as image, with its key.
 */
const COPY_IMAGE: ViewCommand = {
  kind: "view",
  name: "app.selection.copy_image",
  title: "Copy as image",
  description: "Stands in for the export extras plugin's command.",
  effect: "write",
  input: THEME_INPUT,
  keys: [{ keys: "Ctrl+Shift+C", when: "always" }],
};

/**
 * The stand-in plugin package, its handler painting through the port.
 */
const STAND_IN: PagePlugin = {
  plugin: "exportExtras",
  commands: { plugin: "exportExtras", commands: [COPY_IMAGE] },
  handlers: {
    "app.selection.copy_image": {
      run: (input, port) => port.copyImage(THEME_INPUT.read(input, "input").theme),
    },
  },
};

Deno.test("a plugin package's key is bound once the page is composed with it, and runs its handler", () => {
  assertEquals(APP_KEY_MAP.label("app.selection.copy_image", {}), undefined, "not before");
  assertEquals(composePage([STAND_IN]).handlers, []);
  assert(APP_KEY_MAP.label("app.selection.copy_image", {}) !== undefined, "bound after");
  const recording = recordingPort({ selection: ["n1"] });
  const commands = new PageCommands(recording.port);
  commands.run("app.selection.copy_image", {});
  commands.run("app.selection.copy_image", { theme: "dark" });
  assertEquals(recording.log, ["copy image", "copy image dark"]);
  for (const theme of ["Light", "sepia", 1, ...PROTOTYPE_WORDS]) {
    assertThrows(() => commands.run("app.selection.copy_image", { theme }), Error, undefined);
  }
  assertEquals(recording.log.length, 2, "a refused input paints nothing");
});
