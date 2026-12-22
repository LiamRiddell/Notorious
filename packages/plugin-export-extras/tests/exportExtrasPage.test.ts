/**
 * @module
 * What the export extras plugin hands the page (ADR-0364): its commands, the same the core takes,
 * and the handler of Copy as image, which paints through the port in the theme asked for and the
 * screen's when none is named. Composing the page with it binds Ctrl+Shift+C and leaves nothing
 * out, and composing again changes nothing. Hostile: a theme off the three or a prototype word is
 * refused before anything is painted.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { composePage } from "@notorious/app/page";
import type { PluginPort } from "@notorious/app/plugin";
import { EXPORT_EXTRAS_COMMANDS, EXPORT_EXTRAS_PAGE } from "../module.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

/**
 * A port that records each picture it is asked to copy.
 */
function recordingPort(): { readonly port: PluginPort; readonly copied: unknown[] } {
  const copied: unknown[] = [];
  const port: PluginPort = pluginPortStandIn({
    copyImage: (theme) => void copied.push(theme ?? "screen"),
    selectionEdits: NO_SELECTION_EDITS,
  });
  return { port, copied };
}

Deno.test("the plugin hands the page its commands and the handler of its one view command", () => {
  assertEquals(EXPORT_EXTRAS_PAGE.plugin, "exportExtras");
  assert(
    EXPORT_EXTRAS_PAGE.commands === EXPORT_EXTRAS_COMMANDS,
    "the same commands the core takes",
  );
  assertEquals(Object.keys(EXPORT_EXTRAS_PAGE.handlers ?? {}), ["app.selection.copy_image"]);
  assertEquals(EXPORT_EXTRAS_PAGE.boardPart, undefined, "nothing kept for each board");
  assertEquals(EXPORT_EXTRAS_PAGE.blockKinds, undefined, "no block kind of its own");
});

Deno.test("Copy as image paints in the theme asked for, the screen's when none is named", () => {
  const handler = EXPORT_EXTRAS_PAGE.handlers?.["app.selection.copy_image"];
  assert(handler !== undefined);
  const { port, copied } = recordingPort();
  handler.run({}, port);
  handler.run({ theme: "light" }, port);
  handler.run({ theme: "dark" }, port);
  handler.run({ theme: "current" }, port);
  assertEquals(copied, ["screen", "light", "dark", "current"]);
  assertEquals(handler.available, undefined, "always available, so the key says what to do");
});

Deno.test("hostile: a theme off the three, or a prototype word, paints nothing", () => {
  const handler = EXPORT_EXTRAS_PAGE.handlers?.["app.selection.copy_image"];
  assert(handler !== undefined);
  const { port, copied } = recordingPort();
  for (const theme of ["Light", "sepia", "", 1, null, ...PROTOTYPE_WORDS]) {
    assertThrows(() => handler.run({ theme }, port), Error, undefined, String(theme));
  }
  assertThrows(() => handler.run(null, port), Error);
  assertEquals(copied, []);
});

Deno.test("composing the page with the plugin refuses nothing, and composing again changes nothing", () => {
  const first = composePage([EXPORT_EXTRAS_PAGE]);
  assertEquals(first.handlers, []);
  assertEquals(first.kinds, []);
  const again = composePage([EXPORT_EXTRAS_PAGE]);
  assertEquals(again.repeated, ["exportExtras"]);
});
